"""Public tender listing read by www.artpark.in/tenders at runtime (no auth).

    GET /public/tenders                             every non-draft tender
    GET /public/tenders/{slug}                      one tender
    GET /public/tenders/{slug}/documents/{doc_id}   302 → 10-minute signed URL
                                                    (stored file) or the link

Lists are cacheable for 60 s, so a publish shows on the website within a
minute. Drafts never leave the API: every read filters on the public statuses.
"""
# NOTE: no `from __future__ import annotations` — FastAPI resolves the
# Request/Response parameters from the signature.

from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi import status as http_status
from fastapi.responses import RedirectResponse

from ..services import tenders as svc
from ..supabase_client import get_admin_client

router = APIRouter(prefix="/public/tenders", tags=["tenders-public"])

_CACHE_CONTROL = "public, max-age=60"


def _public_rows(sb: Any, **filters: str) -> list[dict[str, Any]]:
    query = (sb.table("tenders").select(svc.PUBLIC_TENDER_COLUMNS)
             .in_("status", list(svc.PUBLIC_STATUSES)))
    for column, value in filters.items():
        query = query.eq(column, value)
    rows = query.execute().data or []
    return [r for r in rows if r.get("status") in svc.PUBLIC_STATUSES]


def _tender_by_slug(sb: Any, slug: str) -> dict[str, Any]:
    rows = _public_rows(sb, slug=slug)
    if not rows:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "tender_not_found", "Tender not found.")
    return rows[0]


@router.get("")
async def list_public_tenders(request: Request, response: Response) -> dict[str, Any]:
    """Published first (soonest bid due date first), then closed / awarded /
    cancelled, newest first."""
    sb = get_admin_client()
    rows = sorted(_public_rows(sb), key=svc.public_order_key)
    docs = svc.load_documents(sb, [r["id"] for r in rows])
    base = svc.api_base_url(request)
    response.headers["Cache-Control"] = _CACHE_CONTROL
    return {"tenders": [svc.public_tender(r, docs.get(r["id"], []), base) for r in rows]}


@router.get("/{slug}")
async def get_public_tender(slug: str, request: Request, response: Response) -> dict[str, Any]:
    sb = get_admin_client()
    tender = _tender_by_slug(sb, slug)
    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    response.headers["Cache-Control"] = _CACHE_CONTROL
    return svc.public_tender(tender, docs, svc.api_base_url(request))


@router.get("/{slug}/documents/{doc_id}")
async def open_public_document(slug: str, doc_id: str) -> RedirectResponse:
    """Redirect to the document. Stored files get a fresh 10-minute signed URL
    per click, so the private bucket never needs a public link."""
    sb = get_admin_client()
    tender = _tender_by_slug(sb, slug)
    docs = svc.load_documents(sb, [tender["id"]]).get(tender["id"], [])
    doc = next((d for d in docs if d["id"] == doc_id), None)
    if doc is None:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "document_not_found",
                            "Document not found.")
    url = (svc.sign_url(sb, svc.TENDER_BUCKET, doc["storage_path"])
           if doc.get("storage_path") else doc.get("href"))
    if not url:
        raise svc.api_error(http_status.HTTP_404_NOT_FOUND, "file_not_available",
                            "This document isn't available right now. Try again later.")
    return RedirectResponse(url, status_code=http_status.HTTP_302_FOUND,
                            headers={"Cache-Control": "no-store"})
