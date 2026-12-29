"""Applications router (Phase 4, Phase 8 rate-limit audit).

Endpoints (all require auth via `get_current_user`):

    GET    /applications/me             fetch-or-create draft, return full row
    PATCH  /applications/me             partial update, status must be 'draft'
    POST   /applications/me/submit      strict validate → status='submitted'
    GET    /applications/me/completion  completion_pct + missing_required_fields

Intake and re-apply gate
    A NEW draft is created only while the TIR intake is open
    (cohorts.intake_open) and the re-apply gate (services/reapply) allows it;
    it carries cohort_year = cohorts.intake_year(). Submit re-checks both.
    Closed → 403 tir_submissions_closed; gate → 403 {"detail": reapply_locked}.

Rate limits (per spec; enforced via utils/rate_limit.per_user_rate_limit):
    GET    /me              60/min/user
    PATCH  /me              30/min/user
    POST   /me/submit        5/hour/user
    GET    /me/completion   60/min/user

Design notes
    * Admin client bypasses RLS because we've already verified the caller via
      `get_current_user`. Every DB call is filtered by `user_id = caller`.
    * PATCH re-computes `completion_pct` server-side after applying the patch.
    * Submit enforces services/submission_rules (the 2027 question set):
      hidden answers are cleared, then any gap → 422 {"detail": incomplete}.
      On success the row is stamped with its cohort year + display number.
    * Email confirmation on submit is best-effort: if the SES service fails
      or isn't configured, we log a warning and still return success to the
      applicant. The submission is already written.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from ..deps import get_current_user, require_track
from ..models.application import (
    ApplicationRead,
    ApplicationUpdate,
    CompletionStatus,
    SubmissionResult,
)
from ..services import cohorts, reapply, sqs_publisher, submission_rules
from ..services.edit_window import edit_deadline_for, is_edit_open
from ..services.stats import compose_display_id
from ..supabase_client import get_admin_client
from ..utils.rate_limit import (
    check_rate,
    per_user_rate_limit,
    record_rate,
    reset_buckets_for_tests,
)

log = logging.getLogger(__name__)

router = APIRouter(
    prefix="/applications",
    tags=["applications"],
    dependencies=[Depends(require_track("tir"))],
)


# ─── Config: which columns are writable / required / enum-valued ─────

WRITABLE_FIELDS: set[str] = set(ApplicationUpdate.model_fields.keys())

# Declaration fields that must remain True on a submitted application.
# Attempting to PATCH any of these to a non-true value after submission
# is rejected with 422 declaration_required before the DB write.
_MANDATORY_DECLARATIONS: tuple[str, ...] = (
    "declaration_truthful",
    "declaration_terms",
    "declaration_ref_checks",
)


# ─── Per-user rate-limit dependencies ────────────────────────────────
# Backed by utils/rate_limit.per_user_rate_limit (in-memory sliding window
# keyed on user_id). Shared primitive with auth/resume/support routers.

_rl_get = per_user_rate_limit("applications-get", 60, 60)          # 60/min
_rl_patch = per_user_rate_limit("applications-patch", 30, 60)       # 30/min
_rl_completion = per_user_rate_limit("applications-completion", 60, 60)  # 60/min

# Submit uses check-only + record-on-success. A failed 422 (word-count /
# missing-field validation) MUST NOT consume the caller's hourly quota, or
# users iterating on validation errors lock themselves out. Same split we
# use for /auth/request-otp.
_SUBMIT_MAX = 5
_SUBMIT_WINDOW_S = 3600


def _reset_patch_rate_limits() -> None:
    """Test hook — flushes all in-memory rate-limit state."""
    reset_buckets_for_tests()


# ─── Error helpers ───────────────────────────────────────────────────

def _error(status_code: int, code: str, message: str, **extra: Any) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": code, "message": message}}
    body["error"].update(extra)
    return JSONResponse(status_code=status_code, content=body)


def _new_request_id() -> str:
    return uuid.uuid4().hex[:12]


# ─── DB access (small helpers so tests can monkey-patch) ─────────────

def _fetch_application(user_id: str) -> dict[str, Any] | None:
    """Return the user's open draft, or None if they have no draft.

    Multi-app: a user can have many submitted rows but at most one draft
    (enforced by the partial-unique index applications_one_draft_per_user).
    Filtering by status='draft' here means submitted history is invisible
    to the wizard — the wizard always operates on the open draft.
    """
    res = (
        get_admin_client()
        .table("tir_applications")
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
    """All non-draft applications for this user, newest first."""
    res = (
        get_admin_client()
        .table("tir_applications")
        .select("*")
        .eq("user_id", user_id)
        .neq("status", "draft")
        .order("submitted_at", desc=True)
        .execute()
    )
    return res.data or []


def _fetch_application_by_id(application_id: str) -> dict[str, Any] | None:
    """Fetch a single application row by its id (any status)."""
    res = (
        get_admin_client()
        .table("tir_applications")
        .select("*")
        .eq("id", application_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


_EDITABLE_STATUSES = {"submitted", "under_review"}


def _is_editable(row: dict[str, Any]) -> bool:
    return row.get("status") in _EDITABLE_STATUSES and is_edit_open("tir")


# TIR intake-close gate. While cohorts.intake_open("tir") is false (no open
# cohort with tir_open, or the TIR_SUBMISSIONS_CLOSED kill switch), no NEW TIR
# application may be started or submitted. Existing rows are untouched, so
# applicants who already have a draft/submission keep read access. SIP/VIP is a
# separate router and is unaffected.
_TIR_CLOSED_CODE = "tir_submissions_closed"
_TIR_CLOSED_MSG = "TIR applications are closed; new applications are no longer accepted."


def _tir_closed_response() -> JSONResponse:
    return _error(status.HTTP_403_FORBIDDEN, _TIR_CLOSED_CODE, _TIR_CLOSED_MSG)


def _locked_response(gate: reapply.Eligibility) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": reapply.locked_detail(gate)})


def _create_draft(user_id: str) -> dict[str, Any]:
    res = (
        get_admin_client()
        .table("tir_applications")
        .insert({"user_id": user_id, "cohort_year": cohorts.intake_year()})
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise RuntimeError("insert returned no rows")
    return rows[0]


def _start_draft(user_id: str) -> dict[str, Any] | JSONResponse:
    """New draft for the open intake, or the 403 that refuses it."""
    if not cohorts.intake_open("tir"):
        return _tir_closed_response()
    gate = reapply.check(user_id, "tir")
    if not gate.eligible:
        return _locked_response(gate)
    return _create_draft(user_id)


def _resume_upload_exists(user_id: str, resume_file_id: Any) -> bool:
    """The CV id must point at this user's own upload (a client can't PATCH a
    fabricated UUID past the upload step)."""
    res = (
        get_admin_client()
        .table("tir_resume_uploads")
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
        "stamp_submission", {"p_track": "tir", "p_id": application_id, "p_year": year},
    ).execute()
    return int(res.data)


def _update_application(application_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Update by row id. Multi-app means we can no longer use user_id as
    the WHERE clause (it would touch all the user's rows including
    submitted ones). Callers must pass the id of the row to mutate."""
    res = (
        get_admin_client()
        .table("tir_applications")
        .update(patch)
        .eq("id", application_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise RuntimeError("update returned no rows")
    return rows[0]


def _audit(
    *,
    user_id: str,
    action: str,
    metadata: dict[str, Any],
    request: Request | None = None,
) -> None:
    """Fire-and-forget audit insert. Never raises."""
    try:
        get_admin_client().table("audit_logs").insert({
            "user_id": user_id,
            "action": action,
            "metadata": metadata,
            "ip_address": (request.client.host if request and request.client else None),
            "user_agent": (request.headers.get("user-agent") if request else None),
        }).execute()
    except Exception:
        log.warning("audit log insert failed", extra={"action": action, "user_id": user_id})


def _send_submission_email(user_id: str, email: str, full_name: str, application_id: str) -> None:
    """Best-effort transactional email. Never raises."""
    try:
        # Imported lazily so test code that stubs email_service doesn't need
        # AWS creds at collection time.
        from ..services.email_service import get_email_service  # noqa: WPS433

        get_email_service().send_submission_confirmation(
            to=email,
            applicant_name=full_name or email,
            application_id=application_id,
            track="tir",
        )
    except NotImplementedError:
        log.warning("submission email skipped: email service not implemented", extra={"user_id": user_id})
    except Exception as exc:
        # Includes EmailDeliveryError, missing config, AWS ClientError, etc.
        log.warning(
            "submission email delivery failed",
            extra={"user_id": user_id, "err": str(exc)},
        )


# ─── Routes ──────────────────────────────────────────────────────────

@router.get(
    "/me",
    response_model=ApplicationRead,
    dependencies=[Depends(_rl_get)],
)
async def get_application(current_user: dict = Depends(get_current_user)):
    """Fetch the caller's open draft; auto-create one if missing (intake open
    and re-apply gate passed). An existing draft is returned even while the
    gate is locked — submit is what refuses it."""
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    try:
        row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(row, JSONResponse):
            return row
    except Exception:
        log.exception("applications.get failed", extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            f"Could not load application (ref {req_id}).",
        )

    return ApplicationRead.model_validate(row)


@router.patch(
    "/me",
    response_model=ApplicationRead,
    dependencies=[Depends(_rl_patch)],
)
async def patch_application(
    request: Request,
    body: dict[str, Any],
    current_user: dict = Depends(get_current_user),
):
    """Partial update. Rejects:
      - unknown fields → 400
      - invalid types → 422
      - status != 'draft' → 409
      - > 30 PATCHes/min/user → 429 (enforced by _rl_patch dependency)
    """
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    if not isinstance(body, dict):
        return _error(
            status.HTTP_400_BAD_REQUEST,
            "invalid_body",
            "Request body must be a JSON object.",
        )

    # Soft-drop unknown fields rather than failing the whole batch.
    # Combined with ApplicationUpdate's extra="ignore", any stale field
    # is logged for visibility and silently stripped — never poisoning
    # saves of the other valid fields in the same debounced PATCH.
    unknown = sorted(k for k in body if k not in WRITABLE_FIELDS)
    if unknown:
        log.warning(
            "applications PATCH dropped unknown fields",
            extra={"user_id": user_id, "ref": req_id, "unknown": unknown},
        )
        body = {k: v for k, v in body.items() if k in WRITABLE_FIELDS}
        if not body:
            return _error(
                status.HTTP_400_BAD_REQUEST,
                "empty_patch",
                "No writable fields in request body.",
                unknown=unknown,
            )

    # Type / enum validation via the partial model.
    try:
        patch_model = ApplicationUpdate(**body)
    except ValidationError as exc:
        return _error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "validation_error",
            "One or more fields failed validation.",
            errors=exc.errors(),
        )

    patch_dict: dict[str, Any] = patch_model.model_dump(mode="json", exclude_unset=True)
    if not patch_dict:
        return _error(
            status.HTTP_400_BAD_REQUEST,
            "empty_patch",
            "At least one writable field is required.",
        )

    # Fetch current row — enforce 'draft' status.
    try:
        current_row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(current_row, JSONResponse):
            return current_row
    except Exception:
        log.exception("applications.patch fetch failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            f"Could not load application (ref {req_id}).",
        )

    if current_row.get("status") != "draft":
        return _error(
            status.HTTP_409_CONFLICT,
            "not_draft",
            f"Application is already {current_row.get('status')}; no further edits allowed.",
        )

    # Compute new completion_pct from the merged state so the DB row stays fresh.
    merged = {**current_row, **patch_dict}
    new_pct, _missing = submission_rules.completion("tir", merged)
    patch_dict["completion_pct"] = new_pct

    try:
        updated = _update_application(current_row["id"], patch_dict)
    except Exception:
        log.exception("applications.patch update failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "update_failed",
            f"Could not save changes (ref {req_id}).",
        )

    _audit(
        user_id=user_id,
        action="application.section_saved",
        metadata={"fields": sorted(patch_dict.keys())},
        request=request,
    )

    return ApplicationRead.model_validate(updated)


@router.patch(
    "/{application_id}",
    response_model=ApplicationRead,
    dependencies=[Depends(_rl_patch)],
)
async def edit_submitted_application(
    application_id: str,
    request: Request,
    body: dict[str, Any],
    current_user: dict = Depends(get_current_user),
):
    """Edit a *submitted* application in-place during the edit window.

    Guards: owner-only (404 otherwise), status in {submitted, under_review}
    (409 not_editable), and now < TIR edit deadline (403 edit_window_closed).
    Saving stamps edited_after_submit + last_edited_at and re-queues AI screening.
    """
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    if not isinstance(body, dict):
        return _error(status.HTTP_400_BAD_REQUEST, "invalid_body", "Request body must be a JSON object.")

    body = {k: v for k, v in body.items() if k in WRITABLE_FIELDS}
    if not body:
        return _error(status.HTTP_400_BAD_REQUEST, "empty_patch", "No writable fields in request body.")

    try:
        patch_model = ApplicationUpdate(**body)
    except ValidationError as exc:
        return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "validation_error",
                      "One or more fields failed validation.", errors=exc.errors())
    patch_dict = patch_model.model_dump(mode="json", exclude_unset=True)
    if not patch_dict:
        return _error(status.HTTP_400_BAD_REQUEST, "empty_patch", "At least one writable field is required.")

    try:
        row = _fetch_application_by_id(application_id)
    except Exception:
        log.exception("applications.edit fetch failed", extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "fetch_failed",
                      f"Could not load application (ref {req_id}).")

    if row is None or row.get("user_id") != user_id:
        return _error(status.HTTP_404_NOT_FOUND, "not_found", "Application not found.")
    if row.get("status") not in _EDITABLE_STATUSES:
        return _error(status.HTTP_409_CONFLICT, "not_editable",
                      f"Application is {row.get('status')} and cannot be edited.")
    if not is_edit_open("tir"):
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
        log.exception("applications.edit update failed", extra={"request_id": req_id, "user_id": user_id})
        return _error(status.HTTP_500_INTERNAL_SERVER_ERROR, "update_failed",
                      f"Could not save changes (ref {req_id}).")

    sqs_publisher.publish(application_id, "tir")
    _audit(user_id=user_id, action="application.edited_after_submit",
           metadata={"fields": sorted(patch_dict.keys())}, request=request)

    read = ApplicationRead.model_validate(updated)
    read.editable = _is_editable(updated)
    read.edit_deadline = edit_deadline_for("tir")
    return read


