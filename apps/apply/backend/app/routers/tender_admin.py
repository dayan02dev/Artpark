"""Tender admin API: issue tenders from their PDF, review vendors, see bids.

    GET    /tender-admin/overview
    POST   /tender-admin/uploads/upload-url                   signed URL (PDF/DOCX)
    GET    /tender-admin/tenders?status=
    POST   /tender-admin/tenders/extract                      PDF/DOCX → TenderFields (LLM)
    POST   /tender-admin/tenders                              create a draft
    GET    /tender-admin/tenders/{id}
    PATCH  /tender-admin/tenders/{id}
    POST   /tender-admin/tenders/{id}/publish
    POST   /tender-admin/tenders/{id}/status                  closed/awarded/cancelled/published
    DELETE /tender-admin/tenders/{id}                         drafts only
    POST   /tender-admin/tenders/{id}/documents               uploaded file or external link
    DELETE /tender-admin/tenders/{id}/documents/{doc_id}
    GET    /tender-admin/tenders/{id}/bids
    GET    /tender-admin/vendors?status=
    GET    /tender-admin/vendors/{id}
    POST   /tender-admin/vendors/{id}/approve | reject | suspend

Tenders need `manage_tenders`, vendor review needs `review_vendors` (both on
the tender_admin role). Files reach storage directly through a signed upload
URL under `tender-documents/uploads/`; the JSON calls carry that path.
"""
# NOTE: no `from __future__ import annotations` — FastAPI resolves the body
# models from the signature (same constraint as routers/auth.py).

import logging
import time
import uuid
from collections import Counter
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi import status as http_status

from ..models.tenders import (
    AdminUploadUrlIn,
    TenderCreateIn,
    TenderDocumentIn,
    TenderPatchIn,
    TenderStatusIn,
    TenderUploadRef,
    VendorReviewIn,
)
from ..rbac import require_capability
from ..services import tenders as svc
from ..supabase_client import get_admin_client
from ..utils.rate_limit import per_user_rate_limit

log = logging.getLogger(__name__)

router = APIRouter(prefix="/tender-admin", tags=["tender-admin"])

_manage = require_capability("manage_tenders")
_review = require_capability("review_vendors")
_rl_write = per_user_rate_limit("tender-admin-write", 600, 3600)
_rl_extract = per_user_rate_limit("tender-admin-extract", 30, 3600)

# The extraction must answer inside API Gateway's 30 s integration timeout.
_EXTRACT_BUDGET_S = 25.0


def _invalid(code: str, message: str) -> Exception:
    return svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, code, message)


def _submitted_counts(bids: list[dict[str, Any]], key: str) -> Counter:
    return Counter(b.get(key) for b in bids if b.get("status") == "submitted")


def _admin_tenders(sb: Any, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """AdminTender & {bid_count} for each row: documents + signed URLs and bid
    counts in one query each."""
    ids = [t["id"] for t in rows]
    docs = svc.load_documents(sb, ids)
    urls = svc.sign_urls(sb, svc.TENDER_BUCKET,
                         (d.get("storage_path") for ds in docs.values() for d in ds))
    bids = (sb.table("tender_bids").select("tender_id, status").in_("tender_id", ids)
            .execute().data or []) if ids else []
    counts = _submitted_counts(bids, "tender_id")
    return [svc.admin_tender(t, docs.get(t["id"], []), urls, counts.get(t["id"], 0))
            for t in rows]


def _admin_tender(sb: Any, tender: dict[str, Any]) -> dict[str, Any]:
    return _admin_tenders(sb, [tender])[0]


def _update_tender(sb: Any, tender: dict[str, Any], patch: dict[str, Any],
                   **guards: str) -> dict[str, Any]:
    """Apply `patch` (when the row still matches `guards`) → the saved row."""
    query = sb.table("tenders").update(patch).eq("id", tender["id"])
    for column, value in guards.items():
        query = query.eq(column, value)
    rows = query.execute().data
    if not rows:
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "tender_changed",
                            "This tender changed meanwhile. Refresh and try again.")
    return rows[0]


