"""Cohort-year picker data for the staff portals.

    GET /admin/platform/cohort-years, /leadership/cohort-years,
        /reviewer/cohort-years
    → {default_year, years: [{year, state, label, counts: {total, tir, vip, rdi}}]}

Years are the application_cohorts rows plus any cohort_year an application
carries, newest first. Counts are non-draft, staff-visible applications by
EFFECTIVE track (vip = effective sip; rdi = the RDI subset of vip, not added
to total). A reviewer's counts cover only their own work (``keys``).
"""

from __future__ import annotations

import logging
from typing import Any

from ..supabase_client import get_admin_client
from . import cohorts, staff_exclusions, stats

log = logging.getLogger(__name__)

STATE_LABELS: dict[str, str] = {
    "open": "open now",
    "in_review": "in review",
    "closed": "closed",
}

_IN_CHUNK = 150


def _empty_counts() -> dict[str, int]:
    return {"total": 0, "tir": 0, "vip": 0, "rdi": 0}


def _year_rows(keys: set[tuple[str, str]] | None) -> list[dict[str, Any]]:
    """Non-draft, staff-visible app rows (stamped with native ``track``):
    every app, or only the ``(native track, id)`` pairs in ``keys``."""
    sb = get_admin_client()
    out: list[dict[str, Any]] = []
    for track in stats.TRACKS:
        cols = "id,status,moved_to_track,cohort_year" + (",rdi_apply" if track == "sip" else "")
        table = stats._track_table(track)
        try:
            if keys is None:
                data = stats._fetch_all(
                    lambda table=table, cols=cols: sb.table(table).select(cols)
                    .neq("status", "draft").order("id"))
            else:
                ids = sorted({i for t, i in keys if t == track})
                data = []
                for n in range(0, len(ids), _IN_CHUNK):
                    data += (sb.table(table).select(cols).in_("id", ids[n:n + _IN_CHUNK])
                             .execute().data) or []
        except Exception as exc:
            log.warning("cohort_stats: app fetch failed", extra={"track": track, "err": str(exc)})
            raise stats._read_failed() from exc
        for r in staff_exclusions.visible(data):
            if (r.get("status") or "draft") == "draft":
                continue
            if keys is not None and (track, r.get("id")) not in keys:
                continue
            out.append({**r, "track": track})
    return out


def count_by_year(rows: list[dict[str, Any]]) -> dict[int, dict[str, int]]:
    """Pure: {cohort_year: {total, tir, vip, rdi}} over app rows (``track`` native)."""
    counts: dict[int, dict[str, int]] = {}
    for r in rows:
        year = r.get("cohort_year")
        if year is None:
            continue
        c = counts.setdefault(int(year), _empty_counts())
        c["total"] += 1
        c["tir" if (r.get("moved_to_track") or r["track"]) == "tir" else "vip"] += 1
        if stats.is_rdi(r):
            c["rdi"] += 1
    return counts


def cohort_years(keys: set[tuple[str, str]] | None = None) -> dict[str, Any]:
    """The cohort-years payload; ``keys`` limits the counts to those apps."""
    counts = count_by_year(_year_rows(keys))
    states = {c.year: c.state for c in cohorts.list_cohorts()}
    years = sorted(set(states) | set(counts), reverse=True)
    return {
        "default_year": cohorts.resolve_year(None),
        "years": [
            {
                "year":   y,
                "state":  states.get(y, "closed"),
                "label":  STATE_LABELS.get(states.get(y, "closed"), "closed"),
                "counts": counts.get(y, _empty_counts()),
            }
            for y in years
        ],
    }