@router.post(
    "/me/submit",
    response_model=SubmissionResult,
)
async def submit_application(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Strict validate, then flip status to 'submitted'.

    Rate limit: 5 successful submissions per hour per user. The quota is
    consumed only after the status flip lands — validation failures (422)
    do NOT count, otherwise users iterating on word-count errors would
    lock themselves out.
    """
    req_id = _new_request_id()
    user_id = current_user["user_id"]

    # TIR intake closed → reject all submissions (incl. existing drafts) before
    # touching rate budget or the DB.
    if not cohorts.intake_open("tir"):
        return _tir_closed_response()

    # Check-only — raises 429 if over quota without consuming a slot.
    check_rate("applications-submit", user_id, _SUBMIT_MAX, _SUBMIT_WINDOW_S)

    try:
        row = _fetch_application(user_id)
    except Exception:
        log.exception("applications.submit fetch failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            f"Could not load application (ref {req_id}).",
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
    cleared = submission_rules.hidden_answer_patch("tir", row)
    candidate = {**row, **cleared}
    errors, warnings = submission_rules.validate("tir", candidate)

    try:
        gate = reapply.check(user_id, "tir")
        if "resume_file_id" not in errors and not _resume_upload_exists(
            user_id, candidate.get("resume_file_id")
        ):
            errors["resume_file_id"] = "We couldn't find your CV. Please upload it again."
    except Exception:
        log.exception("applications.submit checks failed",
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
            "applications.submit blocked — incomplete",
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
            "completion_pct": submission_rules.completion("tir", candidate)[0],
        })
    except Exception:
        log.exception("applications.submit update failed",
                      extra={"request_id": req_id, "user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "submit_failed",
            f"Could not submit application (ref {req_id}).",
        )
    display_id = compose_display_id("tir", display_seq)

    if gate.override_id:
        try:
            reapply.consume_override(gate.override_id, submitted["id"])
        except Exception:
            log.exception("applications.submit override consume failed",
                          extra={"request_id": req_id, "override_id": gate.override_id})

    # Consume the rate-limit slot now — a SUCCESSFUL submit burns one of the
    # 5/hour/user allowance. (Idempotent re-submits of an already-submitted
    # app can't reach here because the status != 'draft' guard above returns
    # 409, so this will never double-charge the quota.)
    record_rate("applications-submit", user_id)

    _audit(
        user_id=user_id,
        action="application.submitted",
        metadata={"application_id": submitted["id"], "cohort_year": year,
                  "display_id": display_id, "reapply_override": gate.override_id},
        request=request,
    )

    sqs_publisher.publish(submitted["id"], "tir")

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

    return SubmissionResult(
        ok=True,
        application_id=submitted["id"],
        submitted_at=submitted_at_dt,
        display_id=display_id,
        cohort_year=year,
    )


@router.get(
    "/me/submitted",
    response_model=list[ApplicationRead],
    dependencies=[Depends(_rl_get)],
)
async def list_submitted_applications(current_user: dict = Depends(get_current_user)):
    """Return the caller's submitted (non-draft) applications, newest first.

    Powers the "Past applications" tab. Read-only — submissions are frozen
    once the status moves off draft.
    """
    user_id = current_user["user_id"]
    try:
        rows = _fetch_submitted_applications(user_id)
    except Exception:
        log.exception("applications.list_submitted failed", extra={"user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            "Could not load past applications.",
        )
    out = []
    for r in rows:
        # Per-row resilience: one row that fails to serialize must never 500
        # the whole list (which would strand the applicant on the "closed"
        # screen). Skip + log it instead.
        try:
            read = ApplicationRead.model_validate(r)
        except Exception:
            log.warning("list_submitted: skipping unserializable row",
                        extra={"user_id": user_id, "application_id": r.get("id")})
            continue
        read.editable = _is_editable(r)
        read.edit_deadline = edit_deadline_for("tir")
        out.append(read)
    return out


@router.get(
    "/me/completion",
    response_model=CompletionStatus,
    dependencies=[Depends(_rl_completion)],
)
async def get_completion(current_user: dict = Depends(get_current_user)):
    user_id = current_user["user_id"]
    try:
        row = _fetch_application(user_id) or _start_draft(user_id)
        if isinstance(row, JSONResponse):
            return row
    except Exception:
        log.exception("applications.completion fetch failed", extra={"user_id": user_id})
        return _error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "fetch_failed",
            "Could not load completion status.",
        )

    pct, missing = submission_rules.completion("tir", row)
    return CompletionStatus(
        completion_pct=pct,
        missing_required_fields=missing,
        current_section=row.get("current_section"),
    )