def _remove_unreferenced(sb: Any, paths: list[str | None]) -> None:
    """Delete stored tender files no remaining document row points at."""
    doomed = []
    for path in filter(None, paths):
        rows = (sb.table("tender_documents").select("id").eq("storage_path", path)
                .limit(1).execute().data) or []
        if not rows:
            doomed.append(path)
    svc.remove_objects(sb, svc.TENDER_BUCKET, doomed)


def _verified_upload(sb: Any, path: str, label: str) -> tuple[int, str]:
    if not svc.is_admin_upload_path(path):
        raise _invalid("invalid_path", "Upload the file again (unknown upload path).")
    return svc.verify_upload(sb, svc.TENDER_BUCKET, path, types=svc.TENDER_FILE_TYPES,
                             max_bytes=svc.TENDER_FILE_MAX_BYTES, label=label)


# ─── Overview + uploads ─────────────────────────────────────────

@router.get("/overview")
async def overview(user: dict = Depends(_manage)) -> dict[str, Any]:
    sb = get_admin_client()
    tenders = Counter(r.get("status") for r in
                      sb.table("tenders").select("status").execute().data or [])
    vendors = Counter(r.get("status") for r in
                      sb.table("vendors").select("status").execute().data or [])
    bids = sb.table("tender_bids").select("status").execute().data or []
    return {
        "tenders": {s: tenders.get(s, 0) for s in svc.TENDER_STATUSES},
        "vendors": {s: vendors.get(s, 0) for s in svc.VENDOR_STATUSES},
        "bids_total": sum(1 for b in bids if b.get("status") == "submitted"),
    }


@router.post("/uploads/upload-url", dependencies=[Depends(_rl_write)])
async def admin_upload_url(payload: AdminUploadUrlIn,
                           user: dict = Depends(_manage)) -> dict[str, str]:
    """Signed upload URL for a tender PDF/DOCX (tender document, corrigendum,
    minutes, result): PUT the file there, then extract / attach by `path`."""
    mime = svc.normalize_mime(payload.mime)
    if mime not in svc.TENDER_FILE_TYPES:
        raise svc.api_error(http_status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "unsupported_media",
                            "Upload a PDF or DOCX file.")
    path = f"uploads/{uuid.uuid4()}.{svc.TENDER_FILE_TYPES[mime]}"
    return svc.create_upload_url(get_admin_client(), svc.TENDER_BUCKET, path)


# ─── Tenders ────────────────────────────────────────────────────

@router.get("/tenders")
async def list_tenders(status: str | None = Query(default=None),
                       user: dict = Depends(_manage)) -> dict[str, Any]:
    if status is not None and status not in svc.TENDER_STATUSES:
        raise _invalid("invalid_status", f"status must be one of {', '.join(svc.TENDER_STATUSES)}.")
    sb = get_admin_client()
    query = sb.table("tenders").select("*")
    if status:
        query = query.eq("status", status)
    rows = [r for r in query.execute().data or [] if not status or r.get("status") == status]
    rows.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
    return {"tenders": _admin_tenders(sb, rows)}


