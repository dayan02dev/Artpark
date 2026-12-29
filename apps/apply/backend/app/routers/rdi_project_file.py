"""RDI project document (VIP wizard, RDI Scheme step) — signed-URL direct upload.

The document can be up to 10 MiB, past the ~6 MB API Gateway/Lambda payload cap,
so the browser uploads it straight to Storage (same pattern as
profile_completion_service.create_evidence_upload_url):

    POST   /sip-applications/me/rdi-project-file/upload-url  {name, size, mime}
           -> {upload_url, path, token}; the browser PUTs the file to upload_url
    POST   /sip-applications/me/rdi-project-file/finalize    {path, name, size, mime}
           -> checks the object exists under the caller's prefix and is ≤ 10 MiB,
              stores sip_applications.rdi_project_file, returns the application row
    DELETE /sip-applications/me/rdi-project-file             -> clears it

Bucket `sip-evidence-files`, path `<uid>/rdi/<uuid>.<ext>`. Draft only. Off
while settings.feature_rdi is off.
"""
from __future__ import annotations

import contextlib
import logging
import re
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..config import settings
from ..deps import get_current_user, require_track
from ..models.sip_application import SipApplicationRead
from ..supabase_client import get_admin_client
from ..utils.rate_limit import per_user_rate_limit

log = logging.getLogger(__name__)

router = APIRouter(
    prefix="/sip-applications/me/rdi-project-file",
    tags=["sip-applications"],
    dependencies=[Depends(require_track("sip"))],
)

BUCKET = "sip-evidence-files"
MAX_BYTES = 10 * 1024 * 1024
MIME_TO_EXT = {
    "application/pdf": "pdf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
}
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"

_rl = per_user_rate_limit("rdi-project-file", 30, 3600)


class UploadUrlBody(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(gt=0)
    mime: str = Field(max_length=200)


class FinalizeBody(UploadUrlBody):
    path: str = Field(max_length=500)


def _error(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"error": {"code": code, "message": message}})


def _fetch_draft(user_id: str) -> dict[str, Any] | None:
    rows = (
        get_admin_client()
        .table("sip_applications")
        .select("*")
        .eq("user_id", user_id)
        .eq("status", "draft")
        .order("created_at", desc=True)
        .limit(1)
        .execute()
        .data
    ) or []
    return rows[0] if rows else None


def _update(application_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    rows = (
        get_admin_client().table("sip_applications").update(patch).eq("id", application_id).execute().data
    ) or []
    if not rows:
        raise RuntimeError("update returned no rows")
    return rows[0]


def _stored_size(path: str) -> int | None:
    """Size in bytes of the uploaded object, None when it isn't in Storage."""
    folder, name = path.rsplit("/", 1)
    items = get_admin_client().storage.from_(BUCKET).list(folder, {"search": name}) or []
    item = next((i for i in items if i.get("name") == name), None)
    if item is None:
        return None
    return int(((item.get("metadata") or {}).get("size")) or 0)


def _remove(path: str) -> None:
    with contextlib.suppress(Exception):
        get_admin_client().storage.from_(BUCKET).remove([path])


def _check_file(body: UploadUrlBody) -> JSONResponse | None:
    if body.mime.lower() not in MIME_TO_EXT:
        return _error(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "unsupported_media",
                      "Upload the project document as a PDF, DOC or DOCX.")
    if body.size > MAX_BYTES:
        return _error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "too_large",
                      "The project document must be 10 MB or smaller.")
    return None


def _draft_or_error(user_id: str) -> dict[str, Any] | JSONResponse:
    if not settings.feature_rdi:
        return _error(status.HTTP_404_NOT_FOUND, "rdi_disabled", "The RDI Scheme is not open.")
    row = _fetch_draft(user_id)
    if row is None:
        return _error(status.HTTP_404_NOT_FOUND, "application_missing",
                      "No VIP application found. Start the wizard first.")
    return row


@router.post("/upload-url", dependencies=[Depends(_rl)])
async def create_upload_url(body: UploadUrlBody, current_user: dict = Depends(get_current_user)):
    user_id = current_user["user_id"]
    bad = _check_file(body)
    if bad:
        return bad
    row = _draft_or_error(user_id)
    if isinstance(row, JSONResponse):
        return row

    path = f"{user_id}/rdi/{uuid.uuid4()}.{MIME_TO_EXT[body.mime.lower()]}"
    signed = get_admin_client().storage.from_(BUCKET).create_signed_upload_url(path) or {}
    url = signed.get("signed_url") or signed.get("signedURL") or signed.get("signedUrl") or signed.get("url")
    if not url:
        log.error("rdi upload-url: storage returned no signed url", extra={"user_id": user_id})
        return _error(status.HTTP_502_BAD_GATEWAY, "storage_failed", "Could not start the upload.")
    if url.startswith("/"):
        url = settings.supabase_url.rstrip("/") + url
    return {"upload_url": url, "path": path, "token": signed.get("token")}


@router.post("/finalize", dependencies=[Depends(_rl)])
async def finalize_upload(body: FinalizeBody, current_user: dict = Depends(get_current_user)):
    user_id = current_user["user_id"]
    bad = _check_file(body)
    if bad:
        return bad
    mime = body.mime.lower()
    if not re.fullmatch(rf"{re.escape(user_id)}/rdi/{_UUID}\.{MIME_TO_EXT[mime]}", body.path):
        return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "bad_path",
                      "That upload doesn't belong to this application.")
    row = _draft_or_error(user_id)
    if isinstance(row, JSONResponse):
        return row

    size = _stored_size(body.path)
    if size is None:
        return _error(status.HTTP_422_UNPROCESSABLE_ENTITY, "file_not_found",
                      "We couldn't find the uploaded file. Please upload it again.")
    if size > MAX_BYTES:
        _remove(body.path)
        return _error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "too_large",
                      "The project document must be 10 MB or smaller.")

    entry = {
        "file_uuid": body.path.rsplit("/", 1)[1].rsplit(".", 1)[0],
        "path": body.path,
        "name": body.name,
        "size": size,
        "mime": mime,
        "uploaded_at": datetime.now(UTC).isoformat(),
    }
    old = row.get("rdi_project_file")
    updated = _update(row["id"], {"rdi_project_file": entry})
    if isinstance(old, dict) and old.get("path") and old["path"] != body.path:
        _remove(old["path"])
    return SipApplicationRead.model_validate(updated)


@router.delete("", dependencies=[Depends(_rl)])
async def delete_file(current_user: dict = Depends(get_current_user)):
    row = _draft_or_error(current_user["user_id"])
    if isinstance(row, JSONResponse):
        return row
    old = row.get("rdi_project_file")
    updated = _update(row["id"], {"rdi_project_file": None})
    if isinstance(old, dict) and old.get("path"):
        _remove(old["path"])
    return SipApplicationRead.model_validate(updated)
