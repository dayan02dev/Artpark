"""RDI Scheme step of the AI screening run (VIP applications with rdi_apply = Yes).

1. ``load_document``: download ``rdi_project_file`` from the evidence bucket and
   extract its text with ``file_parser``. Never raises: an unreadable document
   (missing, oversize, legacy .doc, scanned, password-protected) comes back as
   an error message for the review team.
2. ``RdiExtractionAgent``: one structured LLM call (BaseAgent/OpenRouter) that
   lifts the amount asked, status findings, use of funds and a project
   description from the document text.
3. ``compute_flags``: deterministic checks in Python over the form answers and
   the extraction (no model involved).

``ai_screening.rdi_extraction`` / ``rdi_flags`` hold the result (migration 050).
"""
from __future__ import annotations

import io
import json
import logging
import mimetypes
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.services import file_parser

from .base_agent import BaseAgent
from .serialize import committed_total, inr, to_int

log = logging.getLogger(__name__)

_PROMPTS = Path(__file__).parent / "prompts"

BUCKET = "sip-evidence-files"
MAX_FILE_BYTES = 10 * 1024 * 1024
DOC_CHARS = 15000
SOURCE = "AI extraction"

ERR_MISSING = "No RDI project document is attached to this application."
ERR_DOWNLOAD = "The RDI project document could not be downloaded from storage."
ERR_OVERSIZE = "The RDI project document is larger than 10 MB and was not read."
ERR_LEGACY_DOC = "The RDI project document is a legacy .doc file, which cannot be read; ask for a PDF or .docx."
ERR_UNSUPPORTED = "The RDI project document is not a PDF or .docx file and could not be read."
ERR_PASSWORD = "The RDI project document is password-protected and could not be read."
ERR_SCANNED = "No text could be read from the RDI project document (it may be a scanned image)."
ERR_UNREADABLE = "The RDI project document could not be read."
ERR_EXTRACTION = "AI extraction of the RDI project document failed."

_PDF_MAGIC = b"%PDF"


@dataclass(frozen=True)
class RdiDocument:
    text: str | None
    error: str | None


def _mime_of(file_obj: dict) -> str:
    name = str(file_obj.get("name") or file_obj.get("path") or "")
    if name.lower().endswith(".doc"):
        return file_parser.DOC_MIME
    return (file_obj.get("mime") or mimetypes.guess_type(name)[0] or "").lower().strip()


def _pdf_password_protected(data: bytes) -> bool:
    """True when the PDF needs a password to open (an empty owner-only password
    still opens, like every PDF viewer does)."""
    from pypdf import PasswordType, PdfReader

    reader = PdfReader(io.BytesIO(data))
    return reader.is_encrypted and reader.decrypt("") == PasswordType.NOT_DECRYPTED


def load_document(client: Any, app_row: dict) -> RdiDocument:
    file_obj = app_row.get("rdi_project_file")
    path = file_obj.get("path") if isinstance(file_obj, dict) else None
    if not path:
        return RdiDocument(None, ERR_MISSING)
    if (to_int(file_obj.get("size")) or 0) > MAX_FILE_BYTES:
        return RdiDocument(None, ERR_OVERSIZE)
    mime = _mime_of(file_obj)
    if mime == file_parser.DOC_MIME:
        return RdiDocument(None, ERR_LEGACY_DOC)
    try:
        data = client.storage.from_(BUCKET).download(path)
    except Exception:
        log.warning("rdi document download failed", extra={"application_id": app_row.get("id")},
                    exc_info=True)
        return RdiDocument(None, ERR_DOWNLOAD)
    if not data:
        return RdiDocument(None, ERR_DOWNLOAD)
    data = bytes(data)
    if len(data) > MAX_FILE_BYTES:
        return RdiDocument(None, ERR_OVERSIZE)
    if mime == file_parser.PDF_MIME or data[:4] == _PDF_MAGIC:
        mime = file_parser.PDF_MIME
        try:
            if _pdf_password_protected(data):
                return RdiDocument(None, ERR_PASSWORD)
        except Exception:
            return RdiDocument(None, ERR_UNREADABLE)
    try:
        text = file_parser.extract_text(data, mime, max_chars=DOC_CHARS)
    except file_parser.UnsupportedFileType:
        return RdiDocument(None, ERR_UNSUPPORTED)
    except ValueError as exc:
        return RdiDocument(None, ERR_SCANNED if "no text" in str(exc) else ERR_UNREADABLE)
    return RdiDocument(text, None)


# ── LLM extraction ──────────────────────────────────────────────────────────
def _num(value) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip().rstrip("%").replace(",", ""))
        except ValueError:
            return None
    return None


def _text(value) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def normalize(raw: dict) -> dict:
    """The model output as the stored field set (no provenance keys yet)."""
    amount = to_int(raw.get("amount_asked_inr"))
    usage = []
    for item in raw.get("funds_usage") if isinstance(raw.get("funds_usage"), list) else []:
        if not isinstance(item, dict):
            continue
        category, pct = _text(item.get("category")), _num(item.get("pct"))
        if category and pct is not None and 0 <= pct <= 100:
            usage.append({"category": category, "pct": pct})
    confidence = _num(raw.get("confidence"))
    return {
        "amount_asked_inr": amount if amount is not None and amount > 0 else None,
        "status_findings": _text(raw.get("status_findings")),
        "funds_usage": usage,
        "project_description": _text(raw.get("project_description")),
        "confidence": min(1.0, max(0.0, confidence)) if confidence is not None else 0.0,
    }