@router.post("/tenders/extract", dependencies=[Depends(_rl_extract)])
async def extract_tender(payload: TenderUploadRef,
                         user: dict = Depends(_manage)) -> dict[str, Any]:
    """Read an uploaded tender PDF/DOCX and pre-fill TenderFields with the LLM.

    Always 200 once the file is valid: when the text can't be read or the LLM
    is unavailable, `fields` is {} and `extraction_error` says so — the admin
    fills the form by hand.
    """
    started = time.monotonic()
    sb = get_admin_client()
    path = payload.path
    if not svc.is_admin_upload_path(path):
        raise _invalid("invalid_path", "Upload the file again (unknown upload path).")
    try:
        data = sb.storage.from_(svc.TENDER_BUCKET).download(path)
    except Exception as exc:
        msg = str(exc).lower()
        if "not_found" in msg or "not found" in msg:
            raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "upload_not_found",
                                "We couldn't find the uploaded file. Upload it again.") from exc
        log.error("tender-admin: extract download failed", extra={"err": str(exc)[:200]})
        raise svc.api_error(http_status.HTTP_502_BAD_GATEWAY, "storage_unavailable",
                            "Couldn't read the uploaded file. Try again.") from exc

    mime = svc.sniff_mime(data[:8])
    if mime not in svc.TENDER_FILE_TYPES or not path.endswith(f".{svc.TENDER_FILE_TYPES[mime]}"):
        svc.remove_objects(sb, svc.TENDER_BUCKET, [path])
        raise svc.api_error(http_status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "unsupported_media",
                            "The tender document must be a PDF or DOCX file.")
    if len(data) > svc.TENDER_FILE_MAX_BYTES:
        svc.remove_objects(sb, svc.TENDER_BUCKET, [path])
        raise svc.api_error(http_status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "too_large",
                            "The tender document is larger than 20 MB.")

    deadline = max(5.0, _EXTRACT_BUDGET_S - (time.monotonic() - started))
    fields, error = await svc.extract_tender_fields(data, mime, user_id=user["user_id"],
                                                    deadline_s=deadline)
    return {
        "upload": {"path": path,
                   "name": svc.clean_filename(payload.name, path.rsplit("/", 1)[-1]),
                   "size": len(data)},
        "fields": fields,
        "extraction_error": error,
    }


@router.post("/tenders", status_code=http_status.HTTP_201_CREATED,
             dependencies=[Depends(_rl_write)])
async def create_tender(payload: TenderCreateIn, request: Request,
                        user: dict = Depends(_manage)) -> dict[str, Any]:
    """Create a draft (optionally with the uploaded tender document)."""
    if payload.status not in (None, "draft"):
        raise _invalid("invalid_tender", "New tenders start as drafts; publish from the review step.")
    fields = svc.clean_tender_fields(payload.model_dump(include=set(svc.TENDER_FIELD_KEYS)),
                                     creating=True)
    sb = get_admin_client()
    doc_ref = payload.tender_document
    doc_check = _verified_upload(sb, doc_ref.path, "tender document") if doc_ref else None

    now = svc.now_iso()
    row = {**fields, "status": "draft", "extracted": payload.extracted,
           "created_by": user["user_id"], "created_at": now, "updated_at": now}
    try:
        tender = (sb.table("tenders").insert({**row, "slug": svc.unique_slug(sb, fields["title"])})
                  .execute().data[0])
    except Exception as exc:
        if not svc.is_unique_violation(exc, "slug"):
            raise
        # Lost a race for the slug: take a random suffix.
        slug = f"{svc.slugify(fields['title'])}-{uuid.uuid4().hex[:6]}"
        tender = sb.table("tenders").insert({**row, "slug": slug}).execute().data[0]

    if doc_ref and doc_check:
        size, mime = doc_check
        sb.table("tender_documents").insert({
            "tender_id": tender["id"], "label": "Tender document", "role": "tender",
            "kind": svc.FILE_TYPE_LABELS[mime], "storage_path": doc_ref.path,
            "size": size, "sort": 0, "created_at": now,
        }).execute()
    svc.audit(sb, request, user["user_id"], "tender.created",
              {"tender_id": tender["id"], "title": tender.get("title")})
    return _admin_tender(sb, tender)


@router.get("/tenders/{tender_id}")
async def get_tender(tender_id: str, user: dict = Depends(_manage)) -> dict[str, Any]:
    sb = get_admin_client()
    return _admin_tender(sb, svc.fetch_tender(sb, tender_id))


@router.patch("/tenders/{tender_id}", dependencies=[Depends(_rl_write)])
async def patch_tender(tender_id: str, payload: TenderPatchIn, request: Request,
                       user: dict = Depends(_manage)) -> dict[str, Any]:
    """Partial TenderFields + phase / note / award_note. A draft's slug follows
    its title; a published tender keeps its public URL."""
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id)
    sent = payload.model_dump(exclude_unset=True)
    patch = svc.clean_tender_fields(sent, creating=False)
    if not patch:
        return _admin_tender(sb, tender)
    if (tender.get("status") == "draft" and patch.get("title")
            and patch["title"] != tender.get("title")):
        patch["slug"] = svc.unique_slug(sb, patch["title"], exclude_id=tender["id"])
    patch["updated_at"] = svc.now_iso()
    saved = _update_tender(sb, tender, patch)
    svc.audit(sb, request, user["user_id"], "tender.updated",
              {"tender_id": tender["id"], "fields": sorted(sent)})
    return _admin_tender(sb, saved)


