"""Cohort years (application_cohorts, migration 050).

One row per cohort year: state is 'open' (taking applications), 'in_review' or
'closed'. Intake for a track is open when the open cohort has <track>_open and
the TIR_/SIP_SUBMISSIONS_CLOSED kill switch is off.

Staff lists default to the open cohort, else the latest cohort year.
Cached per process for a short time; tests call clear_cache().
"""
from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Optional

from ..config import settings
from ..supabase_client import get_admin_client

_TTL_SECONDS = 30.0
_cache: dict[str, tuple[float, list["Cohort"]]] = {}


@dataclass(frozen=True)
class Cohort:
    year: int
    state: str  # open | in_review | closed
    tir_open: bool
    sip_open: bool
    next_opens_on: Optional[date]


def clear_cache() -> None:
    _cache.clear()


def _parse_date(v) -> Optional[date]:
    if not v:
        return None
    if isinstance(v, date):
        return v
    return date.fromisoformat(str(v)[:10])


def list_cohorts() -> list[Cohort]:
    """All cohorts, newest year first."""
    hit = _cache.get("all")
    if hit and time.monotonic() - hit[0] < _TTL_SECONDS:
        return hit[1]
    rows = (
        get_admin_client()
        .table("application_cohorts")
        .select("year,state,tir_open,sip_open,next_opens_on")
        .order("year", desc=True)
        .execute()
        .data
        or []
    )
    cohorts = [
        Cohort(
            year=int(r["year"]),
            state=r.get("state") or "closed",
            tir_open=bool(r.get("tir_open")),
            sip_open=bool(r.get("sip_open")),
            next_opens_on=_parse_date(r.get("next_opens_on")),
        )
        for r in rows
    ]
    _cache["all"] = (time.monotonic(), cohorts)
    return cohorts


def open_cohort() -> Optional[Cohort]:
    return next((c for c in list_cohorts() if c.state == "open"), None)


def _kill_switch(track: str) -> bool:
    return settings.tir_submissions_closed if track == "tir" else settings.sip_submissions_closed


def intake_open(track: str) -> bool:
    """True when new accounts, drafts and submissions are allowed for track."""
    if track not in ("tir", "sip"):
        raise ValueError(f"bad track {track!r}")
    if _kill_switch(track):
        return False
    c = open_cohort()
    if c is None:
        return False
    return c.tir_open if track == "tir" else c.sip_open


def intake_year() -> Optional[int]:
    """The cohort year new drafts and submissions go into (None when closed)."""
    c = open_cohort()
    return c.year if c else None


def next_opens_on() -> Optional[date]:
    """The announced next opening date, from the newest cohort that has one."""
    for c in list_cohorts():
        if c.next_opens_on and c.next_opens_on >= datetime.now(timezone.utc).date():
            return c.next_opens_on
    return None


def default_year() -> Optional[int]:
    """Staff default: the open cohort, else the latest cohort year."""
    c = open_cohort()
    if c:
        return c.year
    cohorts = list_cohorts()
    return cohorts[0].year if cohorts else None


def resolve_year(year: Optional[int]) -> Optional[int]:
    """Year a staff list should use: the requested one, else the default.

    Returns None (no year filter) when the year filter feature is off.
    """
    if not settings.feature_year_filter:
        return None
    return year if year else default_year()
