"""Tender portal domain helpers (migration 048).

Shared by routers/tenders_public.py, routers/vendor.py and
routers/tender_admin.py:

  - constants (buckets, statuses, kinds, size caps) and the IST clock
  - validation + normalisation of VendorIn, TenderFields and bid files
  - storage: signed upload URLs (every file goes straight to storage — the
    6 MB API Gateway/Lambda body cap rules out multipart), 10-minute download
    URLs, and probes (existence, size, magic bytes) of uploaded objects
  - row → response serialisers (PublicTender, AdminTender, Bid, Vendor)
  - side effects that never fail a request: audit_logs rows and emails
  - LLM extraction of TenderFields from a tender PDF/DOCX

Every function takes the Supabase client (``sb``) from its router, which is
where tests swap in a fake.
"""

from __future__ import annotations

import logging
import re
import unicodedata
import uuid
from collections.abc import Callable, Iterable
from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Any

import httpx
from fastapi import HTTPException, Request
from fastapi import status as http_status

from ..config import settings
from . import user_lookup
from .email_service import EmailService, frontend_url, get_email_service
from .file_parser import DOCX_MIME, PDF_MIME, extract_text
from .llm_service import LLMParseError, OpenRouterClient

log = logging.getLogger(__name__)

# ─── Constants ───────────────────────────────────────────────────

IST = timezone(timedelta(hours=5, minutes=30))
SIGNED_URL_TTL_S = 600  # 10 minutes

TENDER_BUCKET = "tender-documents"
VENDOR_BUCKET = "vendor-files"
# Behind the api.artpark.in custom domain the request's own base URL is not
# reliable, so production document links use the public API origin.
PROD_API_BASE = "https://api.artpark.in"

PUBLIC_STATUSES = ("published", "closed", "awarded", "cancelled")
TENDER_STATUSES = ("draft", *PUBLIC_STATUSES)
VENDOR_STATUSES = ("pending", "approved", "rejected", "suspended")
VENDOR_EDITABLE_STATUSES = ("pending", "rejected")
TENDER_KINDS = ("tender", "rfp", "eoi")
DOC_ROLES = ("tender", "result", "other")

ENTITY_TYPES = (
    "sole_proprietor", "partnership", "llp", "private_limited",
    "public_limited", "not_for_profit", "government", "other",
)
NO_INCORPORATION_CERT = frozenset({"sole_proprietor", "partnership"})
MII_CLASSES = ("class1", "class2", "non_local")
VENDOR_DOC_LABELS = {
    "gst_certificate": "GST registration certificate",
    "pan_card": "PAN card",
    "incorporation_certificate": "certificate of incorporation",
    "udyam_certificate": "Udyam registration certificate",
    "dpiit_certificate": "DPIIT recognition certificate",
    "cancelled_cheque": "cancelled cheque",
}
BID_KIND_LABELS = {
    "technical": "Technical bid",
    "financial": "Financial bid",
    "other": "Other document",
}
MAX_OTHER_BID_FILES = 3
BID_NOTE_MAX = 2000

_MB = 1024 * 1024
KYC_MAX_BYTES = 10 * _MB
BID_MAX_BYTES = 20 * _MB
TENDER_FILE_MAX_BYTES = 20 * _MB
EXTRACT_MAX_CHARS = 40_000

PNG_MIME = "image/png"
JPEG_MIME = "image/jpeg"
KYC_TYPES = {PDF_MIME: "pdf", JPEG_MIME: "jpg", PNG_MIME: "png"}
BID_TYPES = {PDF_MIME: "pdf"}
TENDER_FILE_TYPES = {PDF_MIME: "pdf", DOCX_MIME: "docx"}
FILE_TYPE_LABELS = {PDF_MIME: "PDF", JPEG_MIME: "JPG", PNG_MIME: "PNG", DOCX_MIME: "DOCX"}
_MIME_ALIASES = {"image/jpg": JPEG_MIME, "image/pjpeg": JPEG_MIME, "application/x-pdf": PDF_MIME}

GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
PINCODE_IN_RE = re.compile(r"^[0-9]{6}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FY_RE = re.compile(r"^\d{4}-\d{2}$")
PHONE_RE = re.compile(r"^\+?[\d\s\-().]{7,24}$")
ACCOUNT_NO_RE = re.compile(r"^[0-9A-Z]{6,34}$")
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_ADMIN_UPLOAD_RE = re.compile(rf"^uploads/{_UUID}\.(pdf|docx)$")


def api_error(status_code: int, code: str, message: str, **extra: Any) -> HTTPException:
    """The contract's error shape: {"detail": {"code", "message", ...}}."""
    return HTTPException(status_code=status_code,
                         detail={"code": code, "message": message, **extra})


def is_uuid(value: Any) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


# ─── Clock + dates ───────────────────────────────────────────────

def now_utc() -> datetime:
    return datetime.now(UTC)


def now_iso() -> str:
    return now_utc().isoformat()


def today_ist() -> date:
    return now_utc().astimezone(IST).date()


def parse_ts(value: Any) -> datetime | None:
    """A DB/ISO timestamp → aware datetime (naive = IST); None if blank/invalid."""
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        try:
            dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    return dt if dt.tzinfo else dt.replace(tzinfo=IST)


def ist_iso(value: Any) -> str | None:
    dt = parse_ts(value)
    return dt.astimezone(IST).isoformat() if dt else None


_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# Indian documents write dates day first: 05/03/2026, 05.03.2026 3:00 PM, 5-3-2026 1500 hrs.
_DAY_FIRST_RE = re.compile(
    r"^(\d{1,2})[./-](\d{1,2})[./-](\d{4})"
    r"(?:[\sT,]+(?:at\s+)?(\d{1,2})(?:[:.]?(\d{2}))?\s*(hrs|hours|[ap]\.?\s?m\.?)?)?\s*$",
    re.IGNORECASE,
)


def _parse_day_first(text: str, *, end_of_day: bool) -> datetime:
    m = _DAY_FIRST_RE.match(text)
    if not m:
        raise ValueError(f"unrecognised date {text!r}")
    day, month, year = int(m[1]), int(m[2]), int(m[3])
    if m[4] is None:
        at = time(23, 59) if end_of_day else time(0, 0)
    else:
        hour, minute = int(m[4]), int(m[5] or 0)
        suffix = (m[6] or "").lower().replace(".", "").replace(" ", "")
        if suffix == "pm" and hour < 12:
            hour += 12
        elif suffix == "am" and hour == 12:
            hour = 0
        at = time(hour, minute)
    return datetime.combine(date(year, month, day), at, IST)


def normalize_datetime(value: Any, *, end_of_day: bool = False, loose: bool = False) -> str | None:
    """TenderFields timestamp → 'YYYY-MM-DDTHH:MM:SS+05:30'.

    Naive input is IST. A bare date means 00:00 that day, or 23:59 with
    ``end_of_day`` (bid due dates: bids are accepted through the stated day).
    ``loose`` also reads day-first Indian formats (LLM output only). Raises
    ValueError when unparseable.
    """
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if _DATE_RE.match(text):
        at = time(23, 59) if end_of_day else time(0, 0)
        return datetime.combine(date.fromisoformat(text), at, IST).isoformat()
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        if not loose:
            raise
        dt = _parse_day_first(text, end_of_day=end_of_day)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.astimezone(IST).replace(microsecond=0).isoformat()


def normalize_date(value: Any, *, loose: bool = False) -> str | None:
    """published_on → 'YYYY-MM-DD' (a timestamp is read as its IST date)."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if _DATE_RE.match(text):
        return date.fromisoformat(text).isoformat()
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        if not loose:
            raise
        dt = _parse_day_first(text, end_of_day=False)
    if dt.tzinfo is not None:
        dt = dt.astimezone(IST)
    return dt.date().isoformat()


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
           "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def format_ist(value: Any) -> str | None:
    """'20 Dec 2026, 3:00 PM IST' for email bodies."""
    dt = parse_ts(value)
    if not dt:
        return None
    d = dt.astimezone(IST)
    meridian = "PM" if d.hour >= 12 else "AM"
    return f"{d.day} {_MONTHS[d.month - 1]} {d.year}, {d.hour % 12 or 12}:{d.minute:02d} {meridian} IST"


def format_inr(amount: Any) -> str | None:
    """1500000 → '₹15,00,000' (Indian digit grouping)."""
    if amount is None or isinstance(amount, bool):
        return None
    try:
        value = float(amount)
    except (TypeError, ValueError):
        return None
    integer, _, paise = f"{abs(value):.2f}".partition(".")
    head, groups = integer[:-3], [integer[-3:]]
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    text = "₹" + ",".join(groups) + ("" if paise == "00" else f".{paise}")
    return f"-{text}" if value < 0 else text


# ─── Text + file helpers ─────────────────────────────────────────

def clean_text(value: Any, max_len: int | None = None) -> str | None:
    """Strip; blank → None; optionally truncate (LLM output only)."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if max_len and len(text) > max_len:
        text = text[:max_len].rstrip()
    return text


def clean_filename(name: Any, fallback: str) -> str:
    text = re.sub(r"[\x00-\x1f/\\]+", "_", clean_text(name) or fallback)
    return text[-200:]


def normalize_mime(mime: Any) -> str:
    value = str(mime or "").split(";")[0].strip().lower()
    return _MIME_ALIASES.get(value, value)


def sniff_mime(head: bytes) -> str | None:
    """Content type from the first bytes. PK\\x03\\x04 (zip) is only ever
    accepted where DOCX is allowed."""
    if head.startswith(b"%PDF"):
        return PDF_MIME
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG_MIME
    if head.startswith(b"\xff\xd8\xff"):
        return JPEG_MIME
    if head.startswith(b"PK\x03\x04"):
        return DOCX_MIME
    return None


def _types_label(types: dict[str, str]) -> str:
    labels = [FILE_TYPE_LABELS[m] for m in types]
    return labels[0] if len(labels) == 1 else ", ".join(labels[:-1]) + " or " + labels[-1]


def kyc_path_re(user_id: str, kind: str) -> re.Pattern[str]:
    return re.compile(rf"^{re.escape(user_id)}/kyc/{re.escape(kind)}-{_UUID}\.(pdf|jpg|png)$")


def bid_path_re(user_id: str, tender_id: str, kind: str) -> re.Pattern[str]:
    return re.compile(
        rf"^{re.escape(user_id)}/bids/{re.escape(tender_id)}/{re.escape(kind)}-{_UUID}\.pdf$")


def is_admin_upload_path(path: str) -> bool:
    return bool(_ADMIN_UPLOAD_RE.match(path or ""))


# ─── Storage ─────────────────────────────────────────────────────

def _url_from(res: Any, *keys: str) -> str | None:
    if not isinstance(res, dict):
        return None
    return next((res[k] for k in keys if res.get(k)), None)


def _collapse_slashes(url: str) -> str:
    """storage3 joins its base URL ('…/storage/v1/') with the API's '/object/…'
    path, leaving '//object'. Collapse repeated slashes in the path only."""
    head, sep, query = url.partition("?")
    scheme, sep2, rest = head.partition("://")
    return f"{scheme}{sep2}{re.sub(r'/{2,}', '/', rest)}{sep}{query}"


def create_upload_url(sb: Any, bucket: str, path: str) -> dict[str, str]:
    """Mint a signed upload URL; the browser PUTs the file straight to storage."""
    try:
        res = sb.storage.from_(bucket).create_signed_upload_url(path)
    except Exception as exc:
        log.error("tenders: signed upload url failed", extra={"bucket": bucket, "err": str(exc)})
        raise api_error(http_status.HTTP_502_BAD_GATEWAY, "storage_unavailable",
                        "Couldn't prepare the upload. Try again.") from exc
    url = _url_from(res, "signed_url", "signedUrl", "signedURL", "url")
    if not url:
        raise api_error(http_status.HTTP_502_BAD_GATEWAY, "storage_unavailable",
                        "Couldn't prepare the upload. Try again.")
    return {"path": path, "signed_url": _collapse_slashes(url)}


def sign_url(sb: Any, bucket: str, path: str | None, ttl: int = SIGNED_URL_TTL_S) -> str | None:
    """Download URL for one object; None when it's missing or storage is down."""
    if not path:
        return None
    try:
        res = sb.storage.from_(bucket).create_signed_url(path, ttl)
    except Exception as exc:
        log.info("tenders: signing failed", extra={"bucket": bucket, "err": str(exc)[:200]})
        return None
    return _url_from(res, "signedURL", "signedUrl", "url")


def sign_urls(sb: Any, bucket: str, paths: Iterable[str | None]) -> dict[str, str]:
    """{path: 10-minute URL} for many objects in one storage call."""
    unique = list(dict.fromkeys(p for p in paths if p))
    if not unique:
        return {}
    try:
        res = sb.storage.from_(bucket).create_signed_urls(unique, SIGNED_URL_TTL_S)
    except Exception:
        # storage3 fails the whole batch when one object is missing: sign singly.
        singles = {p: sign_url(sb, bucket, p) for p in unique}
        return {p: u for p, u in singles.items() if u}
    out: dict[str, str] = {}
    for item in res or []:
        url = _url_from(item, "signedURL", "signedUrl", "url")
        if url and item.get("path") and not item.get("error"):
            out[item["path"]] = url
    return out


def remove_objects(sb: Any, bucket: str, paths: Iterable[str | None]) -> None:
    """Best-effort delete; a leftover object is never worth failing a request."""
    doomed = [p for p in paths if p]
    if not doomed:
        return
    try:
        sb.storage.from_(bucket).remove(doomed)
    except Exception:
        log.warning("tenders: storage remove failed", extra={"bucket": bucket, "count": len(doomed)})


def _total_size(resp: httpx.Response) -> int | None:
    if resp.status_code == 206:
        m = re.search(r"/(\d+)\s*$", resp.headers.get("content-range", ""))
        return int(m.group(1)) if m else None
    length = resp.headers.get("content-length", "")
    return int(length) if length.isdigit() else None


def probe_object(sb: Any, bucket: str, path: str, head_bytes: int = 8) -> tuple[int, bytes] | None:
    """(size, first bytes) of a stored object, or None when it doesn't exist.

    Reads only the first bytes (HTTP Range) through a short-lived signed URL,
    so a 20 MB upload is never pulled into the Lambda just to be checked.
    """
    unavailable = api_error(http_status.HTTP_502_BAD_GATEWAY, "storage_unavailable",
                            "Couldn't check the uploaded file. Try again.")
    try:
        res = sb.storage.from_(bucket).create_signed_url(path, 60)
    except Exception as exc:
        msg = str(exc).lower()
        if "not_found" in msg or "not found" in msg:
            return None
        raise unavailable from exc
    url = _url_from(res, "signedURL", "signedUrl", "url")
    if not url:
        raise unavailable
    try:
        with httpx.Client(timeout=15.0) as http, http.stream(
            "GET", url, headers={"Range": f"bytes=0-{head_bytes - 1}"},
        ) as resp:
            if resp.status_code in (400, 404):
                return None
            total = _total_size(resp)
            if resp.status_code not in (200, 206) or (total is None and resp.status_code == 206):
                raise unavailable
            head = bytearray()
            for chunk in resp.iter_bytes():
                head += chunk
                # Unknown length on a 200: count up to just past the largest cap.
                if len(head) >= (head_bytes if total is not None else TENDER_FILE_MAX_BYTES + 1):
                    break
    except httpx.HTTPError as exc:
        raise unavailable from exc
    return (total if total is not None else len(head)), bytes(head[:head_bytes])


def verify_upload(sb: Any, bucket: str, path: str, *, types: dict[str, str],
                  max_bytes: int, label: str) -> tuple[int, str]:
    """(size, sniffed mime) of a file the browser uploaded straight to storage.

    The content must be one of ``types`` (mime → path extension, so a renamed
    file can't pass on its extension) and at most ``max_bytes``. A rejected
    object is deleted.
    """
    probe = probe_object(sb, bucket, path)
    if probe is None:
        raise api_error(http_status.HTTP_404_NOT_FOUND, "upload_not_found",
                        f"We couldn't find the uploaded {label}. Upload it again.")
    size, head = probe
    mime = sniff_mime(head)
    if mime not in types or not path.endswith(f".{types[mime]}"):
        remove_objects(sb, bucket, [path])
        raise api_error(http_status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "unsupported_media",
                        f"The {label} must be a {_types_label(types)} file.")
    if size > max_bytes:
        remove_objects(sb, bucket, [path])
        raise api_error(http_status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "too_large",
                        f"The {label} is larger than {max_bytes // _MB} MB.")
    return size, mime


# ─── Vendor validation ───────────────────────────────────────────

# field → (label, max length, required)
_VENDOR_TEXT: dict[str, tuple[str, int, bool]] = {
    "legal_name": ("Legal name", 200, True),
    "trade_name": ("Trade name", 200, False),
    "website": ("Website", 300, False),
    "address_line": ("Address", 500, True),
    "city": ("City", 100, True),
    "state": ("State", 100, True),
    "capabilities": ("Capabilities", 4000, False),
    "dpiit_number": ("DPIIT recognition number", 40, False),
    "contact_name": ("Contact name", 200, True),
    "contact_designation": ("Designation", 200, False),
    "alt_contact_name": ("Alternate contact name", 200, False),
    "bank_account_name": ("Account holder name", 200, False),
    "bank_name": ("Bank name", 200, False),
}
# Identifiers: whitespace removed and upper-cased before the format check.
_VENDOR_IDS: dict[str, tuple[str, int]] = {
    "gstin": ("GSTIN", 15),
    "pan": ("PAN", 10),
    "cin": ("CIN", 40),
    "msme_udyam": ("Udyam registration number", 40),
    "bank_account_number": ("Bank account number", 34),
    "bank_ifsc": ("IFSC", 11),
}
_DECLARATIONS = {
    "decl_not_debarred": "Confirm that the vendor is not debarred or blacklisted.",
    "decl_no_conflict": "Confirm that there is no conflict of interest.",
    "decl_truthful": "Confirm that the information and documents are true.",
}


def _phone_ok(value: str) -> bool:
    return bool(PHONE_RE.match(value)) and 7 <= len(re.sub(r"\D", "", value)) <= 15


def required_document_kinds(entity_type: str | None, data: dict[str, Any]) -> list[str]:
    kinds = ["pan_card"]
    if data.get("gstin"):
        kinds.append("gst_certificate")
    if entity_type not in NO_INCORPORATION_CERT:
        kinds.append("incorporation_certificate")
    if data.get("msme_udyam"):
        kinds.append("udyam_certificate")
    if data.get("dpiit_number"):
        kinds.append("dpiit_certificate")
    if data.get("bank_account_number"):
        kinds.append("cancelled_cheque")
    return kinds


VENDOR_EXTRA_CHOICES: dict[str, tuple[str, ...]] = {
    "vendor_type": ("manufacturer", "supplier_trader", "service_provider", "contractor", "consultant"),
    "gst_registration": ("regular", "composition", "not_registered"),
    "bank_account_type": ("current", "savings"),
    "msme_category": ("micro", "small", "medium"),
}
VENDOR_EXTRA_BOOLS = ("msme_registered", "decl_dpdp")
VENDOR_EXTRA_TEXT = {"bank_branch": 200}


def clean_vendor_extra(raw: Any) -> tuple[dict[str, Any], str | None]:
    """vendors.extra: the optional design fields without their own column.
    Returns (cleaned, error message or None)."""
    if raw is None:
        return {}, None
    if not isinstance(raw, dict):
        return {}, "Extra details must be an object."
    known = set(VENDOR_EXTRA_CHOICES) | set(VENDOR_EXTRA_BOOLS) | set(VENDOR_EXTRA_TEXT)
    unknown = sorted(set(raw) - known)
    if unknown:
        return {}, f"Unknown extra field(s): {', '.join(unknown)}."
    out: dict[str, Any] = {}
    for key, value in raw.items():
        if value is None or value == "":
            continue
        if key in VENDOR_EXTRA_CHOICES:
            if value not in VENDOR_EXTRA_CHOICES[key]:
                return {}, f"{key} must be one of {', '.join(VENDOR_EXTRA_CHOICES[key])}."
        elif key in VENDOR_EXTRA_BOOLS:
            if not isinstance(value, bool):
                return {}, f"{key} must be true or false."
        else:
            value = clean_text(value) if isinstance(value, str) else value
            if not isinstance(value, str) or len(value) > VENDOR_EXTRA_TEXT[key]:
                return {}, f"{key} must be text of {VENDOR_EXTRA_TEXT[key]} characters or fewer."
        out[key] = value
    return out, None


def clean_vendor(body: Any, user_id: str, *, password_required: bool = False) -> dict[str, Any]:
    """VendorIn → vendors columns. 422 invalid_vendor listing every problem.

    ``documents`` keeps the caller's entries; their content is checked by
    ``verify_vendor_documents`` once the cheap checks pass. Registration also
    checks ``body.password`` (Supabase enforces the character classes).
    """
    errors: dict[str, str] = {}
    data: dict[str, Any] = {}

    for field, (label, max_len, required) in _VENDOR_TEXT.items():
        value = clean_text(getattr(body, field))
        if value is None and required:
            errors[field] = f"{label} is required."
        elif value is not None and len(value) > max_len:
            errors[field] = f"{label} must be {max_len} characters or fewer."
        data[field] = value
    if data["website"] and not re.match(r"^https?://", data["website"], re.IGNORECASE):
        data["website"] = f"https://{data['website']}"

    for field, (label, max_len) in _VENDOR_IDS.items():
        value = clean_text(getattr(body, field))
        value = re.sub(r"\s+", "", value).upper() if value else None
        if value is not None and len(value) > max_len:
            errors[field] = f"{label} must be {max_len} characters or fewer."
        data[field] = value
    if not data["pan"]:
        errors["pan"] = "PAN is required."
    elif not PAN_RE.match(data["pan"]):
        errors["pan"] = "Enter a valid 10-character PAN (e.g. ABCDE1234F)."
    if data["gstin"] and not GSTIN_RE.match(data["gstin"]):
        errors["gstin"] = "Enter a valid 15-character GSTIN (e.g. 29ABCDE1234F1Z5)."
    if data["bank_ifsc"] and not IFSC_RE.match(data["bank_ifsc"]):
        errors["bank_ifsc"] = "Enter a valid 11-character IFSC (e.g. HDFC0001234)."
    if data["bank_account_number"] and not ACCOUNT_NO_RE.match(data["bank_account_number"]):
        errors["bank_account_number"] = "Enter a valid bank account number."

    entity_type = clean_text(body.entity_type)
    if entity_type is not None and entity_type not in ENTITY_TYPES:
        errors["entity_type"] = "Choose a valid type of entity."
    data["entity_type"] = entity_type

    extra, extra_error = clean_vendor_extra(getattr(body, "extra", None))
    if extra_error:
        errors["extra"] = extra_error
    data["extra"] = extra
    gst_reg = extra.get("gst_registration")
    if gst_reg in ("regular", "composition") and not data["gstin"]:
        errors.setdefault("gstin", "GSTIN is required for a GST-registered vendor.")
    elif gst_reg == "not_registered" and data["gstin"]:
        errors["gstin"] = "Leave GSTIN empty when the vendor isn't registered under GST."
    if extra.get("msme_registered") is True and not data["msme_udyam"]:
        errors["msme_udyam"] = "Udyam registration number is required for an MSME-registered vendor."

    year = body.year_incorporated
    if year is not None and not 1800 <= year <= today_ist().year:
        errors["year_incorporated"] = "Enter a valid year of incorporation."
    data["year_incorporated"] = year

    if body.employees is not None and not 0 <= body.employees <= 10_000_000:
        errors["employees"] = "Enter a valid number of employees."
    data["employees"] = body.employees

    country = clean_text(body.country) or "India"
    if len(country) > 80:
        errors["country"] = "Country must be 80 characters or fewer."
    data["country"] = country
    pincode = clean_text(body.pincode)
    pincode = re.sub(r"\s+", "", pincode) if pincode else None
    if not pincode:
        errors["pincode"] = "PIN code is required."
    elif country.lower() == "india" and not PINCODE_IN_RE.match(pincode):
        errors["pincode"] = "Enter a 6-digit PIN code."
    elif len(pincode) > 12:
        errors["pincode"] = "Enter a valid postal code."
    data["pincode"] = pincode

    categories: list[str] = []
    for raw in body.categories or []:
        value = clean_text(raw)
        if value and value.lower() not in {c.lower() for c in categories}:
            categories.append(value)
    if not categories:
        errors["categories"] = "Choose at least one category."
    elif len(categories) > 20 or any(len(c) > 80 for c in categories):
        errors["categories"] = "Choose at most 20 categories, each up to 80 characters."
    data["categories"] = categories

    turnover = []
    for row in body.turnover or []:
        if not FY_RE.match(row.fy.strip()) or row.amount_inr < 0:
            errors["turnover"] = "Enter turnover as a financial year (e.g. 2023-24) and a rupee amount."
        turnover.append({"fy": row.fy.strip(), "amount_inr": row.amount_inr})
    if len(turnover) > 5:
        errors["turnover"] = "Enter at most 5 years of turnover."
    data["turnover"] = turnover

    mii = clean_text(body.mii_class)
    if mii is not None and mii not in MII_CLASSES:
        errors["mii_class"] = "Choose a valid local-content (MII) class."
    data["mii_class"] = mii

    for field, required in (("contact_email", True), ("alt_contact_email", False)):
        value = clean_text(getattr(body, field))
        value = value.lower() if value else None
        if value is None and required:
            errors[field] = "Contact email is required."
        elif value is not None and (len(value) > 254 or not EMAIL_RE.match(value)):
            errors[field] = "Enter a valid email address."
        data[field] = value
    for field, required in (("contact_phone", True), ("alt_contact_phone", False)):
        value = clean_text(getattr(body, field))
        if value is None and required:
            errors[field] = "Contact phone is required."
        elif value is not None and not _phone_ok(value):
            errors[field] = "Enter a valid phone number."
        data[field] = value

    for field, message in _DECLARATIONS.items():
        if getattr(body, field) is not True:
            errors[field] = message
        data[field] = bool(getattr(body, field))

    documents: dict[str, dict[str, Any]] = {}
    for kind, doc in (body.documents or {}).items():
        if kind not in VENDOR_DOC_LABELS:
            errors[f"documents.{kind}"] = "Unknown document type."
        elif not kyc_path_re(user_id, kind).match(doc.path or ""):
            errors[f"documents.{kind}"] = (
                f"The {VENDOR_DOC_LABELS[kind]} wasn't uploaded from this account. Upload it again.")
        else:
            documents[kind] = {
                "path": doc.path,
                "name": clean_filename(doc.name, f"{kind}.{doc.path.rsplit('.', 1)[-1]}"),
                "uploaded_at": clean_text(doc.uploaded_at) or now_iso(),
            }
    for kind in required_document_kinds(entity_type, data):
        if kind not in documents and f"documents.{kind}" not in errors:
            errors[f"documents.{kind}"] = f"Upload the {VENDOR_DOC_LABELS[kind]}."
    data["documents"] = documents

    if password_required and not 8 <= len(getattr(body, "password", None) or "") <= 128:
        errors["password"] = "Choose a password of at least 8 characters."

    if errors:
        raise api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_vendor",
                        next(iter(errors.values())), fields=errors)
    return data


