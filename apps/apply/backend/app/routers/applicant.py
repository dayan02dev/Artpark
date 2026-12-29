"""Applicant home: past applications across both programmes + what they can do next.

    GET /applicant/overview
        Cohort state, per-programme eligibility (TIR, VIP, RDI = VIP) and every
        submitted application of the caller, newest first.
    GET /applicant/applications/{track}/{id}
        One of the caller's submitted applications, read-only: answers by
        section + the decision with any feedback the admin chose to share.

Owner-only (another user's id → 404). Never exposes AI scores, reviewer names
or scores, or the internal decision rationale.
"""
from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status

from ..config import settings
from ..deps import get_current_user
from ..services import cohorts, reapply
from ..services.review_presenter import SIP_SECTIONS, TIR_SECTIONS
from ..services.stats import compose_display_id
from ..supabase_client import get_admin_client
from ..utils.rate_limit import per_user_rate_limit

log = logging.getLogger(__name__)

router = APIRouter(prefix="/applicant", tags=["applicant"])

_rl = per_user_rate_limit("applicant-read", 60, 60)

_COLUMNS = {
    "tir": "id,user_id,status,submitted_at,created_at,moved_to_track,cohort_year,display_seq,basic_org",
    "sip": ("id,user_id,status,submitted_at,created_at,moved_to_track,cohort_year,display_seq,"
            "basic_org,rdi_apply"),
}

# Applicant-facing labels. Internal pipeline stages all read "Under review".
_STATUS_LABELS = {
    "submitted": "Submitted",
    "ai_screening": "Submitted",
    "screening_failed": "Submitted",
    "offered": "Selected",
    "onboarded": "Selected",
    "accepted": "Selected",
    "rejected": "Not selected",
    "withdrawn": "Withdrawn",
}
_DECIDED_LABELS = frozenset({"Selected", "Not selected"})


def status_label(status_value: str | None) -> str:
    return _STATUS_LABELS.get(status_value or "", "Under review")


# ─── Data access ─────────────────────────────────────────────────────

def _load_rows(user_id: str) -> list[dict[str, Any]]:
    """All of the user's rows in both tables (drafts included), tagged `_native`."""
    client = get_admin_client()
    rows: list[dict[str, Any]] = []
    for native in reapply.TRACKS:
        data = (
            client.table(f"{native}_applications").select(_COLUMNS[native]).eq("user_id", user_id)
            .execute().data
        ) or []
        rows.extend({**r, "_native": native} for r in data)
    return rows


def _load_row(native: str, application_id: str) -> dict[str, Any] | None:
    rows = (
        get_admin_client().table(f"{native}_applications").select("*").eq("id", application_id)
        .limit(1).execute().data
    ) or []
    return {**rows[0], "_native": native} if rows else None


def _project_names(ids: list[str]) -> dict[tuple[str, str], str]:
    if not ids:
        return {}
    data = (
        get_admin_client().table("ai_screening").select("application_id,application_track,project_name")
        .in_("application_id", ids).execute().data
    ) or []
    return {(r["application_id"], r["application_track"]): r["project_name"]
            for r in data if r.get("project_name")}


def _latest_decisions(ids: list[str]) -> dict[tuple[str, str], dict[str, Any]]:
    if not ids:
        return {}
    data = (
        get_admin_client().table("admin_decisions")
        .select("application_id,application_track,decided_at,applicant_feedback")
        .in_("application_id", ids).order("decided_at", desc=True).execute().data
    ) or []
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for r in data:
        out.setdefault((r["application_id"], r["application_track"]), r)
    return out


# ─── Shapes ──────────────────────────────────────────────────────────

def _summary(row: dict[str, Any], project_name: str | None, decision: dict[str, Any] | None) -> dict[str, Any]:
    native = row["_native"]
    effective = reapply.effective_track(row)
    label = status_label(row.get("status"))
    return {
        "id": row["id"],
        "track": native,
        "effective_track": effective,
        "is_rdi": effective == "sip" and row.get("rdi_apply") == "Yes",
        "display_id": compose_display_id(native, row.get("display_seq")),
        "cohort_year": row.get("cohort_year"),
        "project_name": project_name or row.get("basic_org"),
        "submitted_at": row.get("submitted_at"),
        "status": row.get("status"),
        "status_label": label,
        "decided_at": (decision or {}).get("decided_at") if label in _DECIDED_LABELS else None,
        "has_feedback": bool((decision or {}).get("applicant_feedback")),
    }


