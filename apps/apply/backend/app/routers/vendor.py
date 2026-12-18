"""Vendor portal API: registration, KYC documents, open tenders and bids.

    POST /vendor/register                        create the vendors row (pending)
    POST /vendor/me/files/upload-url             signed URL for one KYC document
    POST /vendor/me/files/confirm                check the upload → document object
    GET  /vendor/me                              {vendor, roles}
    PUT  /vendor/me                              edit while pending / rejected
    GET  /vendor/tenders                         approved vendors only
    GET  /vendor/tenders/{id}
    POST /vendor/tenders/{id}/bid/upload-url     signed URL for one bid PDF
    POST /vendor/tenders/{id}/bid                submit or replace the bid
    POST /vendor/tenders/{id}/bid/withdraw
    GET  /vendor/bids

Registration starts on www.artpark.in/tenders: the visitor proves their email
with a code (POST /auth/request-otp app=vendor), uploads KYC documents
(upload-url → PUT → confirm), then registers. Registering and the KYC
endpoints therefore only need a signed-in account — registering is what grants
the `vendor` role. Tenders and bids need `vendor_self` AND an approved row.

Files never pass through this API (the 6 MB Lambda body cap): the browser PUTs
them to a signed storage URL, and confirm / submit carry the storage path,
which must sit in this account's folder and is probed for size + magic bytes.
"""
# NOTE: no `from __future__ import annotations` — FastAPI resolves the body
# models from the signature (same constraint as routers/auth.py).

import logging
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi import status as http_status
from fastapi.responses import JSONResponse

from ..deps import get_current_user
from ..models.tenders import (
    BidSubmitIn,
    BidUploadUrlIn,
    VendorFileConfirmIn,
    VendorFileUploadUrlIn,
    VendorIn,
    VendorRegisterIn,
)
from ..rbac import require_capability
from ..services import tenders as svc
from ..supabase_client import get_admin_client
from ..utils.rate_limit import per_user_rate_limit

log = logging.getLogger(__name__)

router = APIRouter(prefix="/vendor", tags=["vendor"])

_vendor_self = require_capability("vendor_self")
_rl_register = per_user_rate_limit("vendor-register", 10, 3600)
_rl_update = per_user_rate_limit("vendor-update", 30, 3600)
_rl_files = per_user_rate_limit("vendor-files", 120, 3600)
_rl_bid_files = per_user_rate_limit("vendor-bid-files", 120, 3600)
_rl_bid = per_user_rate_limit("vendor-bid", 30, 3600)

_NOT_APPROVED_MESSAGES = {
    None: "Register as a vendor to see open tenders.",
    "pending": "Your vendor registration is awaiting approval.",
    "rejected": "Your vendor registration needs changes before it can be approved.",
    "suspended": "Your vendor account is suspended. Contact ARTPARK procurement.",
}


def _error(status_code: int, code: str, message: str) -> JSONResponse:
    """/auth/set-password's error shape, kept for the password errors."""
    return JSONResponse(status_code=status_code,
                        content={"error": {"code": code, "message": message}})


def _set_password(sb: Any, user_id: str, password: str, req_id: str) -> JSONResponse | None:
    """Set the account password and stamp app_metadata.password_set, exactly as
    /auth/set-password does. Returns an error response, or None on success."""
    try:
        existing = sb.auth.admin.get_user_by_id(user_id)
        account = getattr(existing, "user", None) or existing
        meta = dict(getattr(account, "app_metadata", None) or {})
        meta["password_set"] = True
        try:
            sb.auth.admin.update_user_by_id(user_id, {"password": password, "app_metadata": meta})
        except Exception as exc:
            msg = str(exc).lower()
            if "should be different" not in msg and "same_password" not in msg:
                raise
            # Already this account's password: only the flag needs stamping.
            sb.auth.admin.update_user_by_id(user_id, {"app_metadata": meta})
    except Exception as exc:
        msg = str(exc).lower()
        if "weak" in msg or ("password" in msg and ("must" in msg or "should" in msg)):
            return _error(
                http_status.HTTP_422_UNPROCESSABLE_ENTITY, "weak_password",
                "Password doesn't meet the strength requirements. It must be at least "
                "8 characters with upper- and lower-case letters, a digit, and a symbol.",
            )
        log.exception("vendor.register set-password failed",
                      extra={"ref": req_id, "user_id": user_id})
        return _error(http_status.HTTP_500_INTERNAL_SERVER_ERROR, "set_password_failed",
                      f"Could not set your password (ref {req_id}).")
    return None