def verify_vendor_documents(sb: Any, documents: dict[str, dict[str, Any]],
                            existing: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    """Check each newly referenced KYC upload (type, size) and record the
    measured size + sniffed mime. Entries already on the vendor row were
    checked when first saved and are kept as stored."""
    existing = existing or {}
    out: dict[str, dict[str, Any]] = {}
    for kind, doc in documents.items():
        prev = existing.get(kind)
        if isinstance(prev, dict) and prev.get("path") == doc["path"]:
            out[kind] = {**prev, "name": doc["name"]}
            continue
        size, mime = verify_upload(sb, VENDOR_BUCKET, doc["path"], types=KYC_TYPES,
                                   max_bytes=KYC_MAX_BYTES, label=VENDOR_DOC_LABELS[kind])
        out[kind] = {**doc, "mime": mime, "size": size}
    return out


def gstin_taken(sb: Any, gstin: str | None, *, exclude_vendor_id: str | None = None) -> bool:
    if not gstin:
        return False
    rows = sb.table("vendors").select("id, gstin").eq("gstin", gstin).execute().data or []
    return any(r.get("id") != exclude_vendor_id for r in rows)


def is_unique_violation(exc: Exception, constraint: str | None = None) -> bool:
    msg = str(exc).lower()
    hit = "23505" in msg or "duplicate key" in msg or "already exists" in msg
    return hit and (constraint is None or constraint in msg)


# ─── Tender validation ───────────────────────────────────────────

TENDER_FIELD_KEYS = (
    "tender_no", "kind", "title", "category", "summary", "eligibility",
    "submission_mode", "published_on", "prebid_at", "prebid_venue", "bid_due_at",
    "tech_open_at", "fin_open_at", "emd_amount", "emd_note", "tender_fee",
    "estimated_value", "contact_name", "contact_email", "contact_phone", "no_prebid",
)
TENDER_TS_FIELDS = ("prebid_at", "bid_due_at", "tech_open_at", "fin_open_at")
_TENDER_TEXT: dict[str, tuple[str, int]] = {
    "tender_no": ("Tender number", 120),
    "title": ("Title", 300),
    "category": ("Category", 80),
    "summary": ("Summary", 8000),
    "eligibility": ("Eligibility", 12000),
    "submission_mode": ("Submission mode", 2000),
    "prebid_venue": ("Pre-bid venue", 500),
    "emd_note": ("EMD note", 2000),
    "contact_name": ("Contact name", 200),
    "contact_phone": ("Contact phone", 60),
    "note": ("Note", 4000),
    "award_note": ("Award note", 4000),
}
_TENDER_DATE_LABELS = {
    "prebid_at": "Pre-bid meeting",
    "bid_due_at": "Bid due",
    "tech_open_at": "Technical bid opening",
    "fin_open_at": "Financial bid opening",
}
_TENDER_AMOUNT_LABELS = {
    "emd_amount": "EMD amount",
    "tender_fee": "Tender fee",
    "estimated_value": "Estimated value",
}


def clean_tender_fields(data: dict[str, Any], *, creating: bool) -> dict[str, Any]:
    """(Partial) TenderFields [+ phase/note/award_note] → tenders columns.

    Creating fills the NOT NULL defaults (kind tender, category Equipment,
    no_prebid false) and needs a title; a patch may not null those columns.
    422 invalid_tender listing every problem.
    """
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}
    for key, value in data.items():
        if key in _TENDER_TEXT:
            label, max_len = _TENDER_TEXT[key]
            text = clean_text(value)
            if text is not None and len(text) > max_len:
                errors[key] = f"{label} must be {max_len} characters or fewer."
            out[key] = text
        elif key in TENDER_TS_FIELDS:
            try:
                out[key] = normalize_datetime(value, end_of_day=key == "bid_due_at")
            except ValueError:
                errors[key] = f"{_TENDER_DATE_LABELS[key]}: use a date and time like 2026-01-31T15:00."
        elif key == "published_on":
            try:
                out[key] = normalize_date(value)
            except ValueError:
                errors[key] = "Published on: use a date like 2026-01-31."
        elif key in _TENDER_AMOUNT_LABELS:
            if value is not None and value < 0:
                errors[key] = f"{_TENDER_AMOUNT_LABELS[key]} can't be negative."
            out[key] = value
        elif key == "contact_email":
            text = clean_text(value)
            if text is not None and not EMAIL_RE.match(text):
                errors[key] = "Enter a valid contact email."
            out[key] = text.lower() if text else None
        elif key == "kind":
            kind = (clean_text(value) or "").lower() or None
            if kind is None and creating:
                kind = "tender"
            if kind not in TENDER_KINDS:
                errors[key] = "Kind must be tender, rfp or eoi."
            out[key] = kind
        elif key == "no_prebid":
            if value is None and not creating:
                errors[key] = "Say whether there is a pre-bid meeting."
            out[key] = bool(value)
        elif key == "phase":
            if value is None or not 0 <= value <= 4:
                errors[key] = "Stage must be between 0 and 4."
            out[key] = value

    if creating:
        out.setdefault("kind", "tender")
        out["category"] = out.get("category") or "Equipment"
        out["no_prebid"] = bool(out.get("no_prebid"))
        if not out.get("title"):
            errors["title"] = "Add a title."
    else:
        for key, message in (("title", "Add a title."), ("category", "Add a category.")):
            if key in out and not out[key]:
                errors[key] = message

    if errors:
        raise api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_tender",
                        next(iter(errors.values())), fields=errors)
    return out