def _programme(track: str, history: list[dict[str, Any]], overrides: list[dict[str, Any]],
               drafts: dict[str, dict[str, Any]]) -> dict[str, Any]:
    gate = reapply.evaluate(track, history, overrides)
    intake = cohorts.intake_open(track)
    out = gate.as_dict()
    del out["override"]
    if out["eligible"] and not intake:
        out.update(eligible=False, reason="closed")
    draft = drafts.get(track)
    return {"intake_open": intake, **out,
            "has_draft": draft is not None, "draft_id": draft["id"] if draft else None}


@router.get("/overview", dependencies=[Depends(_rl)])
async def overview(current_user: dict = Depends(get_current_user)) -> dict[str, Any]:
    user_id = current_user["user_id"]
    rows = _load_rows(user_id)
    history = [r for r in rows if r.get("status") != "draft"]
    drafts: dict[str, dict[str, Any]] = {}
    for r in sorted((r for r in rows if r.get("status") == "draft"),
                    key=lambda r: r.get("created_at") or ""):
        drafts[r["_native"]] = r  # newest draft per table wins
    overrides = reapply.load_overrides(user_id)

    ids = [r["id"] for r in history]
    names = _project_names(ids)
    decisions = _latest_decisions(ids)
    history.sort(key=lambda r: r.get("submitted_at") or r.get("created_at") or "", reverse=True)

    c = cohorts.open_cohort() or next(iter(cohorts.list_cohorts()), None)
    nxt = cohorts.next_opens_on()
    vip = _programme("sip", history, overrides, drafts)
    return {
        "cooldown_months": settings.reapply_cooldown_months,
        "cohort": {
            "year": c.year if c else None,
            "state": c.state if c else None,
            "next_opens_on": nxt.isoformat() if nxt else None,
        },
        "programmes": {
            "tir": _programme("tir", history, overrides, drafts),
            "vip": vip,
            "rdi": {**vip, "intake_open": vip["intake_open"] and settings.feature_rdi},
        },
        "applications": [
            _summary(r, names.get((r["id"], r["_native"])), decisions.get((r["id"], r["_native"])))
            for r in history
        ],
    }


# ─── Read-only answers ───────────────────────────────────────────────