def _vendor_with_urls(sb: Any, vendor: dict[str, Any]) -> dict[str, Any]:
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.vendor_doc_paths(vendor))
    return svc.vendor_out(vendor, urls)


def _assert_editable(sb: Any, user_id: str) -> dict[str, Any] | None:
    """KYC uploads are open before registering and while pending / rejected."""
    vendor = svc.vendor_for_user(sb, user_id)
    if vendor and vendor.get("status") not in svc.VENDOR_EDITABLE_STATUSES:
        raise svc.api_error(
            http_status.HTTP_409_CONFLICT, "vendor_locked",
            f"Your registration is {vendor.get('status')}, so it can't be changed here. "
            "Contact ARTPARK procurement to update it.")
    return vendor


def _approved_vendor(sb: Any, user: dict[str, Any]) -> dict[str, Any]:
    vendor = svc.vendor_for_user(sb, user["user_id"])
    status = vendor.get("status") if vendor else None
    if status != "approved":
        raise svc.api_error(http_status.HTTP_403_FORBIDDEN, "vendor_not_approved",
                            _NOT_APPROVED_MESSAGES.get(status, _NOT_APPROVED_MESSAGES[None]),
                            vendor_status=status)
    return vendor


def _my_bid(sb: Any, tender_id: str, vendor_id: str) -> dict[str, Any] | None:
    rows = (sb.table("tender_bids").select("*").eq("tender_id", tender_id)
            .eq("vendor_id", vendor_id).limit(1).execute().data) or []
    return rows[0] if rows else None


def _visible_tender(sb: Any, tender_id: str, vendor: dict[str, Any]) -> tuple[dict, dict | None]:
    """(tender, my bid) for a published tender, or a closed / awarded one this
    vendor bid on; 404 otherwise."""
    tender = svc.fetch_tender(sb, tender_id, svc.PUBLIC_TENDER_COLUMNS)
    bid = _my_bid(sb, tender["id"], vendor["id"])
    if tender.get("status") == "published" or (tender.get("status") in ("closed", "awarded") and bid):
        return tender, bid
    raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "tender_not_found", "Tender not found.")


def _assert_open(tender: dict[str, Any]) -> None:
    if svc.accepting_bids(tender):
        return
    due = svc.format_ist(tender.get("bid_due_at"))
    message = (f"Bids for this tender closed on {due}." if tender.get("status") == "published" and due
               else "This tender is not accepting bids.")
    raise svc.api_error(http_status.HTTP_409_CONFLICT, "bids_closed", message)


def _tender_item(tender: dict, docs: list[dict], bid: dict | None, urls: dict[str, str],
                 api_base: str) -> dict[str, Any]:
    return {**svc.public_tender(tender, docs, api_base),
            "my_bid": svc.bid_out(bid, urls) if bid else None}


# ─── Registration + profile ─────────────────────────────────────

@router.post("/register", status_code=http_status.HTTP_201_CREATED,
             dependencies=[Depends(_rl_register)])
async def register_vendor(payload: VendorRegisterIn, request: Request,
                          user: dict = Depends(get_current_user)):
    sb = get_admin_client()
    user_id = user["user_id"]
    req_id = uuid.uuid4().hex[:12]
    if svc.vendor_for_user(sb, user_id):
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "already_registered",
                            "This account is already registered as a vendor.")
    data = svc.clean_vendor(payload, user_id, password_required=True)
    if svc.gstin_taken(sb, data["gstin"]):
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "gstin_taken",
                            "A vendor with this GSTIN is already registered.")
    data["documents"] = svc.verify_vendor_documents(sb, data["documents"])

    failed = _set_password(sb, user_id, payload.password, req_id)
    if failed is not None:
        return failed

    now = svc.now_iso()
    row = {**data, "user_id": user_id, "status": "pending",
           "submitted_at": now, "created_at": now, "updated_at": now}
    try:
        vendor = sb.table("vendors").insert(row).execute().data[0]
    except Exception as exc:
        if svc.is_unique_violation(exc, "gstin"):
            raise svc.api_error(http_status.HTTP_409_CONFLICT, "gstin_taken",
                                "A vendor with this GSTIN is already registered.") from exc
        if svc.is_unique_violation(exc):
            raise svc.api_error(http_status.HTTP_409_CONFLICT, "already_registered",
                                "This account is already registered as a vendor.") from exc
        raise

    roles = svc.grant_vendor_role(sb, user_id, user.get("roles") or [])
    svc.audit(sb, request, user_id, "vendor.registered",
              {"vendor_id": vendor["id"], "request_id": req_id})
    svc.notify_vendor_registration(sb, vendor, user.get("email"), resubmitted=False)
    return {"vendor": _vendor_with_urls(sb, vendor), "roles": roles}


