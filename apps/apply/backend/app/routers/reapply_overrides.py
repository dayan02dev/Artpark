"""Admin overrides of the re-apply gate (services/reapply).

    POST /admin/platform/reapply-overrides   {email | user_id, track: tir|sip, reason}
        Grants ONE extra application in that programme: the next submit that
        the gate would have refused goes through and consumes the override.
    GET  /admin/platform/reapply-overrides?user_id=
        Overrides, newest first (one user's, or the latest 200).

Same capability as admin decisions. Every grant is written to audit_log_v2 as
`reapply.override` with the reason.
"""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, model_validator

from ..deps import get_current_user
from ..rbac import require_capability
from ..services.audit import actor_role_of, write_audit
from ..supabase_client import get_admin_client

router = APIRouter(prefix="/admin/platform", tags=["admin-platform"])

_COLUMNS = "id,user_id,track,reason,granted_by,created_at,used_at,used_application_id"
_LIST_LIMIT = 200


class OverrideBody(BaseModel):
    email: str | None = Field(default=None, max_length=320)
    user_id: str | None = Field(default=None, max_length=64)
    track: Literal["tir", "sip"]
    reason: str = Field(max_length=2000)

    @model_validator(mode="after")
    def _check(self) -> OverrideBody:
        if not (self.email or "").strip() and not (self.user_id or "").strip():
            raise ValueError("email or user_id is required")
        if len(self.reason.strip()) < 5:
            raise ValueError("reason must be at least 5 characters")
        return self


def _resolve_user_id(sb, body: OverrideBody) -> str:
    if body.user_id and body.user_id.strip():
        rows = sb.table("profiles").select("id").eq("id", body.user_id.strip()).limit(1).execute().data
    else:
        rows = (sb.table("profiles").select("id").eq("email", body.email.strip().lower())
                .limit(1).execute().data)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND,
                            detail={"code": "user_not_found", "message": "No applicant with that email or id."})
    return rows[0]["id"]


@router.post(
    "/reapply-overrides",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_capability("decide_application"))],
)
async def grant_override(body: OverrideBody, user: dict = Depends(get_current_user)) -> dict[str, Any]:
    sb = get_admin_client()
    user_id = _resolve_user_id(sb, body)
    rows = sb.table("reapply_overrides").insert({
        "user_id": user_id,
        "track": body.track,
        "reason": body.reason.strip(),
        "granted_by": user["user_id"],
    }).execute().data
    if not rows:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail={"code": "insert_failed", "message": "Could not save the override."})
    row = rows[0]
    write_audit(
        actor_user_id=user["user_id"],
        actor_role=actor_role_of(user),
        action_type="reapply.override",
        target_table="reapply_overrides",
        target_id=row["id"],
        after={"user_id": user_id, "track": body.track},
        reason=body.reason.strip(),
    )
    return row


@router.get(
    "/reapply-overrides",
    dependencies=[Depends(require_capability("decide_application"))],
)
async def list_overrides(user_id: str | None = Query(None, max_length=64)) -> list[dict[str, Any]]:
    q = get_admin_client().table("reapply_overrides").select(_COLUMNS)
    if user_id:
        q = q.eq("user_id", user_id)
    return q.order("created_at", desc=True).limit(_LIST_LIMIT).execute().data or []