def format_inr(amount: Any) -> str | None:
    """5000000 -> '₹50,00,000' (Indian digit grouping)."""
    if amount is None or isinstance(amount, bool):
        return None
    try:
        n = int(amount)
    except (TypeError, ValueError):
        return str(amount)
    s = str(abs(n))
    head, tail = s[:-3], s[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ("-" if n < 0 else "") + "₹" + ",".join([*groups, tail])


def _text(raw: Any) -> str | None:
    if raw is None or isinstance(raw, list | dict):
        return None
    if isinstance(raw, bool):
        return "Yes" if raw else "No"
    s = str(raw).strip()
    return s or None


def _file(f: Any) -> dict[str, Any] | None:
    if isinstance(f, dict) and (f.get("path") or f.get("storage_path")):
        return {"name": f.get("name") or "file", "size": f.get("size"), "mime": f.get("mime")}
    return None


def _files(value: Any) -> list[dict[str, Any]]:
    return [x for x in (_file(f) for f in (value if isinstance(value, list) else [value])) if x]


def _teammates(value: Any) -> list[str]:
    out = []
    for m in value if isinstance(value, list) else []:
        if isinstance(m, dict):
            parts = [str(m[k]).strip() for k in ("fullName", "org", "email") if m.get(k)]
            if parts:
                out.append(" · ".join(parts))
    return out


def _cap_table(value: Any) -> list[str]:
    out = []
    for ln in value if isinstance(value, list) else []:
        if isinstance(ln, dict) and ln.get("name"):
            share = f" — {ln['share']}%" if ln.get("share") not in (None, "") else ""
            kind = f" ({ln['type']})" if ln.get("type") else ""
            out.append(f"{ln['name']}{share}{kind}")
    return out


def _investors(value: Any) -> list[str]:
    out = []
    for ln in value if isinstance(value, list) else []:
        if isinstance(ln, dict) and ln.get("name"):
            amount = f" — {format_inr(ln['amount_inr'])}" if ln.get("amount_inr") else ""
            mode = f" ({ln['mode']})" if ln.get("mode") else ""
            out.append(f"{ln['name']}{amount}{mode}")
    return out


_FILE_COLUMNS = frozenset({
    "evidence_files", "execution_milestone_files", "sip_pitch_deck", "sip_traction_files",
    "sip_patents_files", "sip_cap_table_file", "rdi_project_file",
})
_FORMATTERS = {
    "basic_teammates": _teammates,
    "sip_founders": _cap_table,
    "rdi_investors": _investors,
    "rdi_total_raise": format_inr,
    "rdi_valuation": format_inr,
    "resume_file_id": lambda v: "Uploaded" if v else None,
}


def answer(column: str, raw: Any) -> Any:
    """Display value of one stored answer: text, a list of lines, or files."""
    if column in _FILE_COLUMNS:
        return _files(raw)
    fmt = _FORMATTERS.get(column)
    return fmt(raw) if fmt else _text(raw)


def _items(row: dict[str, Any], questions: list[tuple[str, str]]) -> list[dict[str, Any]]:
    out = []
    for label, col in questions:
        value = answer(col, row.get(col))
        if value not in (None, [], ""):
            out.append({"label": label, "value": value})
    return out


# Answers the staff layout leaves out, by section; skipped when it covers them.
_EXTRA_SECTIONS: dict[str, list[tuple[str, list[tuple[str, str]]]]] = {
    "tir": [
        ("Profile and team", [
            ("CV", "resume_file_id"), ("LinkedIn", "linkedin_url"), ("GitHub", "github_url"),
            ("Co-founders", "basic_teammates"),
            ("Incubator or accelerator association", "basic_incubator_details"),
            ("Research direction or prototype failure", "execution_failure"),
            ("Hardware-software integration", "execution_hwsw_integration"),
        ]),
        ("Files", [
            ("Publications, patents, prototype photos", "evidence_files"),
            ("Milestone files", "execution_milestone_files"),
        ]),
    ],
    "sip": [
        ("Profile and team", [
            ("CV", "resume_file_id"), ("LinkedIn", "linkedin_url"), ("GitHub", "github_url"),
            ("Co-founders", "basic_teammates"),
            ("DPIIT recognition date", "basic_dpiit_recognition_date"),
            ("Cap table", "sip_founders"),
            ("Incubator or accelerator association", "basic_incubator_details"),
            ("Research direction or prototype failure", "execution_failure"),
            ("Hardware-software integration", "execution_hwsw_integration"),
        ]),
        ("RDI Scheme", [
            ("Do you want to apply for the RDI Scheme?", "rdi_apply"),
            ("Do you have the private capital identified?", "rdi_private_capital"),
            ("Your current investors", "rdi_investors"),
            ("Total amount you are raising", "rdi_total_raise"),
            ("Valuation", "rdi_valuation"),
            ("TRL 4 innovation project under RDI", "rdi_project_file"),
        ]),
        ("Files", [
            ("Pitch deck", "sip_pitch_deck"),
            ("Signed LOIs, MoUs or POs", "sip_traction_files"),
            ("Supporting docs", "execution_milestone_files"),
            ("Patents, publications or other technical evidence", "sip_patents_files"),
            ("Cap table file", "sip_cap_table_file"),
        ]),
    ],
}


def build_sections(row: dict[str, Any], native: str) -> list[dict[str, Any]]:
    """Answers grouped as the staff views group them (review_presenter layout,
    read-only), then the answers that layout leaves out."""
    layout = TIR_SECTIONS if native == "tir" else SIP_SECTIONS
    covered = {col for _, _, qs in layout for _, col in qs}
    groups = [(title, qs) for _, title, qs in layout]
    groups += [(title, [q for q in qs if q[1] not in covered]) for title, qs in _EXTRA_SECTIONS[native]]
    sections = []
    for title, questions in groups:
        items = _items(row, questions)
        if items:
            sections.append({"title": title, "items": items})
    return sections


@router.get("/applications/{track}/{application_id}", dependencies=[Depends(_rl)])
async def application_view(
    track: Literal["tir", "sip"],
    application_id: str,
    current_user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """`track` may be the native or the effective track; both tables are tried."""
    other = "sip" if track == "tir" else "tir"
    row = _load_row(track, application_id) or _load_row(other, application_id)
    if row is None or row.get("user_id") != current_user["user_id"] or row.get("status") == "draft":
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Application not found.")
    native = row["_native"]
    key = (row["id"], native)
    decision = _latest_decisions([row["id"]]).get(key)
    summary = _summary(row, _project_names([row["id"]]).get(key), decision)
    return {
        "application": summary,
        "sections": build_sections(row, native),
        "decision": {
            "status_label": summary["status_label"],
            "decided_at": summary["decided_at"],
            "applicant_feedback": (decision or {}).get("applicant_feedback") or None,
        },
    }
