"""Submit-time question rules for the 2027 TIR and VIP (+ RDI) wizards.

Single source of truth for which answers a NEW submission needs. Mirrors the
design wizards (ARTPARK-TIR-Application / ARTPARK-VIP-RDI-Application):
required questions, conditional (shown-only-if) questions, the character caps
and word minimums written in each question's hint, cap-table / investor /
money rules, CV + pitch deck + RDI document presence.

Rules run only on POST /…/me/submit; drafts save freely and stored legacy rows
are never re-validated.

    required_fields(track, row)  visible required columns (also drives completion %)
    hidden_answer_patch(track, row)  columns whose question is hidden -> cleared value
    validate(track, row)         (errors, warnings), each {db_column: message}
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

from ..config import settings

TEAM_YES = "Yes — I have co-founders"
TEAM_NO = "No — going solo for now"
INCORPORATED_YES = "Yes — Pvt Ltd, registered in India"
INCORPORATED_NO = "Not yet — we're still pre-incorporation"
# New wizard value first; the legacy 'Yes' literal is still a "yes".
DPIIT_YES_VALUES = frozenset({"Yes — DPIIT recognised", "Yes — we're DPIIT recognised"})
# The TIR hurdles question is hidden while the applicant is still exploring.
STAGE_EXPLORING_VALUES = frozenset({"Still exploring", "Still exploring problem area"})

CAP_TABLE_TYPES = ("Founder", "Co-founder", "Advisor", "Employee pool (ESOP)", "Investor", "Other")
INVESTOR_MODES = ("CCPS", "OCD", "Debt", "Equity")
MAX_CAP_TABLE_LINES = 12
MAX_TEAMMATES = 3
MAX_INVESTORS = 20
MAX_PROFILE_URL = 500

# column -> (max characters, min words), straight from the design hints.
TEXT_LIMITS: dict[str, tuple[int, int | None]] = {
    "basic_incubator_details": (800, 20),
    "problem_describe": (2000, 80),
    "solution_describe": (2000, 80),
    "solution_core_tech": (2000, 60),
    "solution_contrarian_insight": (1500, None),
    "execution_will_break": (1000, 30),
    "execution_milestone": (2000, 60),
    "execution_infrastructure": (1000, 25),
    "sip_traction_details": (2000, 40),
}
_TIR_TEXT = frozenset(TEXT_LIMITS) - {"sip_traction_details"}
_SIP_TEXT = frozenset(TEXT_LIMITS)

DECLARATIONS = ("declaration_truthful", "declaration_ref_checks", "declaration_terms")
_TEAMMATE_KEYS = ("fullName", "phone", "org", "email")
_RDI_COLUMNS = ("rdi_private_capital", "rdi_investors", "rdi_total_raise",
                "rdi_valuation", "rdi_project_file")

PHONE_RE = re.compile(r"^\+?[\d][\d\s\-\(\)]{5,19}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_MONEY_STRIP_RE = re.compile(r"[,\s\u00a0₹]")


# ─── Value helpers ───────────────────────────────────────────────────

def parse_money(value: Any) -> int | None:
    """'5,00,00,000' / ' 50 00 000 ' / 5000000 -> int. '' / None -> None.

    Raises ValueError for anything that is not a whole number of rupees.
    """
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("must be a whole number of rupees")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not value.is_integer():
            raise ValueError("must be a whole number of rupees")
        return int(value)
    if isinstance(value, str):
        s = _MONEY_STRIP_RE.sub("", value)
        if not s:
            return None
        if not s.isdigit():
            raise ValueError("must be a whole number of rupees, e.g. 50,00,000")
        return int(s)
    raise ValueError("must be a whole number of rupees")


def _share(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(str(value).strip().rstrip("%")) if str(value).strip() else None
    except ValueError:
        return None


def _blank(v: Any) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _teammate_complete(m: Any) -> bool:
    return isinstance(m, dict) and all(not _blank(m.get(k)) for k in _TEAMMATE_KEYS)


def _non_blank_lines(lines: Any, keys: tuple[str, ...]) -> list[Any]:
    """Drop fully empty rows (an 'add line' the applicant never filled)."""
    if not isinstance(lines, list):
        return []
    return [ln for ln in lines if not (isinstance(ln, dict) and all(_blank(ln.get(k)) for k in keys))]


def is_filled(column: str, value: Any) -> bool:
    if column == "basic_teammates":
        return isinstance(value, list) and any(_teammate_complete(m) for m in value)
    if value is None:
        return False
    if isinstance(value, bool):
        return value  # unticked declaration
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, list | dict):
        return bool(value)
    return True


def _dpiit_yes(row: dict[str, Any]) -> bool:
    return row.get("basic_dpiit_registered") in DPIIT_YES_VALUES


def rdi_enabled() -> bool:
    return settings.feature_rdi


# ─── Visible required questions ──────────────────────────────────────

def required_fields(track: str, row: dict[str, Any]) -> list[str]:
    team_yes = row.get("basic_has_team") == TEAM_YES
    incubator_yes = row.get("basic_incubator_association") == "Yes"

    if track == "tir":
        stage = row.get("solution_stage")
        return [
            "resume_file_id",
            "basic_full_name", "basic_phone", "basic_email", "basic_org", "basic_degree",
            "basic_has_team", *(["basic_teammates"] if team_yes else []),
            "basic_incubator_association", *(["basic_incubator_details"] if incubator_yes else []),
            "basic_hear_about",
            "problem_describe", "problem_defined",
            "solution_describe", "solution_core_tech",
            "solution_stage",
            *(["execution_will_break"] if stage and stage not in STAGE_EXPLORING_VALUES else []),
            "execution_milestone", "execution_infrastructure",
            *DECLARATIONS,
        ]

    if track != "sip":
        raise ValueError(f"bad track {track!r}")
    incorporated = row.get("sip_incorporated") == INCORPORATED_YES
    rdi: list[str] = []
    if rdi_enabled():
        rdi.append("rdi_apply")
        if row.get("rdi_apply") == "Yes":
            rdi.append("rdi_private_capital")
            if row.get("rdi_private_capital") == "Yes":
                rdi.append("rdi_investors")
            rdi += ["rdi_total_raise", "rdi_valuation", "rdi_project_file"]
    return [
        "resume_file_id", "linkedin_url",
        "basic_full_name", "basic_phone", "basic_email", "basic_degree",
        "basic_has_team", *(["basic_teammates"] if team_yes else []),
        "basic_org", "sip_incorporated",
        *(["sip_trl", "basic_dpiit_registered"] if incorporated else []),
        *(["basic_dpiit_recognition_number", "basic_dpiit_recognition_date"]
          if incorporated and _dpiit_yes(row) else []),
        "sip_founders",
        "basic_incubator_association", *(["basic_incubator_details"] if incubator_yes else []),
        "problem_describe",
        "solution_describe", "solution_core_tech",
        "sip_traction", "sip_traction_details",
        "execution_will_break", "execution_milestone", "execution_infrastructure",
        *rdi,
        "sip_pitch_deck",
        *DECLARATIONS,
    ]


def completion(track: str, row: dict[str, Any]) -> tuple[int, list[str]]:
    required = required_fields(track, row)
    missing = [c for c in required if not is_filled(c, row.get(c))]
    return round((len(required) - len(missing)) / len(required) * 100), missing


# ─── Hidden answers ──────────────────────────────────────────────────

def hidden_answer_patch(track: str, row: dict[str, Any]) -> dict[str, Any]:
    """Columns whose question is hidden by an earlier answer, mapped to the
    cleared value. Only columns that currently hold something are returned."""
    target: dict[str, Any] = {}
    if row.get("basic_has_team") == TEAM_NO:
        target["basic_teammates"] = []
    if row.get("basic_incubator_association") == "No":
        target["basic_incubator_details"] = None

    if track == "tir":
        if row.get("solution_stage") in STAGE_EXPLORING_VALUES:
            target["execution_will_break"] = None
    else:
        if row.get("sip_incorporated") == INCORPORATED_NO:
            target.update({"sip_trl": None, "basic_dpiit_registered": None})
        if row.get("sip_incorporated") == INCORPORATED_NO or not _dpiit_yes(row):
            target.update({"basic_dpiit_recognition_number": None,
                           "basic_dpiit_recognition_date": None})
        if rdi_enabled():
            if row.get("rdi_apply") == "No":
                target.update({c: ([] if c == "rdi_investors" else None) for c in _RDI_COLUMNS})
            elif row.get("rdi_private_capital") == "No":
                target["rdi_investors"] = []

    return {c: v for c, v in target.items() if row.get(c) not in (None, [], "")}


# ─── Validation ──────────────────────────────────────────────────────

def _words(text: str) -> int:
    return len(text.split())


def _check_text(errors: dict[str, str], column: str, value: Any) -> None:
    if not isinstance(value, str) or not value.strip():
        return
    max_chars, min_words = TEXT_LIMITS[column]
    text = value.strip()
    if len(text) > max_chars:
        errors[column] = f"Keep this under {max_chars:,} characters (it is {len(text):,})."
    elif min_words and _words(text) < min_words:
        errors[column] = f"Write at least {min_words} words (it is {_words(text)})."


def _check_teammates(errors: dict[str, str], value: Any) -> None:
    lines = _non_blank_lines(value, _TEAMMATE_KEYS)
    if not lines:
        return  # reported as required
    if any(not _teammate_complete(m) for m in lines):
        errors["basic_teammates"] = "Each co-founder needs a name, phone, organisation and email."
    elif len(lines) > MAX_TEAMMATES:
        errors["basic_teammates"] = f"Invite up to {MAX_TEAMMATES} co-founders."
    elif any(not EMAIL_RE.match(str(m["email"]).strip()) for m in lines):
        errors["basic_teammates"] = "One of the co-founder emails is not valid."


def _check_cap_table(errors: dict[str, str], warnings: dict[str, str], value: Any) -> None:
    lines = _non_blank_lines(value, ("name", "share", "type"))
    if not lines:
        errors["sip_founders"] = "Add at least one shareholder."
        return
    if len(lines) > MAX_CAP_TABLE_LINES:
        errors["sip_founders"] = f"Add up to {MAX_CAP_TABLE_LINES} shareholders."
        return
    total = 0.0
    for ln in lines:
        share = _share(ln.get("share")) if isinstance(ln, dict) else None
        if (not isinstance(ln, dict) or _blank(ln.get("name")) or share is None or share <= 0
                or ln.get("type") not in CAP_TABLE_TYPES):
            errors["sip_founders"] = "Each shareholder needs a name, a % share above 0 and a type."
            return
        total += share
    total = round(total, 2)
    if total > 100:
        errors["sip_founders"] = f"Shares add up to {total:g}%; the total can't be more than 100%."
    elif total != 100:
        warnings["sip_founders"] = f"Shares add up to {total:g}%; they should total 100%."


def _check_investors(errors: dict[str, str], value: Any) -> None:
    lines = _non_blank_lines(value, ("name", "amount_inr", "mode"))
    if not lines:
        errors["rdi_investors"] = "Add at least one investor."
        return
    if len(lines) > MAX_INVESTORS:
        errors["rdi_investors"] = f"Add up to {MAX_INVESTORS} investors."
        return
    for ln in lines:
        try:
            amount = parse_money(ln.get("amount_inr")) if isinstance(ln, dict) else None
        except ValueError:
            amount = None
        if (not isinstance(ln, dict) or _blank(ln.get("name")) or not amount or amount <= 0
                or ln.get("mode") not in INVESTOR_MODES):
            errors["rdi_investors"] = "Each investor needs a name, an amount above ₹0 and a mode."
            return


def _check_money(errors: dict[str, str], column: str, value: Any) -> None:
    try:
        amount = parse_money(value)
    except ValueError:
        amount = None
    if amount is None or amount <= 0:
        errors[column] = "Enter an amount in rupees above 0."


def validate(track: str, row: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
    """Errors block the submit; warnings don't. Run on the row AFTER the
    hidden-answer patch has been applied."""
    errors: dict[str, str] = {}
    warnings: dict[str, str] = {}
    required = required_fields(track, row)

    for col in required:
        if not is_filled(col, row.get(col)):
            errors[col] = ("Please tick this confirmation." if col in DECLARATIONS
                           else "This question is required.")

    name = row.get("basic_full_name")
    if isinstance(name, str) and name.strip() and not 2 <= len(name.strip()) <= 200:
        errors["basic_full_name"] = "Use 2 to 200 characters."
    phone = row.get("basic_phone")
    if isinstance(phone, str) and phone.strip() and not PHONE_RE.match(phone.strip()):
        errors["basic_phone"] = "Enter a valid phone number (digits, optionally starting with +)."
    email = row.get("basic_email")
    if isinstance(email, str) and email.strip() and not EMAIL_RE.match(email.strip()):
        errors["basic_email"] = "Enter a valid email address."

    for col, domain, label in (("linkedin_url", "linkedin.com/", "LinkedIn"),
                               ("github_url", "github.com/", "GitHub")):
        url = row.get(col)
        if isinstance(url, str) and url.strip():
            if len(url) > MAX_PROFILE_URL:
                errors[col] = f"Keep the link under {MAX_PROFILE_URL} characters."
            elif domain not in url.lower():
                errors[col] = f"Enter your {label} profile link ({domain}…)."

    for col in (_TIR_TEXT if track == "tir" else _SIP_TEXT):
        if col not in errors:
            _check_text(errors, col, row.get(col))

    if "basic_teammates" in required and "basic_teammates" not in errors:
        _check_teammates(errors, row.get("basic_teammates"))

    if track == "sip":
        _check_cap_table(errors, warnings, row.get("sip_founders"))
        rdate = row.get("basic_dpiit_recognition_date")
        if "basic_dpiit_recognition_date" in required and rdate:
            try:
                date.fromisoformat(str(rdate)[:10])
            except ValueError:
                errors["basic_dpiit_recognition_date"] = "Enter a valid date."
        if "rdi_investors" in required:
            _check_investors(errors, row.get("rdi_investors"))
        for col in ("rdi_total_raise", "rdi_valuation"):
            if col in required:
                _check_money(errors, col, row.get(col))
        for col in ("rdi_project_file", "sip_pitch_deck"):
            f = row.get(col)
            if col in required and col not in errors and not (isinstance(f, dict) and f.get("path")):
                errors[col] = "Please upload this file."

    return errors, warnings
