"""SIP Applications router.

Mirror of routers/applications.py for the SIP track. Operates on
sip_applications table with require_track("sip") gating every endpoint.

Endpoints:
    GET    /sip-applications/me              fetch-or-create draft, return full row
    PATCH  /sip-applications/me              partial update, status must be 'draft'
    POST   /sip-applications/me/submit       strict validate → status='submitted'
    GET    /sip-applications/me/completion   completion_pct + missing_required_fields
    GET    /sip-applications/me/submitted    list of submitted SIP applications

Intake, re-apply gate, submit rules and RDI: same as routers/applications.py
(cohorts.intake_open("sip"), services/reapply, services/submission_rules). The
RDI Scheme answers (rdi_*) are part of the VIP application; PATCH ignores them
while settings.feature_rdi is off.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from ..config import settings
from ..deps import get_current_user, require_track
from ..models.sip_application import (
    RDI_FIELDS,
    SipApplicationRead,
    SipApplicationUpdate,
    SipCompletionStatus,
    SipSubmissionResult,
)
from ..services import cohorts, reapply, sqs_publisher, submission_rules
from ..services.edit_window import edit_deadline_for, is_edit_open
from ..services.stats import compose_display_id
from ..supabase_client import get_admin_client
from ..utils.rate_limit import (
    check_rate,
    per_user_rate_limit,
    record_rate,
)

log = logging.getLogger(__name__)

router = APIRouter(
    prefix="/sip-applications",
    tags=["sip-applications"],
    dependencies=[Depends(require_track("sip"))],
)


# ─── Writable fields ─────────────────────────────────────────────────

WRITABLE_FIELDS: set[str] = set(SipApplicationUpdate.model_fields.keys())


def _writable_fields() -> set[str]:
    """PATCH-able columns; the RDI answers only while the RDI feature is on."""
    return WRITABLE_FIELDS if settings.feature_rdi else WRITABLE_FIELDS - RDI_FIELDS


# Declaration fields that must remain True on a submitted SIP application.
# Attempting to PATCH any of these to a non-true value after submission
# is rejected with 422 declaration_required before the DB write.
_MANDATORY_DECLARATIONS: tuple[str, ...] = (
    "declaration_truthful",
    "declaration_terms",
    "declaration_ref_checks",
)


# ─── Per-user rate-limit dependencies ────────────────────────────────

_rl_get = per_user_rate_limit("sip-applications-get", 60, 60)
_rl_patch = per_user_rate_limit("sip-applications-patch", 30, 60)
_rl_completion = per_user_rate_limit("sip-applications-completion", 60, 60)

_SUBMIT_MAX = 5
_SUBMIT_WINDOW_S = 3600


# ─── Helpers ─────────────────────────────────────────────────────────

def _error(status_code: int, code: str, message: str, **extra: Any) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": code, "message": message}}
    body["error"].update(extra)
    return JSONResponse(status_code=status_code, content=body)


def _new_request_id() -> str:
    return uuid.uuid4().hex[:12]


# ─── DB helpers ──────────────────────────────────────────────────────

def _fetch_application(user_id: str) -> dict[str, Any] | None:
    res = (
        get_admin_client()
        .table("sip_applications")
        .select("*")
        .eq("user_id", user_id)
        .eq("status", "draft")
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _fetch_submitted_applications(user_id: str) -> list[dict[str, Any]]:
    res = (
        get_admin_client()
        .table("sip_applications")
        .select("*")
        .eq("user_id", user_id)
        .neq("status", "draft")
        .order("submitted_at", desc=True)
        .execute()
    )
    return res.data or []


def _fetch_application_by_id(application_id: str) -> dict[str, Any] | None:
    """Fetch a single SIP application row by its id (any status)."""
    res = (
        get_admin_client()
        .table("sip_applications")
        .select("*")
        .eq("id", application_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


_EDITABLE_STATUSES = {"submitted", "under_review"}


def _is_editable(row: dict[str, Any]) -> bool:
    return row.get("status") in _EDITABLE_STATUSES and is_edit_open("sip")


# SIP/VIP intake-close gate. While cohorts.intake_open("sip") is false (no open
# cohort with sip_open, or the SIP_SUBMISSIONS_CLOSED kill switch), no NEW SIP
# application may be started or submitted. Existing rows are untouched, so
# applicants who already have a draft/submission keep full access (including
# the edit-after-submit window). TIR is a separate router and is unaffected.
_SIP_CLOSED_CODE = "sip_submissions_closed"
_SIP_CLOSED_MSG = "VIP applications are closed; new applications are no longer accepted."


def _sip_closed_response() -> JSONResponse:
    return _error(status.HTTP_403_FORBIDDEN, _SIP_CLOSED_CODE, _SIP_CLOSED_MSG)


def _locked_response(gate: reapply.Eligibility) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": reapply.locked_detail(gate)})


def _create_draft(user_id: str) -> dict[str, Any]:
    res = (
        get_admin_client()
        .table("sip_applications")
        .insert({"user_id": user_id, "cohort_year": cohorts.intake_year()})
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise RuntimeError("insert returned no rows")
    return rows[0]


def _start_draft(user_id: str) -> dict[str, Any] | JSONResponse:
    """New draft for the open intake, or the 403 that refuses it."""
    if not cohorts.intake_open("sip"):
        return _sip_closed_response()
    gate = reapply.check(user_id, "sip")
    if not gate.eligible:
        return _locked_response(gate)
    return _create_draft(user_id)


def _resume_upload_exists(user_id: str, resume_file_id: Any) -> bool:
    """The CV id must point at this user's own VIP upload."""
    res = (
        get_admin_client()
        .table("sip_resume_uploads")
        .select("id")
        .eq("id", str(resume_file_id))
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    return bool(res.data)


def _stamp_submission(application_id: str, year: int) -> int:
    """cohort_year + the year's display number (migration 050 stamp_submission)."""
    res = get_admin_client().rpc(
        "stamp_submission", {"p_track": "sip", "p_id": application_id, "p_year": year},
    ).execute()
    return int(res.data)


def _update_application(application_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    res = (
        get_admin_client()
        .table("sip_applications")
        .update(patch)
        .eq("id", application_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise RuntimeError("update returned no rows")
    return rows[0]


def _audit(*, user_id: str, action: str, metadata: dict[str, Any],
           request: Request | None = None) -> None:
    try:
        get_admin_client().table("audit_logs").insert({
            "user_id": user_id,
            "action": action,
            "metadata": metadata,
            "ip_address": (request.client.host if request and request.client else None),
            "user_agent": (request.headers.get("user-agent") if request else None),
        }).execute()
    except Exception:
        log.warning("audit log insert failed",
                    extra={"action": action, "user_id": user_id})


def _send_submission_email(user_id: str, email: str, full_name: str,
                            application_id: str) -> None:
    try:
        from ..services.email_service import get_email_service
        get_email_service().send_submission_confirmation(
            to=email,
            applicant_name=full_name or email,
            application_id=application_id,
            track="sip",
        )
    except NotImplementedError:
        log.warning("submission email skipped",
                    extra={"user_id": user_id, "track": "sip"})
    except Exception as exc:
        log.warning("submission email delivery failed",
                    extra={"user_id": user_id, "track": "sip", "err": str(exc)})


# ─── Routes ──────────────────────────────────────────────────────────

@router.get("/me", response_model=SipApplicationRead, dependencies=[Depends(_rl_get)])
async def get_application(current_user: dict = Depends(get_current_user)):
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    try:
        row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(row, JSONResponse):
            return row
    except Exception:
        log.exception("sip_applications.get failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      f"Could not load SIP application (ref {req_id}).")

    return SipApplicationRead.model_validate(row)


@router.patch("/me", response_model=SipApplicationRead,
              dependencies=[Depends(_rl_patch)])
async def patch_application(
    request: Request,
    body: dict[str, Any],
    current_user: dict = Depends(get_current_user),
):
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    if not isinstance(body, dict):
        return _error(status.HTTP_400_BAD_REQUEST, "invalid_body",
                      "Request body must be a JSON object.")

    # Soft-drop unknown fields rather than failing the whole batch.
    # Combined with SipApplicationUpdate's extra="ignore", any stale field
    # (e.g. from a wizard schema that's drifted from the DB) is logged for
    # visibility and silently stripped — never poisoning saves of the
    # other valid fields in the same PATCH.
    writable = _writable_fields()
    unknown = sorted(k for k in body if k not in writable)
    if unknown:
        log.warning(
            "sip-applications PATCH dropped unknown fields",
            extra={"user_id": user_id, "ref": req_id, "unknown": unknown},
        )
        body = {k: v for k, v in body.items() if k in writable}
        if not body:
            return _error(status.HTTP_400_BAD_REQUEST, "empty_patch",
                          "No writable fields in request body.",
                          unknown=unknown)

    try:
        patch_model = SipApplicationUpdate(**body)
    except ValidationError as exc:
        return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "validation_error",
                      "One or more fields failed validation.",
                      errors=exc.errors())

    patch_dict: dict[str, Any] = patch_model.model_dump(mode="json", exclude_unset=True)
    if not patch_dict:
        return _error(status.HTTP_400_BAD_REQUEST, "empty_patch",
                      "At least one writable field is required.")

    try:
        current_row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(current_row, JSONResponse):
            return current_row
    except Exception:
        log.exception("sip_applications.patch fetch failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      f"Could not load SIP application (ref {req_id}).")

    if current_row.get("status") != "draft":
        return _error(status.HTTP_409_CONFLICT, "not_draft",
                      f"Application is already {current_row.get('status')}.")

    merged = {**current_row, **patch_dict}
    new_pct, _missing = submission_rules.completion("sip", merged)
    patch_dict["completion_pct"] = new_pct

    try:
        updated = _update_application(current_row["id"], patch_dict)
    except Exception:
        log.exception("sip_applications.patch update failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "update_failed",
                      f"Could not save changes (ref {req_id}).")

    _audit(user_id=user_id, action="sip_application.section_saved",
           metadata={"fields": sorted(patch_dict.keys())}, request=request)

    return SipApplicationRead.model_validate(updated)


@router.patch(
    "/{application_id}",
    response_model=SipApplicationRead,
    dependencies=[Depends(_rl_patch)],
)
async def edit_submitted_application(
    application_id: str,
    request: Request,
    body: dict[str, Any],
    current_user: dict = Depends(get_current_user),
):
    """Edit a *submitted* SIP application in-place during the edit window.

    Guards: owner-only (404 otherwise), status in {submitted, under_review}
    (409 not_editable), and now < SIP edit deadline (403 edit_window_closed).
    Saving stamps edited_after_submit + last_edited_at and re-queues AI screening.
    """
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    if not isinstance(body, dict):
        return _error(status.HTTP_400_BAD_REQUEST, "invalid_body", "Request body must be a JSON object.")

    writable = _writable_fields()
    body = {k: v for k, v in body.items() if k in writable}
    if not body:
        return _error(status.HTTP_400_BAD_REQUEST, "empty_patch", "No writable fields in request body.")

    try:
        patch_model = SipApplicationUpdate(**body)
    except ValidationError as exc:
        return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "validation_error",
                      "One or more fields failed validation.", errors=exc.errors())
    patch_dict = patch_model.model_dump(mode="json", exclude_unset=True)
    if not patch_dict:
        return _error(status.HTTP_400_BAD_REQUEST, "empty_patch", "At least one writable field is required.")

    try:
        row = _fetch_application_by_id(application_id)
    except Exception:
        log.exception("sip_applications.edit fetch failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      f"Could not load SIP application (ref {req_id}).")

    if row is None or row.get("user_id") != user_id:
        return _error(status.HTTP_404_NOT_FOUND, "not_found", "Application not found.")
    if row.get("status") not in _EDITABLE_STATUSES:
        return _error(status.HTTP_409_CONFLICT, "not_editable",
                      f"Application is {row.get('status')} and cannot be edited.")
    if not is_edit_open("sip"):
        return _error(status.HTTP_403_FORBIDDEN, "edit_window_closed",
                      "The edit window for this track has closed.")

    # Guard: mandatory declarations (truthful, terms, ref-checks) must remain
    # True after submission. Silently un-ticking a legal affirmation post-submit
    # could falsify the applicant's record; reject any attempt to do so.
    for _d in _MANDATORY_DECLARATIONS:
        if _d in patch_dict and patch_dict[_d] is not True:
            return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "declaration_required",
                          "Mandatory declarations cannot be unset on a submitted application.")

    patch_dict["edited_after_submit"] = True
    patch_dict["last_edited_at"] = datetime.now(timezone.utc).isoformat()

    try:
        updated = _update_application(application_id, patch_dict)
    except Exception:
        log.exception("sip_applications.edit update failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "update_failed",
                      f"Could not save changes (ref {req_id}).")

    sqs_publisher.publish(application_id, "sip")
    _audit(user_id=user_id, action="application.edited_after_submit",
           metadata={"fields": sorted(patch_dict.keys())}, request=request)

    read = SipApplicationRead.model_validate(updated)
    read.editable = _is_editable(updated)
    read.edit_deadline = edit_deadline_for("sip")
    return read


@router.post("/me/submit", response_model=SipSubmissionResult)
async def submit_application(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    # SIP/VIP intake closed → reject all submissions (incl. existing drafts) before
    # touching rate budget or the DB.
    if not cohorts.intake_open("sip"):
        return _sip_closed_response()

    # Check-only — raises 429 if over quota without consuming a slot.
    check_rate("sip-applications-submit", user_id, _SUBMIT_MAX, _SUBMIT_WINDOW_S)

    try:
        row = _fetch_application(user_id)
    except Exception:
        log.exception("sip_applications.submit fetch failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            f"Could not load SIP application (ref {req_id}).",
        )

    if row is None:
        return _error(
            status.HTTP_404_NOT_FOUND,
            "no_application",
            "No application found to submit.",
        )

    if row.get("status") != "draft":
        return _error(
            status.HTTP_409_CONFLICT,
            "not_draft",
            f"Application is already {row.get('status')}.",
        )

    # Hidden answers are cleared first so a stale answer to a question the
    # applicant can no longer see never blocks (or reaches reviewers).
    cleared = submission_rules.hidden_answer_patch("sip", row)
    candidate = {**row, **cleared}
    errors, warnings = submission_rules.validate("sip", candidate)

    try:
        gate = reapply.check(user_id, "sip")
        if "resume_file_id" not in errors and not _resume_upload_exists(
            user_id, candidate.get("resume_file_id")
        ):
            errors["resume_file_id"] = "We couldn't find your CV. Please upload it again."
    except Exception:
        log.exception("sip_applications.submit checks failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            f"Could not check your application (ref {req_id}).",
        )

    if not gate.eligible:
        return _locked_response(gate)

    if errors:
        log.info(
            "sip_applications.submit blocked — incomplete",
            extra={"request_id": req_id, "user_id": user_id, "fields": sorted(errors)},
        )
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={"detail": {
                "code": "incomplete",
                "message": "Please complete the highlighted answers before submitting.",
                "fields": errors,
                "warnings": warnings,
            }},
        )

    # Stamp cohort year + the year's display number BEFORE the status flip: a
    # failed stamp leaves a plain draft, and a re-stamp keeps the number.
    year = cohorts.intake_year()
    try:
        display_seq = _stamp_submission(row["id"], year)
        # Flip status — submitted_at is stamped by the DB trigger.
        submitted = _update_application(row["id"], {
            **cleared,
            "status": "submitted",
            "completion_pct": submission_rules.completion("sip", candidate)[0],
        })
    except Exception:
        log.exception("sip_applications.submit update failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "submit_failed",
            f"Could not submit application (ref {req_id}).",
        )
    display_id = compose_display_id("sip", display_seq)

    if gate.override_id:
        try:
            reapply.consume_override(gate.override_id, submitted["id"])
        except Exception:
            log.exception("sip_applications.submit override consume failed",
                          extra={"request_id": req_id, "override_id": gate.override_id})

    record_rate("sip-applications-submit", user_id)

    _audit(user_id=user_id, action="sip_application.submitted",
           metadata={"application_id": submitted["id"], "cohort_year": year,
                     "display_id": display_id, "reapply_override": gate.override_id,
                     "rdi_apply": submitted.get("rdi_apply")},
           request=request)

    sqs_publisher.publish(submitted["id"], "sip")

    _send_submission_email(
        user_id=user_id,
        email=current_user.get("email") or submitted.get("basic_email") or "",
        full_name=submitted.get("basic_full_name") or "",
        application_id=submitted["id"],
    )

    submitted_at = submitted.get("submitted_at")
    if isinstance(submitted_at, str):
        submitted_at_dt = datetime.fromisoformat(submitted_at.replace("Z", "+00:00"))
    elif isinstance(submitted_at, datetime):
        submitted_at_dt = submitted_at
    else:
        submitted_at_dt = datetime.utcnow()

    return SipSubmissionResult(
        ok=True,
        application_id=submitted["id"],
        submitted_at=submitted_at_dt,
        display_id=display_id,
        cohort_year=year,
    )


@router.get("/me/submitted", response_model=list[SipApplicationRead],
            dependencies=[Depends(_rl_get)])
async def list_submitted_applications(current_user: dict = Depends(get_current_user)):
    user_id = current_user["user_id"]
    try:
        rows = _fetch_submitted_applications(user_id)
    except Exception:
        log.exception("sip_applications.list_submitted failed",
                      extra={"user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      "Could not load past applications.")
    out = []
    for r in rows:
        # Per-row resilience: one unserializable row must never 500 the whole
        # list (which would strand the applicant on the "closed" screen).
        try:
            read = SipApplicationRead.model_validate(r)
        except Exception:
            log.warning("sip list_submitted: skipping unserializable row",
                        extra={"user_id": user_id, "application_id": r.get("id")})
            continue
        read.editable = _is_editable(r)
        read.edit_deadline = edit_deadline_for("sip")
        out.append(read)
    return out


@router.get("/me/completion", response_model=SipCompletionStatus,
            dependencies=[Depends(_rl_completion)])
async def get_completion(current_user: dict = Depends(get_current_user)):
    user_id = current_user["user_id"]
    try:
        row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(row, JSONResponse):
            return row
    except Exception:
        log.exception("sip_applications.completion fetch failed",
                      extra={"user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      "Could not load completion status.")

    pct, missing = submission_rules.completion("sip", row)
    return SipCompletionStatus(
        completion_pct=pct,
        missing_required_fields=missing,
        current_section=row.get("current_section"),
    )