@router.post("/me/files/upload-url", dependencies=[Depends(_rl_files)])
async def kyc_upload_url(payload: VendorFileUploadUrlIn,
                         user: dict = Depends(get_current_user)) -> dict[str, str]:
    """Signed upload URL for one KYC document: PUT the file there, then confirm."""
    sb = get_admin_client()
    _assert_editable(sb, user["user_id"])
    if payload.kind not in svc.VENDOR_DOC_LABELS:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_kind",
                            "Unknown document type.")
    mime = svc.normalize_mime(payload.mime)
    if mime not in svc.KYC_TYPES:
        raise svc.api_error(http_status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "unsupported_media",
                            "Upload a PDF, JPG or PNG file.")
    path = f"{user['user_id']}/kyc/{payload.kind}-{uuid.uuid4()}.{svc.KYC_TYPES[mime]}"
    return svc.create_upload_url(sb, svc.VENDOR_BUCKET, path)


@router.post("/me/files/confirm", dependencies=[Depends(_rl_files)])
async def kyc_confirm(payload: VendorFileConfirmIn,
                      user: dict = Depends(get_current_user)) -> dict[str, Any]:
    """Check an uploaded KYC document (≤ 10 MB, PDF/JPG/PNG by content) and
    return the object to put in `documents[kind]` on register / update."""
    sb = get_admin_client()
    user_id = user["user_id"]
    _assert_editable(sb, user_id)
    if payload.kind not in svc.VENDOR_DOC_LABELS:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_kind",
                            "Unknown document type.")
    if not svc.kyc_path_re(user_id, payload.kind).match(payload.path):
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_path",
                            "This upload doesn't belong to this account. Upload the file again.")
    size, mime = svc.verify_upload(sb, svc.VENDOR_BUCKET, payload.path, types=svc.KYC_TYPES,
                                   max_bytes=svc.KYC_MAX_BYTES,
                                   label=svc.VENDOR_DOC_LABELS[payload.kind])
    ext = payload.path.rsplit(".", 1)[-1]
    return {
        "kind": payload.kind,
        "path": payload.path,
        "name": svc.clean_filename(payload.name, f"{payload.kind}.{ext}"),
        "mime": mime,
        "size": size,
        "uploaded_at": svc.now_iso(),
    }


@router.get("/me")
async def get_my_vendor(user: dict = Depends(get_current_user)) -> dict[str, Any]:
    sb = get_admin_client()
    vendor = svc.vendor_for_user(sb, user["user_id"])
    return {"vendor": _vendor_with_urls(sb, vendor) if vendor else None,
            "roles": user.get("roles") or []}


@router.put("/me", dependencies=[Depends(_rl_update)])
async def update_my_vendor(payload: VendorIn, request: Request,
                           user: dict = Depends(get_current_user)) -> dict[str, Any]:
    """Edit while pending or rejected. A rejected registration goes back to
    pending and the tender admins are told it was resubmitted."""
    sb = get_admin_client()
    user_id = user["user_id"]
    vendor = _assert_editable(sb, user_id)
    if vendor is None:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "not_registered",
                            "Register as a vendor first.")
    data = svc.clean_vendor(payload, user_id)
    if svc.gstin_taken(sb, data["gstin"], exclude_vendor_id=vendor["id"]):
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "gstin_taken",
                            "A vendor with this GSTIN is already registered.")
    data["documents"] = svc.verify_vendor_documents(sb, data["documents"],
                                                    vendor.get("documents") or {})

    resubmitted = vendor["status"] == "rejected"
    replaced = set(svc.vendor_doc_paths(vendor)) - set(svc.vendor_doc_paths(data))
    now = svc.now_iso()
    patch = {**data, "updated_at": now}
    if resubmitted:
        patch.update(status="pending", submitted_at=now)
    try:
        updated = (sb.table("vendors").update(patch).eq("id", vendor["id"])
                   .in_("status", list(svc.VENDOR_EDITABLE_STATUSES)).execute().data)
    except Exception as exc:
        if svc.is_unique_violation(exc, "gstin"):
            raise svc.api_error(http_status.HTTP_409_CONFLICT, "gstin_taken",
                                "A vendor with this GSTIN is already registered.") from exc
        raise
    if not updated:
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "vendor_locked",
                            "Your registration was reviewed meanwhile. Refresh to see it.")
    saved = updated[0]

    svc.remove_objects(sb, svc.VENDOR_BUCKET, replaced)
    svc.audit(sb, request, user_id, "vendor.resubmitted" if resubmitted else "vendor.updated",
              {"vendor_id": vendor["id"]})
    if resubmitted:
        svc.notify_vendor_registration(sb, saved, user.get("email"), resubmitted=True)
    return {"vendor": _vendor_with_urls(sb, saved), "roles": user.get("roles") or []}