@router.post("/tenders/{tender_id}/publish", dependencies=[Depends(_rl_write)])
async def publish_tender(tender_id: str, request: Request,
                         user: dict = Depends(_manage)) -> dict[str, Any]:
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id)
    if tender.get("status") != "draft":
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "not_draft",
                            "Only drafts can be published. Use the status actions instead.")
    problems = svc.publish_problems(tender, svc.load_documents(sb, [tender["id"]]).get(tender["id"], []))
    if problems:
        raise svc.api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "incomplete_tender",
                            " ".join(problems), problems=problems)
    now = svc.now_iso()
    saved = _update_tender(sb, tender, {
        "status": "published",
        "published_on": tender.get("published_on") or svc.today_ist().isoformat(),
        "published_by": user["user_id"], "published_at": now, "updated_at": now,
    }, status="draft")
    svc.audit(sb, request, user["user_id"], "tender.published", {"tender_id": tender["id"]})
    return _admin_tender(sb, saved)


@router.post("/tenders/{tender_id}/status", dependencies=[Depends(_rl_write)])
async def set_tender_status(tender_id: str, payload: TenderStatusIn, request: Request,
                            user: dict = Depends(_manage)) -> dict[str, Any]:
    """Close, award, cancel or re-open (published) a tender that was published."""
    if payload.status not in ("closed", "awarded", "cancelled", "published"):
        raise _invalid("invalid_status", "status must be closed, awarded, cancelled or published.")
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id)
    previous = tender.get("status")
    if previous == "draft":
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "not_published",
                            "Publish the draft first, or delete it.")
    patch: dict[str, Any] = {"status": payload.status, "updated_at": svc.now_iso()}
    if payload.award_note is not None:
        patch.update(svc.clean_tender_fields({"award_note": payload.award_note}, creating=False))
    saved = _update_tender(sb, tender, patch)
    svc.audit(sb, request, user["user_id"], "tender.status_changed",
              {"tender_id": tender["id"], "from": previous, "to": payload.status})
    return _admin_tender(sb, saved)


@router.delete("/tenders/{tender_id}", dependencies=[Depends(_rl_write)])
async def delete_tender(tender_id: str, request: Request,
                        user: dict = Depends(_manage)) -> dict[str, Any]:
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id)
    if tender.get("status") != "draft":
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "not_draft",
                            "Only drafts can be deleted. Cancel a published tender instead.")
    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    sb.table("tender_documents").delete().eq("tender_id", tender["id"]).execute()
    sb.table("tenders").delete().eq("id", tender["id"]).eq("status", "draft").execute()
    _remove_unreferenced(sb, [d.get("storage_path") for d in docs])
    svc.audit(sb, request, user["user_id"], "tender.deleted",
              {"tender_id": tender["id"], "title": tender.get("title")})
    return {"ok": True, "deleted": tender["id"]}


@router.post("/tenders/{tender_id}/documents", status_code=http_status.HTTP_201_CREATED,
             dependencies=[Depends(_rl_write)])
