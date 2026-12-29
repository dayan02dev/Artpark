"""Re-apply gate: one application per programme every N calendar months.

Programmes are TIR (`tir`) and VIP (`sip`; RDI is part of VIP). An application
counts towards the programme of its EFFECTIVE track (moved_to_track, else the
table it lives in), so a TIR application moved to VIP counts for VIP.

For a programme, a new application (draft creation, and submit) is blocked when
the applicant has, in that programme:
  * a selected application (offered / onboarded / accepted)  -> 'selected'
    (jury_review is a shortlist with the final decision pending, so it is 'active')
  * any other application still in play (not rejected / withdrawn)         -> 'active'
  * a submission less than `reapply_cooldown_months` calendar months ago,
    whatever its status (withdrawn counts too)                             -> 'cooldown'
An unused admin override (reapply_overrides) lifts the block once; it is
consumed by the submit it allowed. TIR and VIP are independent.

Dates are Indian calendar dates: submitted 2026-10-02 with a 4-month cooldown
-> eligible again from 2027-02-02 (day clamped to the month's end).
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Any

from ..config import settings
from ..supabase_client import get_admin_client
from . import cohorts

IST = timezone(timedelta(hours=5, minutes=30))

TRACKS = ("tir", "sip")
PROGRAMME_NAMES = {"tir": "TIR", "sip": "VIP"}

SELECTED_STATUSES = frozenset({"offered", "onboarded", "accepted"})
INACTIVE_STATUSES = frozenset({"rejected", "withdrawn"})

# Columns the gate needs from each application row.
HISTORY_COLUMNS = "id,status,submitted_at,created_at,moved_to_track"


@dataclass(frozen=True)
class Eligibility:
    track: str
    eligible: bool
    reason: str | None  # None | 'cooldown' | 'active' | 'selected' | 'closed'
    next_eligible_at: date | None
    last_submitted_at: str | None
    override: bool = False  # an unused override lifts a block that would apply
    override_id: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "eligible": self.eligible,
            "reason": self.reason,
            "next_eligible_at": self.next_eligible_at.isoformat() if self.next_eligible_at else None,
            "last_submitted_at": self.last_submitted_at,
            "override": self.override,
        }


def effective_track(row: dict[str, Any]) -> str:
    """moved_to_track when set, else the native table (`_native`)."""
    return row.get("moved_to_track") or row["_native"]


def add_months(d: date, months: int) -> date:
    y, m = divmod(d.month - 1 + months, 12)
    year, month = d.year + y, m + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def _parse_ts(v: Any) -> datetime | None:
    if not v:
        return None
    ts = v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


def _submitted_ts(row: dict[str, Any]) -> datetime | None:
    return _parse_ts(row.get("submitted_at")) or _parse_ts(row.get("created_at"))


def today_ist() -> date:
    return datetime.now(IST).date()


# ─── Data access ─────────────────────────────────────────────────────

def load_history(user_id: str) -> list[dict[str, Any]]:
    """Every non-draft application of the user in both tables, tagged `_native`."""
    client = get_admin_client()
    rows: list[dict[str, Any]] = []
    for native in TRACKS:
        data = (
            client.table(f"{native}_applications")
            .select(HISTORY_COLUMNS)
            .eq("user_id", user_id)
            .neq("status", "draft")
            .execute()
            .data
        ) or []
        rows.extend({**r, "_native": native} for r in data)
    return rows


def load_overrides(user_id: str) -> list[dict[str, Any]]:
    """Unused overrides for the user, oldest first."""
    return (
        get_admin_client()
        .table("reapply_overrides")
        .select("id,track,created_at")
        .eq("user_id", user_id)
        .is_("used_at", "null")
        .order("created_at")
        .execute()
        .data
    ) or []


def consume_override(override_id: str, application_id: str) -> None:
    get_admin_client().table("reapply_overrides").update({
        "used_at": datetime.now(UTC).isoformat(),
        "used_application_id": application_id,
    }).eq("id", override_id).is_("used_at", "null").execute()


# ─── Rules ───────────────────────────────────────────────────────────

def evaluate(
    track: str,
    history: list[dict[str, Any]],
    overrides: list[dict[str, Any]],
    *,
    today: date | None = None,
) -> Eligibility:
    """Pure gate decision for one programme from the user's non-draft rows."""
    if track not in TRACKS:
        raise ValueError(f"bad track {track!r}")
    mine = [r for r in history if effective_track(r) == track and r.get("status") != "draft"]
    stamps = [ts for ts in (_submitted_ts(r) for r in mine) if ts]
    last = max(stamps) if stamps else None
    last_iso = last.isoformat() if last else None

    reason: str | None = None
    next_at: date | None = None
    if settings.feature_reapply_gate:
        statuses = {r.get("status") for r in mine}
        if statuses & SELECTED_STATUSES:
            reason = "selected"
        elif statuses - INACTIVE_STATUSES:
            reason = "active"
        elif last is not None:
            candidate = add_months(last.astimezone(IST).date(), settings.reapply_cooldown_months)
            if (today or today_ist()) < candidate:
                reason, next_at = "cooldown", candidate

    if reason is None:
        return Eligibility(track, True, None, None, last_iso)
    override = next((o for o in overrides if o.get("track") == track), None)
    if override:
        return Eligibility(track, True, None, None, last_iso, override=True, override_id=override["id"])
    return Eligibility(track, False, reason, next_at, last_iso)


def check(user_id: str, track: str) -> Eligibility:
    """Load the user's history + overrides and evaluate one programme."""
    return evaluate(track, load_history(user_id), load_overrides(user_id))


def eligibility(user_id: str, track: str) -> dict[str, Any]:
    """Public shape; reason 'closed' when nothing else blocks but intake is shut."""
    e = check(user_id, track)
    if e.eligible and not cohorts.intake_open(track):
        e = Eligibility(track, False, "closed", None, e.last_submitted_at)
    return e.as_dict()


def _fmt(d: date) -> str:
    return f"{d.day} {d.strftime('%B %Y')}"


def locked_message(e: Eligibility) -> str:
    name = PROGRAMME_NAMES[e.track]
    if e.reason == "selected":
        return f"You have been selected in {name}, so you can't apply to {name} again."
    if e.reason == "active":
        return (f"You already have a {name} application in progress. You can apply again "
                "once a decision has been made on it.")
    if e.reason == "cooldown" and e.next_eligible_at:
        return (f"You can apply to {name} once every {settings.reapply_cooldown_months} months. "
                f"You can apply again from {_fmt(e.next_eligible_at)}.")
    return f"{name} applications are closed right now."


def locked_detail(e: Eligibility) -> dict[str, Any]:
    """Body of the 403 `reapply_locked` response (under `detail`)."""
    return {
        "code": "reapply_locked",
        "reason": e.reason,
        "next_eligible_at": e.next_eligible_at.isoformat() if e.next_eligible_at else None,
        "message": locked_message(e),
    }