class RdiExtractionAgent(BaseAgent):
    name = "rdi_extraction"
    _json_mode = True

    def __init__(self, **kw):
        super().__init__(**kw)
        self._temp = 0.0
        self._prompt_text = (_PROMPTS / "rdi_extraction.txt").read_text(encoding="utf-8").strip()

    @property
    def system_prompt(self) -> str:
        return self._prompt_text

    def _build_user_message(self, *, document_text: str = "", form_text: str = "", **_ignored) -> str:
        return (f"RDI PROJECT DOCUMENT:\n{document_text}\n\n"
                f"FORM ANSWERS (context only; never a source for amount_asked_inr):\n{form_text}")

    def parse(self, raw: str) -> dict | None:
        text = raw.strip()
        if text.startswith("```"):
            text = text.strip("`")
            if text.lower().startswith("json"):
                text = text[4:]
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return None
        return data if isinstance(data, dict) else None

    def validate(self, result) -> list[str]:
        if not isinstance(result, dict):
            return ["result is not a JSON object"]
        failures = []
        amount = result.get("amount_asked_inr")
        if amount is not None and to_int(amount) is None:
            failures.append("amount_asked_inr must be an integer number of rupees or null")
        if not isinstance(result.get("funds_usage", []), list):
            failures.append("funds_usage must be a list")
        conf = _num(result.get("confidence"))
        if conf is None or not 0.0 <= conf <= 1.0:
            failures.append("confidence must be a number between 0 and 1")
        return failures

    def mock_result(self) -> dict:
        return {"amount_asked_inr": None, "status_findings": None, "funds_usage": [],
                "project_description": None, "confidence": 0.0}


def _record(fields: dict | None, *, error: str | None, model: str) -> dict:
    base = {"amount_asked_inr": None, "status_findings": None, "funds_usage": [],
            "project_description": None, "confidence": 0.0}
    return {**base, **(fields or {}), "source": SOURCE,
            "extracted_at": datetime.now(UTC).isoformat(),
            "model": model, "error": error}


def extract(app_id: str, document: RdiDocument, form_text: str, *, cache_dir: Path | None = None,
            no_cache: bool = False) -> dict:
    """``ai_screening.rdi_extraction``. Never raises: failures set ``error``."""
    model = RdiExtractionAgent._MODEL
    if document.error or not document.text:
        return _record(None, error=document.error or ERR_SCANNED, model=model)
    try:
        raw, flags = RdiExtractionAgent(cache_dir=cache_dir).run(
            app_id, document_text=document.text, form_text=form_text, no_cache=no_cache)
    except Exception as exc:  # noqa: BLE001 — never fails the scoring run
        log.warning("rdi extraction failed", extra={"app_id": app_id, "err": str(exc)[:200]})
        return _record(None, error=ERR_EXTRACTION, model=model)
    if not isinstance(raw, dict):
        return _record(None, error=ERR_EXTRACTION, model=model)
    if flags:
        log.info("rdi extraction kept best effort", extra={"app_id": app_id, "flags": flags[:200]})
    return _record(normalize(raw), error=None, model=model)


# ── deterministic flags ───────────────────────────────────────────────────────
_NOT_YET = ("Not yet", "No — not yet")
_TRL_RE = re.compile(r"\s*TRL\s*(\d+)", re.IGNORECASE)


def _trl_level(value) -> int | None:
    m = _TRL_RE.match(value) if isinstance(value, str) else None
    return int(m.group(1)) if m else None


def _incorporated(value) -> bool:
    return isinstance(value, str) and value.strip().lower().startswith("yes")


def compute_flags(app_row: dict, extraction: dict | None) -> list[dict]:
    """``ai_screening.rdi_flags``: [{code, message}] in a fixed order."""
    flags: list[dict] = []
    amount = (extraction or {}).get("amount_asked_inr")
    total = to_int(app_row.get("rdi_total_raise"))
    committed = committed_total(app_row.get("rdi_investors"))
    if amount is None:
        flags.append({"code": "amount_missing",
                      "message": "The amount asked from the RDI Scheme could not be found in the "
                                 "RDI project document."})
    elif total is not None and committed > total - amount:
        room = total - amount
        flags.append({"code": "investors_exceed_room",
                      "message": f"Named investors commit {inr(committed)}, more than the "
                                 f"{inr(max(room, 0))} left in the {inr(total)} round after the "
                                 f"{inr(amount)} RDI ask."})
    level = _trl_level(app_row.get("sip_trl"))
    if level is not None and level < 4:
        flags.append({"code": "trl_below_4",
                      "message": f"Technology readiness is {app_row['sip_trl']} (below TRL 4)."})
    dpiit = app_row.get("basic_dpiit_registered")
    if dpiit in _NOT_YET or (dpiit is None and _incorporated(app_row.get("sip_incorporated"))):
        flags.append({"code": "dpiit_not_yet",
                      "message": "The startup is not yet DPIIT recognised."})
    return flags