async def add_document(tender_id: str, payload: TenderDocumentIn, request: Request,
                       user: dict = Depends(_manage)) -> dict[str, Any]:
    """Attach `{label, role, path, name}` (an upload) or `{label, role, href}`."""
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id, "id")
    label = svc.clean_text(payload.label)
    if not label or len(label) > 200:
        raise _invalid("invalid_document", "Give the document a label (up to 200 characters).")
    role = (payload.role or "").strip().lower()
    if role not in svc.DOC_ROLES:
        raise _invalid("invalid_document", "role must be tender, result or other.")
    href = svc.clean_text(payload.href)
    if bool(payload.path) == bool(href):
        raise _invalid("invalid_document", "Attach either an uploaded file or a link.")
    if href:
        if len(href) > 2000 or not href.lower().startswith(("https://", "http://")) or " " in href:
            raise _invalid("invalid_document", "Enter a full link starting with https://.")
        stored = {"kind": svc.document_kind_for_href(href), "href": href}
    else:
        size, mime = _verified_upload(sb, payload.path, "document")
        stored = {"kind": svc.FILE_TYPE_LABELS[mime], "storage_path": payload.path, "size": size}

    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    doc = sb.table("tender_documents").insert({
        "tender_id": tender["id"], "label": label, "role": role,
        "sort": max((d.get("sort") or 0 for d in docs), default=-1) + 1,
        "created_at": svc.now_iso(), **stored,
    }).execute().data[0]
    svc.audit(sb, request, user["user_id"], "tender.document_added",
              {"tender_id": tender["id"], "document_id": doc["id"], "role": role})
    return svc.admin_document(doc, svc.sign_urls(sb, svc.TENDER_BUCKET, [doc.get("storage_path")]))


@router.delete("/tenders/{tender_id}/documents/{doc_id}", dependencies=[Depends(_rl_write)])
async def remove_document(tender_id: str, doc_id: str, request: Request,
                          user: dict = Depends(_manage)) -> dict[str, Any]:
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id, "id")
    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    doc = next((d for d in docs if d["id"] == doc_id), None)
    if doc is None:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "document_not_found",
                            "Document not found.")
    sb.table("tender_documents").delete().eq("id", doc_id).eq("tender_id", tender["id"]).execute()
    _remove_unreferenced(sb, [doc.get("storage_path")])
    svc.audit(sb, request, user["user_id"], "tender.document_removed",
              {"tender_id": tender["id"], "document_id": doc_id})
    return {"ok": True, "removed": doc_id}


@router.get("/tenders/{tender_id}/bids")
async def list_tender_bids(tender_id: str, user: dict = Depends(_manage)) -> dict[str, Any]:
    """Every bid on the tender (withdrawn ones last), with vendor details and
    10-minute file links."""
    sb = get_admin_client()
    tender = svc.fetch_tender(sb, tender_id, "id")
    bids = sb.table("tender_bids").select("*").eq("tender_id", tender["id"]).execute().data or []
    vendor_ids = list({b["vendor_id"] for b in bids})
    vendors = {v["id"]: v for v in
               (sb.table("vendors").select(", ".join(svc.VENDOR_SUMMARY_FIELDS))
                .in_("id", vendor_ids).execute().data or [])} if vendor_ids else {}
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET, svc.bid_paths(bids))
    bids.sort(key=lambda b: (b.get("status") != "submitted", str(b.get("submitted_at") or "")))
    return {"bids": [{**svc.bid_out(b, urls),
                      "vendor": svc.vendor_summary(vendors.get(b["vendor_id"], {}))}
                     for b in bids]}


# ─── Vendors ────────────────────────────────────────────────────

def _fetch_vendor(sb: Any, vendor_id: str) -> dict[str, Any]:
    rows = []
    if svc.is_uuid(vendor_id):
        rows = sb.table("vendors").select("*").eq("id", vendor_id).limit(1).execute().data or []
    if not rows:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "vendor_not_found", "Vendor not found.")
    return rows[0]


def _vendor_detail(sb: Any, vendor: dict[str, Any]) -> dict[str, Any]:
    """Vendor with signed document URLs + bids: [Bid & {tender}]."""
    bids = sb.table("tender_bids").select("*").eq("vendor_id", vendor["id"]).execute().data or []
    ids = list({b["tender_id"] for b in bids})
    tenders = {t["id"]: t for t in
               (sb.table("tenders").select(", ".join(svc.TENDER_BRIEF_FIELDS))
                .in_("id", ids).execute().data or [])} if ids else {}
    urls = svc.sign_urls(sb, svc.VENDOR_BUCKET, [*svc.vendor_doc_paths(vendor), *svc.bid_paths(bids)])
    bids.sort(key=lambda b: str(b.get("submitted_at") or ""), reverse=True)
    return {
        **svc.vendor_out(vendor, urls),
        "bids": [{**svc.bid_out(b, urls),
                  "tender": svc.tender_brief(tenders[b["tender_id"]]) if b["tender_id"] in tenders else None}
                 for b in bids],
    }