# ─── Tenders + bids (approved vendors) ──────────────────────────

@router.get("/tenders")
async def list_vendor_tenders(request: Request,
                              user: dict = Depends(_vendor_self)) -> dict[str, Any]:
    """Published tenders, plus closed / awarded ones this vendor bid on."""
    sb = get_admin_client()
    vendor = _approved_vendor(sb, user)
    rows = (sb.table("tenders").select(svc.PUBLIC_TENDER_COLUMNS)
            .in_("status", ["published", "closed", "awarded"]).execute().data) or []
    bids = {b["tender_id"]: b for b in
            (sb.table("tender_bids").select("*").eq("vendor_id", vendor["id"]).execute().data or [])}
    rows = sorted(
        (t for t in rows if t.get("status") == "published"
         or (t.get("status") in ("closed", "awarded") and t["id"] in bids)),
        key=svc.public_order_key,
    )
    docs = svc.load_documents(sb, [t["id"] for t in rows])
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET,
                         svc.bid_paths(bids[t["id"]] for t in rows if t["id"] in bids))
    base = svc.api_base_url(request)
    return {"tenders": [_tender_item(t, docs.get(t["id"], []), bids.get(t["id"]), urls, base)
                        for t in rows]}


@router.get("/tenders/{tender_id}")
async def get_vendor_tender(tender_id: str, request: Request,
                            user: dict = Depends(_vendor_self)) -> dict[str, Any]:
    sb = get_admin_client()
    vendor = _approved_vendor(sb, user)
    tender, bid = _visible_tender(sb, tender_id, vendor)
    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.bid_paths([bid] if bid else []))
    return _tender_item(tender, docs, bid, urls, svc.api_base_url(request))


@router.post("/tenders/{tender_id}/bid/upload-url", dependencies=[Depends(_rl_bid_files)])
async def bid_upload_url(tender_id: str, payload: BidUploadUrlIn,
                         user: dict = Depends(_vendor_self)) -> dict[str, str]:
    """Signed upload URL for one bid PDF: PUT the file there, then submit."""
    sb = get_admin_client()
    vendor = _approved_vendor(sb, user)
    tender, _bid = _visible_tender(sb, tender_id, vendor)
    _assert_open(tender)
    kind = (payload.kind or "").strip().lower()
    if kind not in svc.BID_KIND_LABELS:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_kind",
                            "kind must be technical, financial or other.")
    path = f"{user['user_id']}/bids/{tender['id']}/{kind}-{uuid.uuid4()}.pdf"
    return svc.create_upload_url(sb, svc.VENDOR_BUCKET, path)


def _save_bid(sb: Any, tender_id: str, vendor_id: str, existing: dict | None,
              row: dict[str, Any]) -> dict[str, Any]:
    if existing:
        data = sb.table("tender_bids").update(row).eq("id", existing["id"]).execute().data
        return data[0] if data else {**existing, **row}
    try:
        return (sb.table("tender_bids")
                .insert({"tender_id": tender_id, "vendor_id": vendor_id, **row})
                .execute().data[0])
    except Exception as exc:
        if not svc.is_unique_violation(exc):
            raise
        # A concurrent submission created the row first; this one replaces it.
        return (sb.table("tender_bids").update(row).eq("tender_id", tender_id)
                .eq("vendor_id", vendor_id).execute().data[0])


