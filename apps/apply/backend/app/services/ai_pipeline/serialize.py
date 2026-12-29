"""Flatten an application row (TIR or VIP/SIP) into one text block for the LLM.

Contact PII (name/phone/email) is omitted; org is kept. Only fields with
content are included. Shared fields cover both tracks; sip_* fields, the cap
table and the RDI Scheme answers are added for the VIP track. Columns that a
cycle no longer asks (e.g. hear-about, the cap-table upload) are simply never
read, and rows from earlier cycles serialise with whatever they have.
"""
from __future__ import annotations

import json
import re

# (label, column) pairs shared by both tracks, in reading order.
_SHARED = [
    ("Organisation", "basic_org_name"),
    ("Organisation", "basic_org"),
    ("LinkedIn", "linkedin_url"),
    ("Degree", "basic_degree"),
    ("Team", "basic_teammates"),
    ("Incubator", "basic_incubator_details"),
    ("Problem", "problem_describe"),
    ("Problem well-defined", "problem_defined"),
    ("Solution", "solution_describe"),
    ("Core technology", "solution_core_tech"),
    ("Contrarian insight", "solution_contrarian_insight"),
    ("Stage", "solution_stage"),
    ("What could break", "execution_will_break"),
    ("Milestone plan", "execution_milestone"),
    ("Infrastructure ask", "execution_infrastructure"),
    ("HW/SW integration", "execution_hwsw_integration"),
    ("Evidence video", "evidence_video_url"),
]

# The VIP form asks for the technology lead's degree, not the applicant's.
_SIP_LABELS = {"basic_degree": "Highest technology degree of the technology lead"}

# VIP-only fields appended after the shared block.
_SIP = [
    ("Incorporated", "sip_incorporated"),
    ("TRL", "sip_trl"),
    ("Traction", "sip_traction"),
    ("Traction details", "sip_traction_details"),
    ("DPIIT registered", "basic_dpiit_registered"),
    ("DPIIT recognition number", "basic_dpiit_recognition_number"),
    ("DPIIT recognition date", "basic_dpiit_recognition_date"),
]

# Characters of the RDI project document that go into the scoring text.
RDI_DOC_CHARS = 6000

_EMPTY = (None, "", [], {})


def is_rdi(app_row: dict, track: str) -> bool:
    """An RDI application is a VIP application (effective track) that opted in."""
    effective = app_row.get("moved_to_track") or track
    return effective == "sip" and app_row.get("rdi_apply") == "Yes"


def _fmt(value) -> str:
    if isinstance(value, list | dict):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def to_int(value) -> int | None:
    """An amount as an int: ints, floats and "50,00,000"-style strings; else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if value == value else None
    if isinstance(value, str):
        digits = re.sub(r"[,\s₹]", "", value)
        if re.fullmatch(r"-?\d+(\.\d+)?", digits):
            return int(float(digits))
    return None


def inr(amount: int) -> str:
    """₹ with Indian digit grouping: 5000000 -> ₹50,00,000."""
    sign, s = ("-", str(-amount)) if amount < 0 else ("", str(amount))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups + [tail])
    return f"{sign}₹{s}"


def _money(value) -> str | None:
    n = to_int(value)
    if n is not None:
        return inr(n)
    return None if value in _EMPTY else str(value)


def _cap_table_lines(founders) -> list[str]:
    """One line per shareholder: name — % — type. Tolerates every stored shape."""
    lines = []
    for entry in founders if isinstance(founders, list) else []:
        if not isinstance(entry, dict):
            continue
        name = entry.get("name")
        if name in _EMPTY:
            continue
        pct = next((entry[k] for k in ("percent", "share", "pct") if entry.get(k) not in _EMPTY), None)
        kind = next((entry[k] for k in ("type", "role", "mode") if entry.get(k) not in _EMPTY), None)
        parts = [str(name)]
        if pct is not None:
            pct_s = str(pct).strip()
            parts.append(pct_s if pct_s.endswith("%") else f"{pct_s}%")
        if kind is not None:
            parts.append(str(kind))
        lines.append("- " + " — ".join(parts))
    return lines


def investor_lines(investors) -> list[str]:
    lines = []
    for inv in investors if isinstance(investors, list) else []:
        if not isinstance(inv, dict) or inv.get("name") in _EMPTY:
            continue
        parts = [str(inv["name"])]
        amount = _money(inv.get("amount_inr"))
        if amount:
            parts.append(amount)
        if inv.get("mode") not in _EMPTY:
            parts.append(str(inv["mode"]))
        lines.append("- " + " — ".join(parts))
    return lines


def committed_total(investors) -> int:
    """Sum of the named investors' committed amounts (unparseable amounts count 0)."""
    return sum(
        to_int(inv.get("amount_inr")) or 0
        for inv in (investors if isinstance(investors, list) else [])
        if isinstance(inv, dict)
    )


def _rdi_parts(app_row: dict, document_text: str | None) -> list[str]:
    parts = ["Applying for the RDI Scheme: Yes"]
    if app_row.get("rdi_private_capital") not in _EMPTY:
        parts.append(f"RDI private capital raised or committed: {app_row['rdi_private_capital']}")
    lines = investor_lines(app_row.get("rdi_investors"))
    if lines:
        parts.append("RDI named investors (name — amount — instrument):\n" + "\n".join(lines))
    for label, col in (("RDI total round size", "rdi_total_raise"),
                       ("RDI pre-money valuation", "rdi_valuation")):
        value = _money(app_row.get(col))
        if value:
            parts.append(f"{label}: {value}")
    if document_text and document_text.strip():
        text = document_text.strip()
        if len(text) > RDI_DOC_CHARS:
            text = text[:RDI_DOC_CHARS].rstrip() + "\n[TRUNCATED]"
        parts.append(f"RDI project document (extracted text):\n{text}")
    return parts


def build_app_text(app_row: dict, track: str, *, rdi_document_text: str | None = None) -> str:
    """``rdi_document_text``: extracted text of the RDI project document, used only
    for RDI applications."""
    fields = list(_SHARED)
    labels = _SIP_LABELS if track == "sip" else {}
    if track == "sip":
        fields = fields + _SIP
    seen: set[str] = set()
    parts: list[str] = []
    for label, col in fields:
        label = labels.get(col, label)
        if label in seen:
            continue  # e.g. two "Organisation" columns — take the first present
        value = app_row.get(col)
        if value in _EMPTY:
            continue
        parts.append(f"{label}: {_fmt(value)}")
        seen.add(label)
    if track == "sip":
        lines = _cap_table_lines(app_row.get("sip_founders"))
        if lines:
            parts.append("Cap table (shareholder — share — type):\n" + "\n".join(lines))
        if is_rdi(app_row, track):
            parts += _rdi_parts(app_row, rdi_document_text)
        elif app_row.get("rdi_apply") == "No":
            parts.append("Applying for the RDI Scheme: No")
    return "\n\n".join(parts) if parts else "No application details provided."