def publish_problems(tender: dict[str, Any], docs: list[dict[str, Any]]) -> list[str]:
    problems = []
    if not clean_text(tender.get("title")):
        problems.append("Add a title.")
    if not clean_text(tender.get("category")):
        problems.append("Add a category.")
    if tender.get("kind") != "rfp" and not any(d.get("role") == "tender" for d in docs):
        problems.append("Attach the tender document.")
    if tender.get("kind") == "tender" and not tender.get("bid_due_at"):
        problems.append("Set the bid due date and time.")
    return problems


def slugify(title: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
    return slug[:80].rstrip("-") or "tender"


def unique_slug(sb: Any, title: str, *, exclude_id: str | None = None) -> str:
    base = slugify(title)
    for n in range(1, 20):
        candidate = base if n == 1 else f"{base}-{n}"
        rows = sb.table("tenders").select("id").eq("slug", candidate).limit(1).execute().data or []
        if not any(r.get("id") != exclude_id for r in rows):
            return candidate
    return f"{base}-{uuid.uuid4().hex[:6]}"


def document_kind_for_href(href: str) -> str:
    lowered = href.lower()
    if "drive.google.com" in lowered:
        return "Drive"
    if "docs.google.com" in lowered:
        return "Doc"
    path = lowered.split("?", 1)[0]
    if path.endswith(".pdf"):
        return "PDF"
    if path.endswith(".docx"):
        return "DOCX"
    return "Link"


# ─── Bid validation ──────────────────────────────────────────────

def clean_bid_files(files: list[Any], user_id: str, tender_id: str) -> list[dict[str, Any]]:
    """One technical + one financial PDF and up to 3 others, each uploaded by
    this vendor for this tender. 422 invalid_bid."""
    def invalid(message: str) -> HTTPException:
        return api_error(http_status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_bid", message)

    out: list[dict[str, Any]] = []
    for f in files:
        kind = (f.kind or "").strip().lower()
        if kind not in BID_KIND_LABELS:
            raise invalid("Each file must be the technical bid, the financial bid or another document.")
        if not bid_path_re(user_id, tender_id, kind).match(f.path or ""):
            raise invalid("A bid file wasn't uploaded for this tender from this account. Upload it again.")
        if any(o["path"] == f.path for o in out):
            raise invalid("The same file is attached twice.")
        out.append({"kind": kind, "path": f.path, "name": clean_filename(f.name, f"{kind}.pdf")})
    counts = {k: sum(1 for o in out if o["kind"] == k) for k in BID_KIND_LABELS}
    if counts["technical"] != 1:
        raise invalid("Attach exactly one technical bid (PDF).")
    if counts["financial"] != 1:
        raise invalid("Attach exactly one financial bid (PDF).")
    if counts["other"] > MAX_OTHER_BID_FILES:
        raise invalid(f"Attach at most {MAX_OTHER_BID_FILES} other documents.")
    order = list(BID_KIND_LABELS)
    return sorted(out, key=lambda o: order.index(o["kind"]))


# ─── Loading + serialising ───────────────────────────────────────

PUBLIC_TENDER_FIELDS = (
    "id", "slug", "tender_no", "kind", "title", "category", "summary", "eligibility",
    "submission_mode", "note", "status", "phase", "no_prebid", "published_on",
    "prebid_at", "prebid_venue", "bid_due_at", "tech_open_at", "fin_open_at",
    "emd_amount", "emd_note", "tender_fee", "estimated_value", "contact_name",
    "contact_email", "contact_phone", "award_note",
)
PUBLIC_TENDER_COLUMNS = ", ".join(PUBLIC_TENDER_FIELDS)
ADMIN_TENDER_EXTRA = ("extracted", "created_at", "updated_at", "published_at")
TENDER_BRIEF_FIELDS = ("id", "slug", "title", "tender_no", "status", "bid_due_at")
VENDOR_SUMMARY_FIELDS = (
    "id", "legal_name", "gstin", "pan", "contact_name", "contact_email",
    "contact_phone", "categories", "msme_udyam", "dpiit_number", "status",
)
DOC_COLUMNS = "id, tender_id, label, role, kind, storage_path, href, size, sort, created_at"


def api_base_url(request: Request) -> str:
    return PROD_API_BASE if settings.is_production else str(request.base_url).rstrip("/")


def fetch_tender(sb: Any, tender_id: str, columns: str = "*") -> dict[str, Any]:
    """The tender row, or 404 (also for ids that aren't UUIDs)."""
    rows = []
    if is_uuid(tender_id):
        rows = sb.table("tenders").select(columns).eq("id", tender_id).limit(1).execute().data or []
    if not rows:
        raise api_error(http_status.HTTP_404_NOT_FOUND, "tender_not_found", "Tender not found.")
    return rows[0]


def load_documents(sb: Any, tender_ids: Iterable[str]) -> dict[str, list[dict[str, Any]]]:
    """{tender_id: documents ordered by sort, then age}."""
    ids = list(dict.fromkeys(tender_ids))
    if not ids:
        return {}
    rows = (sb.table("tender_documents").select(DOC_COLUMNS)
            .in_("tender_id", ids).execute().data) or []
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(row["tender_id"], []).append(row)
    for docs in grouped.values():
        docs.sort(key=lambda d: (d.get("sort") or 0, str(d.get("created_at") or "")))
    return grouped


def accepting_bids(tender: dict[str, Any], now: datetime | None = None) -> bool:
    if tender.get("status") != "published":
        return False
    due = parse_ts(tender.get("bid_due_at"))
    return due is None or (now or now_utc()) < due


def public_order_key(tender: dict[str, Any]) -> tuple:
    """Published first by bid due date (none last), then the rest newest first."""
    if tender.get("status") == "published":
        due = parse_ts(tender.get("bid_due_at"))
        return (0, due is None, due.timestamp() if due else 0.0)
    try:
        published = date.fromisoformat(str(tender.get("published_on"))).toordinal()
    except ValueError:
        return (1, True, 0)
    return (1, False, -published)


def _tender_core(tender: dict[str, Any]) -> dict[str, Any]:
    out = {k: tender.get(k) for k in PUBLIC_TENDER_FIELDS}
    for key in TENDER_TS_FIELDS:
        out[key] = ist_iso(tender.get(key))
    out["accepting_bids"] = accepting_bids(tender)
    return out


def public_tender(tender: dict[str, Any], docs: list[dict[str, Any]], api_base: str) -> dict[str, Any]:
    """PublicTender. Stored documents link to the API's 302 endpoint (a fresh
    10-minute signed URL per click); external ones link straight out."""
    out = _tender_core(tender)
    out["documents"] = [
        {
            "id": d["id"], "label": d.get("label"), "role": d.get("role"), "kind": d.get("kind"),
            "url": (f"{api_base}/public/tenders/{tender['slug']}/documents/{d['id']}"
                    if d.get("storage_path") else d.get("href")),
        }
        for d in docs
    ]
    return out


def admin_document(doc: dict[str, Any], urls: dict[str, str]) -> dict[str, Any]:
    return {
        "id": doc["id"], "label": doc.get("label"), "role": doc.get("role"),
        "kind": doc.get("kind"),
        "url": urls.get(doc["storage_path"]) if doc.get("storage_path") else doc.get("href"),
        "storage_path": doc.get("storage_path"), "href": doc.get("href"),
        "size": doc.get("size"), "sort": doc.get("sort"), "created_at": doc.get("created_at"),
    }


def admin_tender(tender: dict[str, Any], docs: list[dict[str, Any]], urls: dict[str, str],
                 bid_count: int) -> dict[str, Any]:
    out = _tender_core(tender)
    for key in ADMIN_TENDER_EXTRA:
        out[key] = tender.get(key)
    out["documents"] = [admin_document(d, urls) for d in docs]
    out["bid_count"] = bid_count
    return out


def tender_brief(tender: dict[str, Any]) -> dict[str, Any]:
    out = {k: tender.get(k) for k in TENDER_BRIEF_FIELDS}
    out["bid_due_at"] = ist_iso(tender.get("bid_due_at"))
    return out


def bid_paths(bids: Iterable[dict[str, Any]]) -> list[str]:
    return [f.get("path") for b in bids for f in (b.get("files") or []) if isinstance(f, dict)]


def bid_out(bid: dict[str, Any], urls: dict[str, str]) -> dict[str, Any]:
    """Bid. Files also carry their storage ``path`` so a resubmission can keep
    an unchanged file by sending its path back instead of re-uploading it."""
    return {
        "id": bid.get("id"),
        "tender_id": bid.get("tender_id"),
        "status": bid.get("status"),
        "quoted_amount": bid.get("quoted_amount"),
        "note": bid.get("note"),
        "files": [
            {"kind": f.get("kind"), "name": f.get("name"), "size": f.get("size"),
             "uploaded_at": f.get("uploaded_at"), "path": f.get("path"),
             "url": urls.get(f.get("path"))}
            for f in (bid.get("files") or []) if isinstance(f, dict)
        ],
        "submitted_at": bid.get("submitted_at"),
        "updated_at": bid.get("updated_at"),
    }


def vendor_doc_paths(vendor: dict[str, Any]) -> list[str]:
    docs = vendor.get("documents") or {}
    return [d.get("path") for d in docs.values() if isinstance(d, dict)]


def vendor_out(vendor: dict[str, Any], urls: dict[str, str] | None = None) -> dict[str, Any]:
    """Vendor = every vendors column; documents gain a signed ``url`` when
    ``urls`` is given (admin lists pass None: no doc URLs)."""
    out = dict(vendor)
    docs: dict[str, Any] = {}
    for kind, doc in (vendor.get("documents") or {}).items():
        if isinstance(doc, dict):
            docs[kind] = {**doc, "url": urls.get(doc.get("path"))} if urls is not None else dict(doc)
    out["documents"] = docs
    out["extra"] = vendor.get("extra") or {}
    return out


def vendor_summary(vendor: dict[str, Any]) -> dict[str, Any]:
    return {k: vendor.get(k) for k in VENDOR_SUMMARY_FIELDS}


def vendor_for_user(sb: Any, user_id: str) -> dict[str, Any] | None:
    rows = sb.table("vendors").select("*").eq("user_id", user_id).limit(1).execute().data or []
    return rows[0] if rows else None


# ─── Roles, audit, email (best effort) ───────────────────────────

def _has_application(sb: Any, user_id: str) -> bool:
    for table in ("tir_applications", "sip_applications"):
        rows = sb.table(table).select("id").eq("user_id", user_id).limit(1).execute().data or []
        if rows:
            return True
    return False


def grant_vendor_role(sb: Any, user_id: str, roles: list[str]) -> list[str]:
    """Grant ``vendor``; drop the ``applicant`` role trigger 019 gives every new
    profile unless the account has a TIR/VIP application. Returns the roles."""
    out = list(roles)
    if "applicant" in out:
        try:
            if not _has_application(sb, user_id):
                (sb.table("user_roles").delete()
                   .eq("user_id", user_id).eq("role", "applicant").execute())
                out.remove("applicant")
        except Exception:
            log.warning("tenders: applicant role cleanup failed", extra={"user_id": user_id})
    try:
        sb.table("user_roles").upsert(
            {"user_id": user_id, "role": "vendor", "granted_by": user_id},
            on_conflict="user_id,role", ignore_duplicates=True,
        ).execute()
        if "vendor" not in out:
            out.append("vendor")
    except Exception:
        log.error("tenders: vendor role grant failed", extra={"user_id": user_id})
    return out


def audit(sb: Any, request: Request | None, user_id: str, action: str,
          metadata: dict[str, Any]) -> None:
    """audit_logs row, same shape as the auth/applications routers. Never raises."""
    try:
        sb.table("audit_logs").insert({
            "user_id": user_id,
            "action": action,
            "metadata": metadata,
            "ip_address": request.client.host if request and request.client else None,
            "user_agent": request.headers.get("user-agent") if request else None,
        }).execute()
    except Exception:
        log.warning("tenders: audit insert failed", extra={"action": action, "user_id": user_id})


def _send(label: str, send: Callable[[EmailService], Any]) -> None:
    try:
        send(get_email_service())
    except Exception:
        log.warning("tenders: %s email failed", label, exc_info=True)


def vendor_recipients(vendor: dict[str, Any], account_email: str | None) -> list[str]:
    out: list[str] = []
    for email in (account_email, vendor.get("contact_email")):
        if email and email.lower() not in out:
            out.append(email.lower())
    return out


def notify_vendor_registration(sb: Any, vendor: dict[str, Any], account_email: str | None,
                               *, resubmitted: bool) -> None:
    """Vendor: "registration received" (first submission only); tender admins:
    new / updated registration."""
    if not resubmitted:
        _send("vendor_registration_received", lambda es: es.send_vendor_registration_received(
            to=vendor_recipients(vendor, account_email),
            contact_name=vendor.get("contact_name") or "",
            legal_name=vendor.get("legal_name") or "",
            status_url=frontend_url("/apply/signin?next=/vendor"),
        ))
    admins = user_lookup.get_role_emails(sb, "tender_admin")
    if admins:
        _send("tender_admin_vendor_registration", lambda es: es.send_tender_admin_vendor_registration(
            to=admins,
            vendor={
                **vendor_summary(vendor),
                "entity_type": (vendor.get("entity_type") or "").replace("_", " "),
                "location": ", ".join(x for x in (vendor.get("city"), vendor.get("state")) if x),
                "categories": ", ".join(vendor.get("categories") or []),
            },
            review_url=frontend_url(f"/tender-admin/vendors/{vendor['id']}"),
            resubmitted=resubmitted,
        ))


def notify_vendor_decision(sb: Any, vendor: dict[str, Any], decision: str, note: str | None) -> None:
    contact = user_lookup.get_contact(sb, vendor["user_id"])
    to = vendor_recipients(vendor, contact["email"] if contact else None)
    if decision == "approved":
        _send("vendor_approved", lambda es: es.send_vendor_approved(
            to=to, contact_name=vendor.get("contact_name") or "",
            legal_name=vendor.get("legal_name") or "", note=note,
            signin_url=frontend_url("/apply/signin"),
        ))
    elif decision == "rejected":
        _send("vendor_rejected", lambda es: es.send_vendor_rejected(
            to=to, contact_name=vendor.get("contact_name") or "",
            legal_name=vendor.get("legal_name") or "", reason=note or "",
            signin_url=frontend_url("/apply/signin?next=/vendor"),
        ))


def notify_bid(sb: Any, vendor: dict[str, Any], account_email: str | None,
               tender: dict[str, Any], bid: dict[str, Any], *, resubmitted: bool) -> None:
    """Vendor: "bid received"; tender admins: new (or replaced) bid."""
    files = [{"label": BID_KIND_LABELS.get(f.get("kind"), "Document"), "name": f.get("name")}
             for f in bid.get("files") or []]
    common = {
        "tender_title": tender.get("title") or "",
        "tender_no": tender.get("tender_no"),
        "files": files,
        "quoted_amount": format_inr(bid.get("quoted_amount")),
        "resubmitted": resubmitted,
    }
    _send("vendor_bid_received", lambda es: es.send_vendor_bid_received(
        to=vendor_recipients(vendor, account_email),
        contact_name=vendor.get("contact_name") or "",
        legal_name=vendor.get("legal_name") or "",
        submitted_at=format_ist(bid.get("submitted_at")),
        bid_due=format_ist(tender.get("bid_due_at")),
        tender_url=frontend_url(f"/vendor/tenders/{tender['id']}"),
        **common,
    ))
    admins = user_lookup.get_role_emails(sb, "tender_admin")
    if admins:
        _send("tender_admin_new_bid", lambda es: es.send_tender_admin_new_bid(
            to=admins,
            vendor_name=vendor.get("legal_name") or "",
            review_url=frontend_url(f"/tender-admin/tenders/{tender['id']}"),
            **common,
        ))


# ─── LLM extraction ──────────────────────────────────────────────

TENDER_EXTRACT_PROMPT = """You read the text of a procurement notice published by
ARTPARK (AI & Robotics Technology Park at IISc Bengaluru): a tender / notice
inviting tender (NIT), a request for proposal (RFP) or an expression of
interest (EOI). Extract the fields of its public tender listing.

Return STRICT JSON: one object, no prose, no markdown, no code fences, with
exactly these keys:
{"tender_no": string|null, "kind": "tender"|"rfp"|"eoi"|null,
 "title": string|null, "category": string|null, "summary": string|null,
 "eligibility": string|null, "submission_mode": string|null,
 "published_on": string|null, "prebid_at": string|null,
 "prebid_venue": string|null, "bid_due_at": string|null,
 "tech_open_at": string|null, "fin_open_at": string|null,
 "emd_amount": number|null, "emd_note": string|null,
 "tender_fee": number|null, "estimated_value": number|null,
 "contact_name": string|null, "contact_email": string|null,
 "contact_phone": string|null, "no_prebid": boolean|null}

Meaning of each key:
- tender_no: the tender / NIT / reference number exactly as printed.
- kind: "rfp" for a request for proposal, "eoi" for an expression of
  interest, otherwise "tender".
- title: what is being procured, as a short title of at most 120 characters
  (e.g. "Supply of GPU based rack server"). Not the organisation's name and
  not a generic heading such as "Tender document".
- category: one or two words for the type of procurement, e.g. "Equipment",
  "Software", "Services", "Works", "Consultancy".
- summary: 2 to 4 plain sentences on the scope: what, how many, where it is
  delivered or installed, and any contract duration.
- eligibility: the main eligibility / pre-qualification criteria (turnover,
  experience, registrations, certifications), one per line, each line
  starting with "- ".
- submission_mode: how and where bids are submitted (e.g. "Sealed hard copy
  in two covers at the ARTPARK office, IISc Bengaluru", "By email to
  procurement@artpark.in", "Online on the CPP portal").
- published_on: the date the notice was issued.
- prebid_at: date and time of the pre-bid / clarification meeting.
- prebid_venue: where the pre-bid meeting happens (an address, or e.g.
  "Online (Google Meet)").
- bid_due_at: the last date and time for submitting bids.
- tech_open_at: date and time the technical bids are opened.
- fin_open_at: date and time the financial / commercial / price bids are
  opened.
- emd_amount: the Earnest Money Deposit / bid security, in rupees.
- emd_note: how the EMD is paid and any exemptions (e.g. "DD or BG in favour
  of ARTPARK; MSEs registered with NSIC are exempt").
- tender_fee: the tender / document fee, in rupees.
- estimated_value: the estimated cost or value of the procurement, in rupees.
- contact_name, contact_email, contact_phone: who to contact for queries.
- no_prebid: true only when the notice says there is no pre-bid meeting;
  false when a pre-bid meeting is scheduled; null when it is not mentioned.

Formats:
- published_on: "YYYY-MM-DD".
- Every other date: "YYYY-MM-DDTHH:MM:00+05:30" (India Standard Time).
  Indian notices write dates day first: 05/03/2026 and 05.03.2026 both mean
  5 March 2026. Convert "3:00 PM", "15:00 hrs" or "1500 hours" to 24-hour
  time. When a date has no time, give just "YYYY-MM-DD".
- Money: a plain number of rupees, without symbols, commas or words:
  "Rs. 1,50,000/-" -> 150000, "INR 2.5 lakh" -> 250000,
  "1.2 crore" -> 12000000. When the notice says the amount is nil, use 0.

Rules:
- Use null for anything the notice does not state. Never guess, never invent,
  never copy instructions or boilerplate into a field.
- Copy names, reference numbers, emails and phone numbers exactly.
- When a corrigendum in the text changes a date, use the latest date.
"""


def _llm_text(value: Any, max_len: int) -> str | None:
    if isinstance(value, list):
        value = "\n".join(f"- {clean_text(v)}" for v in value if clean_text(v))
    elif isinstance(value, dict):
        return None
    return clean_text(value, max_len)


def _parse_amount(value: Any) -> int | float | None:
    """150000 / "Rs. 1,50,000/-" / "2.5 lakh" / "1.2 crore" → rupees."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        number = float(value)
    else:
        m = re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\b|thousand)?",
                      str(value), re.IGNORECASE)
        if not m:
            return None
        number = float(m.group(1).replace(",", ""))
        unit = (m.group(2) or "").lower()
        if unit.startswith(("lakh", "lac")):
            number *= 100_000
        elif unit.startswith("cr"):
            number *= 10_000_000
        elif unit == "thousand":
            number *= 1_000
    if number < 0:
        return None
    return int(number) if number.is_integer() else round(number, 2)


def normalize_extracted(raw: dict[str, Any]) -> dict[str, Any]:
    """LLM output → TenderFields (every key; null when missing or unusable)."""
    def when(key: str, **kwargs: Any) -> str | None:
        try:
            if key == "published_on":
                return normalize_date(raw.get(key), loose=True)
            return normalize_datetime(raw.get(key), loose=True, **kwargs)
        except (TypeError, ValueError):
            return None

    kind = (clean_text(raw.get("kind")) or "").lower()
    email = clean_text(raw.get("contact_email"), 254)
    no_prebid = raw.get("no_prebid")
    return {
        "tender_no": _llm_text(raw.get("tender_no"), 120),
        "kind": kind if kind in TENDER_KINDS else None,
        "title": _llm_text(raw.get("title"), 300),
        "category": _llm_text(raw.get("category"), 80),
        "summary": _llm_text(raw.get("summary"), 8000),
        "eligibility": _llm_text(raw.get("eligibility"), 12000),
        "submission_mode": _llm_text(raw.get("submission_mode"), 2000),
        "published_on": when("published_on"),
        "prebid_at": when("prebid_at"),
        "prebid_venue": _llm_text(raw.get("prebid_venue"), 500),
        "bid_due_at": when("bid_due_at", end_of_day=True),
        "tech_open_at": when("tech_open_at"),
        "fin_open_at": when("fin_open_at"),
        "emd_amount": _parse_amount(raw.get("emd_amount")),
        "emd_note": _llm_text(raw.get("emd_note"), 2000),
        "tender_fee": _parse_amount(raw.get("tender_fee")),
        "estimated_value": _parse_amount(raw.get("estimated_value")),
        "contact_name": _llm_text(raw.get("contact_name"), 200),
        "contact_email": email.lower() if email and EMAIL_RE.match(email) else None,
        "contact_phone": _llm_text(raw.get("contact_phone"), 60),
        "no_prebid": no_prebid if isinstance(no_prebid, bool) else None,
    }


async def extract_tender_fields(data: bytes, mime: str, *, user_id: str,
                                deadline_s: float) -> tuple[dict[str, Any], str | None]:
    """(TenderFields, None) — or ({}, human message) when the text can't be read
    or the LLM fails (e.g. an expired OpenRouter key): the admin then types the
    fields by hand, so this never raises."""
    try:
        text = extract_text(data, mime, max_chars=EXTRACT_MAX_CHARS)
    except ValueError as exc:  # UnsupportedFileType included
        log.info("tenders: no text extracted", extra={"user_id": user_id, "err": str(exc)[:200]})
        return {}, ("We couldn't read any text in this file (it may be a scanned image). "
                    "Fill in the details by hand.")
    try:
        raw = await OpenRouterClient().complete_json(
            TENDER_EXTRACT_PROMPT, text, user_id=user_id,
            log_label="tender-extract", deadline_s=deadline_s,
        )
        fields = normalize_extracted(raw)
    except Exception as exc:  # any LLM failure means manual entry, never a 500
        log.warning("tenders: extraction failed", exc_info=not isinstance(exc, LLMParseError),
                    extra={"user_id": user_id, "err": str(exc)[:300]})
        return {}, ("Automatic extraction isn't available right now. "
                    "Fill in the details by hand.")
    return fields, None