@router.get("/vendors")
async def list_vendors(status: str | None = Query(default=None),
                       user: dict = Depends(_review)) -> dict[str, Any]:
    if status is not None and status not in svc.VENDOR_STATUSES:
        raise _invalid("invalid_status", f"status must be one of {', '.join(svc.VENDOR_STATUSES)}.")
    sb = get_admin_client()
    query = sb.table("vendors").select("*")
    if status:
        query = query.eq("status", status)
    rows = [r for r in query.execute().data or [] if not status or r.get("status") == status]
    rows.sort(key=lambda r: str(r.get("submitted_at") or ""), reverse=True)
    counts = _submitted_counts(sb.table("tender_bids").select("vendor_id, status").execute().data or [],
                               "vendor_id")
    return {"vendors": [{**svc.vendor_out(v), "bid_count": counts.get(v["id"], 0)} for v in rows]}


@router.get("/vendors/{vendor_id}")
async def get_vendor(vendor_id: str, user: dict = Depends(_review)) -> dict[str, Any]:
    sb = get_admin_client()
    return _vendor_detail(sb, _fetch_vendor(sb, vendor_id))


def _decide(sb: Any, request: Request, user: dict[str, Any], vendor_id: str,
            target: str, note: str | None) -> dict[str, Any]:
    vendor = _fetch_vendor(sb, vendor_id)
    previous = vendor.get("status")
    if previous == target:  # double click / repeat: no second email
        return _vendor_detail(sb, vendor)
    now = svc.now_iso()
    rows = (sb.table("vendors")
            .update({"status": target, "review_note": note, "reviewed_by": user["user_id"],
                     "reviewed_at": now, "updated_at": now})
            .eq("id", vendor["id"]).eq("status", previous).execute().data)
    if not rows:
        raise svc.api_error(http_status.HTTP_409_CONFLICT, "vendor_changed",
                            "This registration changed meanwhile. Refresh and try again.")
    saved = rows[0]
    if target == "approved":
        # Normally granted at registration; make sure an approved vendor can sign in to it.
        svc.grant_vendor_role(sb, saved["user_id"], [])
    svc.audit(sb, request, user["user_id"], f"vendor.{target}",
              {"vendor_id": vendor["id"], "from": previous, "note": note})
    svc.notify_vendor_decision(sb, saved, target, note)
    return _vendor_detail(sb, saved)


def _note(payload: VendorReviewIn | None, *, required: str | None) -> str | None:
    note = svc.clean_text(payload.note if payload else None)
    if note and len(note) > 4000:
        raise _invalid("invalid_note", "The note must be 4000 characters or fewer.")
    if required and not note:
        raise _invalid("note_required", required)
    return note


@router.post("/vendors/{vendor_id}/approve", dependencies=[Depends(_rl_write)])
async def approve_vendor(vendor_id: str, request: Request,
                         payload: VendorReviewIn | None = None,
                         user: dict = Depends(_review)) -> dict[str, Any]:
    note = _note(payload, required=None)
    return _decide(get_admin_client(), request, user, vendor_id, "approved", note)


@router.post("/vendors/{vendor_id}/reject", dependencies=[Depends(_rl_write)])
async def reject_vendor(vendor_id: str, payload: VendorReviewIn, request: Request,
                        user: dict = Depends(_review)) -> dict[str, Any]:
    note = _note(payload, required="Tell the vendor what to fix.")
    return _decide(get_admin_client(), request, user, vendor_id, "rejected", note)


@router.post("/vendors/{vendor_id}/suspend", dependencies=[Depends(_rl_write)])
async def suspend_vendor(vendor_id: str, payload: VendorReviewIn, request: Request,
                         user: dict = Depends(_review)) -> dict[str, Any]:
    note = _note(payload, required="Add the reason for the suspension.")
    return _decide(get_admin_client(), request, user, vendor_id, "suspended", note)