@router.post("/tenders/{tender_id}/bid", dependencies=[Depends(_rl_bid)])
async def submit_bid(tender_id: str, payload: BidSubmitIn, request: Request,
                     user: dict = Depends(_vendor_self)) -> dict[str, Any]:
    """Submit — or replace — this vendor's bid while the tender is open.
    Replacing drops the files that are no longer part of the bid."""
    sb = get_admin_client()
    user_id = user["user_id"]
    vendor = _approved_vendor(sb, user)
    tender, existing = _visible_tender(sb, tender_id, vendor)
    _assert_open(tender)

    files = svc.clean_bid_files(payload.files, user_id, tender["id"])
    note = svc.clean_text(payload.note)
    if note and len(note) > svc.BID_NOTE_MAX:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_bid",
                            f"The note must be {svc.BID_NOTE_MAX} characters or fewer.")
    if payload.quoted_amount is not None and payload.quoted_amount < 0:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_bid",
                            "The quoted amount can't be negative.")

    previous = {f.get("path"): f for f in (existing or {}).get("files") or []
                if isinstance(f, dict)}
    entries = []
    for f in files:
        if f["path"] in previous:  # unchanged file, checked when first submitted
            entries.append({**previous[f["path"]], "kind": f["kind"], "name": f["name"]})
            continue
        size, mime = svc.verify_upload(sb, svc.VENDOR_BUCKET, f["path"], types=svc.BID_TYPES,
                                       max_bytes=svc.BID_MAX_BYTES,
                                       label=svc.BID_KIND_LABELS[f["kind"]].lower())
        entries.append({**f, "mime": mime, "size": size, "uploaded_at": svc.now_iso()})
    _assert_open(tender)  # the deadline may have passed while the files were checked

    now = svc.now_iso()
    bid = _save_bid(sb, tender["id"], vendor["id"], existing, {
        "status": "submitted", "quoted_amount": payload.quoted_amount, "note": note,
        "files": entries, "submitted_at": now, "updated_at": now,
    })
    svc.remove_objects(sb, svc.VENDOR_BUCKET, set(previous) - {e["path"] for e in entries})

    resubmitted = existing is not None
    svc.audit(sb, request, user_id, "vendor.bid_submitted", {
        "tender_id": tender["id"], "bid_id": bid["id"], "vendor_id": vendor["id"],
        "resubmitted": resubmitted, "files": len(entries),
    })
    svc.notify_bid(sb, vendor, user.get("email"), tender, bid, resubmitted=resubmitted)
    return svc.bid_out(bid, svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.bid_paths([bid])))


@router.post("/tenders/{tender_id}/bid/withdraw", dependencies=[Depends(_rl_bid)])
async def withdraw_bid(tender_id: str, request: Request,
                       user: dict = Depends(_vendor_self)) -> dict[str, Any]:
    sb = get_admin_client()
    vendor = _approved_vendor(sb, user)
    tender, bid = _visible_tender(sb, tender_id, vendor)
    if bid is None:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "bid_not_found",
                            "You haven't bid on this tender.")
    _assert_open(tender)
    if bid.get("status") != "withdrawn":
        now = svc.now_iso()
        data = (sb.table("tender_bids").update({"status": "withdrawn", "updated_at": now})
                .eq("id", bid["id"]).execute().data)
        bid = data[0] if data else {**bid, "status": "withdrawn", "updated_at": now}
        svc.audit(sb, request, user["user_id"], "vendor.bid_withdrawn",
                  {"tender_id": tender["id"], "bid_id": bid["id"], "vendor_id": vendor["id"]})
    return svc.bid_out(bid, svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.bid_paths([bid])))


@router.get("/bids")
async def list_my_bids(user: dict = Depends(_vendor_self)) -> dict[str, Any]:
    sb = get_admin_client()
    vendor = svc.vendor_for_user(sb, user["user_id"])
    if vendor is None:
        return {"bids": []}
    bids = sb.table("tender_bids").select("*").eq("vendor_id", vendor["id"]).execute().data or []
    ids = list({b["tender_id"] for b in bids})
    tenders = {t["id"]: t for t in
               (sb.table("tenders").select(", ".join(svc.TENDER_BRIEF_FIELDS))
                .in_("id", ids).execute().data or [])} if ids else {}
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.bid_paths(bids))
    bids.sort(key=lambda b: str(b.get("submitted_at") or ""), reverse=True)
    return {"bids": [
        {**svc.bid_out(b, urls),
         "tender": svc.tender_brief(tenders[b["tender_id"]]) if b["tender_id"] in tenders else None}
        for b in bids
    ]}
