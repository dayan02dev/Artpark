"""Request bodies for the tender portal routers (migration 048).

Fields are deliberately loose at the type level (mostly ``str | None``): the
semantic checks (GSTIN/PAN/IFSC formats, required documents, IST dates) live in
``app.services.tenders`` so every problem comes back as one
``{"detail": {"code", "message", "fields"}}`` error the frontends can show,
instead of FastAPI's raw validation list.

Every file reaches storage directly through a signed upload URL (the 6 MB
API Gateway/Lambda body cap rules out multipart), so file-bearing bodies only
ever carry storage ``path``s.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

# ─── Vendor registration ─────────────────────────────────────────


class VendorDocumentIn(BaseModel):
    """One KYC document, as returned by POST /vendor/me/files/confirm."""

    path: str
    name: str | None = None
    mime: str | None = None
    size: int | None = None
    uploaded_at: str | None = None


class TurnoverRow(BaseModel):
    fy: str
    amount_inr: float


class VendorIn(BaseModel):
    legal_name: str | None = None
    trade_name: str | None = None
    entity_type: str | None = None
    year_incorporated: int | None = None
    cin: str | None = None
    website: str | None = None
    gstin: str | None = None
    pan: str | None = None
    address_line: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    country: str | None = None
    categories: list[str] = Field(default_factory=list)
    capabilities: str | None = None
    turnover: list[TurnoverRow] = Field(default_factory=list)
    employees: int | None = None
    msme_udyam: str | None = None
    dpiit_number: str | None = None
    mii_class: str | None = None
    contact_name: str | None = None
    contact_designation: str | None = None
    contact_email: str | None = None
    contact_phone: str | None = None
    alt_contact_name: str | None = None
    alt_contact_email: str | None = None
    alt_contact_phone: str | None = None
    bank_account_name: str | None = None
    bank_account_number: str | None = None
    bank_ifsc: str | None = None
    bank_name: str | None = None
    documents: dict[str, VendorDocumentIn] = Field(default_factory=dict)
    decl_not_debarred: bool = False
    decl_no_conflict: bool = False
    decl_truthful: bool = False
    # Free-form here; clean_vendor validates keys and values (VENDOR_EXTRA_*).
    extra: dict[str, Any] | None = None


class VendorRegisterIn(VendorIn):
    password: str | None = None


class VendorFileUploadUrlIn(BaseModel):
    kind: str
    name: str | None = None
    mime: str


class VendorFileConfirmIn(BaseModel):
    kind: str
    path: str
    name: str | None = None
    mime: str | None = None


# ─── Bids ────────────────────────────────────────────────────────


class BidUploadUrlIn(BaseModel):
    kind: str
    name: str | None = None


class BidFileIn(BaseModel):
    kind: str
    path: str
    name: str | None = None


class BidSubmitIn(BaseModel):
    files: list[BidFileIn] = Field(default_factory=list)
    quoted_amount: float | None = None
    note: str | None = None


# ─── Tender admin ────────────────────────────────────────────────


class AdminUploadUrlIn(BaseModel):
    name: str | None = None
    mime: str


class TenderUploadRef(BaseModel):
    """A file uploaded through POST /tender-admin/uploads/upload-url."""

    path: str
    name: str | None = None
    size: int | None = None


class TenderFieldsIn(BaseModel):
    """TenderFields — every key nullable. Dates: published_on YYYY-MM-DD;
    the four timestamps ISO 8601 (no offset = IST)."""

    tender_no: str | None = None
    kind: str | None = None
    title: str | None = None
    category: str | None = None
    summary: str | None = None
    eligibility: str | None = None
    submission_mode: str | None = None
    published_on: str | None = None
    prebid_at: str | None = None
    prebid_venue: str | None = None
    bid_due_at: str | None = None
    tech_open_at: str | None = None
    fin_open_at: str | None = None
    emd_amount: float | None = None
    emd_note: str | None = None
    tender_fee: float | None = None
    estimated_value: float | None = None
    contact_name: str | None = None
    contact_email: str | None = None
    contact_phone: str | None = None
    no_prebid: bool | None = None


class TenderCreateIn(TenderFieldsIn):
    status: str | None = None
    tender_document: TenderUploadRef | None = None
    extracted: dict[str, Any] | None = None


class TenderPatchIn(TenderFieldsIn):
    phase: int | None = None
    note: str | None = None
    award_note: str | None = None


class TenderStatusIn(BaseModel):
    status: str
    award_note: str | None = None


class TenderDocumentIn(BaseModel):
    """Either a stored upload (``path`` [+ ``name``]) or an external ``href``."""

    label: str | None = None
    role: str | None = None
    path: str | None = None
    name: str | None = None
    href: str | None = None


class VendorReviewIn(BaseModel):
    note: str | None = None
