"""RDI Scheme part of the VIP memo (RDI applications only: VIP + rdi_apply Yes).

The round split (RDI ask, named investors, uncovered amount) and the amount
asked are computed here from the form answers and the screener's extraction of
the RDI project document (``ai_screening.rdi_extraction``) and written into the
memo after the writer, so no figure in them comes from the model. Facts that
are missing become founder questions (``baseline_questions``); the writer adds
further questions and writes the prose (findings, target, use of funds).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from app.services.ai_pipeline.rdi_extraction import ERR_EXTRACTION
from app.services.ai_pipeline.serialize import committed_total, inr, to_int

from .schema import memo_to_dict, parse_memo
from .tags import FOUNDER

log = logging.getLogger(__name__)

ASK_LABEL = "RDI ask (from the RDI project document)"
UNCOVERED_LABEL = "Uncovered"


@dataclass(frozen=True)
class RdiFacts:
    amount_asked: int | None
    total_raise: int | None
    valuation: int | None
    investors: list[dict] = field(default_factory=list)  # {name, amount_inr: int|None, mode}
    committed: int = 0
    uncovered: int | None = None
    status_findings: str | None = None
    funds_usage: list[dict] = field(default_factory=list)
    project_description: str | None = None
    extraction_error: str | None = None
    extracted: bool = False  # an ai_screening.rdi_extraction row exists


def load_extraction(client: Any, application_id: str, track: str) -> dict | None:
    """``ai_screening.rdi_extraction`` for the application, or None. Never raises."""
    try:
        rows = (
            client.table("ai_screening").select("rdi_extraction")
            .eq("application_id", application_id).eq("application_track", track)
            .limit(1).execute().data
        ) or []
    except Exception:
        log.warning("vip memo rdi extraction lookup failed", extra={"application_id": application_id},
                    exc_info=True)
        return None
    value = rows[0].get("rdi_extraction") if rows else None
    return value if isinstance(value, dict) else None


def rdi_facts(app_row: dict, extraction: dict | None) -> RdiFacts:
    ex = extraction or {}
    amount = to_int(ex.get("amount_asked_inr"))
    total = to_int(app_row.get("rdi_total_raise"))
    raw = app_row.get("rdi_investors")
    investors = [
        {"name": str(i["name"]), "amount_inr": to_int(i.get("amount_inr")), "mode": i.get("mode") or ""}
        for i in (raw if isinstance(raw, list) else [])
        if isinstance(i, dict) and i.get("name")
    ]
    committed = committed_total(raw)
    uncovered = total - amount - committed if total is not None and amount is not None else None
    usage = ex.get("funds_usage")
    return RdiFacts(
        amount_asked=amount,
        total_raise=total,
        valuation=to_int(app_row.get("rdi_valuation")),
        investors=investors,
        committed=committed,
        uncovered=uncovered,
        status_findings=ex.get("status_findings") or None,
        funds_usage=[u for u in usage if isinstance(u, dict)] if isinstance(usage, list) else [],
        project_description=ex.get("project_description") or None,
        extraction_error=ex.get("error") or None,
        extracted=extraction is not None,
    )


def block_values(f: RdiFacts) -> dict[str, str]:
    """Derived lines for the application block (``inputs._EXTRA`` keys)."""
    out = {
        "_rdi_amount_asked": inr(f.amount_asked) if f.amount_asked is not None
        else "not stated in the RDI project document",
        "_rdi_committed": inr(f.committed),
        "_rdi_uncovered": inr(f.uncovered) if f.uncovered is not None
        else "cannot be computed (round size or amount asked unknown)",
    }
    if f.status_findings:
        out["_rdi_status_findings"] = f.status_findings
    if f.funds_usage:
        out["_rdi_funds_usage"] = "; ".join(
            f"{u.get('category')}: {u.get('pct')}%" for u in f.funds_usage if u.get("category"))
    if f.project_description:
        out["_rdi_project_description"] = f.project_description
    if f.extraction_error:
        out["_rdi_extraction_note"] = f.extraction_error
    elif not f.extracted:
        out["_rdi_extraction_note"] = "The RDI project document has not been extracted yet."
    return out


def baseline_questions(f: RdiFacts) -> list[str]:
    """Founder questions that follow from the facts alone (never invented figures)."""
    qs: list[str] = []
    if f.extraction_error and f.extraction_error != ERR_EXTRACTION:  # a document problem
        qs.append(f"{f.extraction_error} Please share it as a readable PDF or .docx.")
    if f.amount_asked is None and f.extracted and not f.extraction_error:
        qs.append("The RDI project document does not state the amount asked from the RDI Scheme. "
                  "What is the amount?")
    elif f.amount_asked is None:
        qs.append("What is the amount asked from the RDI Scheme?")
    if f.total_raise is None:
        qs.append("What is the total size of the round?")
    for inv in f.investors:
        if inv["amount_inr"] is None:
            qs.append(f"What amount has {inv['name']} committed to the round?")
    if f.uncovered is not None and f.uncovered > 0:
        qs.append(f"What is the source of the uncovered {inr(f.uncovered)} of the "
                  f"{inr(f.total_raise)} round?")
    elif f.uncovered is not None and f.uncovered < 0:
        qs.append(f"The RDI ask and named commitments exceed the {inr(f.total_raise)} round by "
                  f"{inr(-f.uncovered)}. How will the round be structured?")
    elif f.uncovered is None:
        qs.append("How will the part of the round not covered by the RDI ask and named investors "
                  "be funded?")
    if f.valuation is not None:
        qs.append(f"How was the pre-money valuation of {inr(f.valuation)} set?")
    else:
        qs.append("What is the pre-money valuation, and how was it set?")
    if not f.funds_usage:
        qs.append("How will the RDI funds be used, by category and share?")
    if not f.status_findings:
        qs.append("Where does the project stand today (results, prototypes, tests)?")
    return qs


def _money_or_tag(n: int | None) -> str:
    return inr(n) if n is not None else FOUNDER


def ask_rows(f: RdiFacts) -> list[list[str]]:
    """[part, amount, note] rows of the round split."""
    rows = [[ASK_LABEL, _money_or_tag(f.amount_asked), "AI extraction of the RDI project document"]]
    for inv in f.investors:
        name = f"{inv['name']} ({inv['mode']})" if inv["mode"] else inv["name"]
        rows.append([name, _money_or_tag(inv["amount_inr"]), "Committed (named investor)"])
    rows.append([UNCOVERED_LABEL, _money_or_tag(f.uncovered),
                 "Round size less the RDI ask and named commitments"])
    return rows


def _norm(q: str) -> str:
    return "".join(ch for ch in q.lower() if ch.isalnum())


def apply_facts(memo: dict, f: RdiFacts) -> dict:
    """``memo`` with the computed RDI figures and baseline questions written in."""
    out = dict(memo)
    secs = dict(out.get("sections") or {})
    ask = dict(secs.get("rdi_ask") or {})
    ask["rows"] = ask_rows(f)
    ask["total"] = _money_or_tag(f.total_raise)
    ask["uncovered"] = _money_or_tag(f.uncovered)
    secs["rdi_ask"] = ask
    project = dict(secs.get("rdi_project") or {})
    project["amount_asked"] = _money_or_tag(f.amount_asked)
    secs["rdi_project"] = project
    secs.setdefault("rdi_funds", {"rows": [], "total": "", "note": ""})
    questions = dict(secs.get("rdi_questions") or {})
    merged = baseline_questions(f)
    seen = {_norm(q) for q in merged}
    for q in questions.get("questions") or []:
        if isinstance(q, str) and q.strip() and _norm(q) not in seen:
            merged.append(q)
            seen.add(_norm(q))
    questions["questions"] = merged
    secs["rdi_questions"] = questions
    out["sections"] = secs
    return memo_to_dict(parse_memo(out))
