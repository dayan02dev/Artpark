"""Staff side of the 2027 cohorts: year filter, cohort-years, RDI tagging,
detail rdi / other_applications blocks, per-year batches, applicant feedback.

Uses the WHERE-aware FakeSupabase (honours .eq/.in_) plus .neq, so the year
filter and the draft exclusion behave like PostgREST.
"""

from __future__ import annotations

import pytest
from app.config import settings
from app.deps import get_current_user
from app.main import app
from app.services import (
    admin_query,
    applications_query,
    cohort_stats,
    cohorts,
    decisions,
    review_presenter,
    reviewer_query,
    staff_exclusions,
    stats,
)
from fastapi.testclient import TestClient

from tests.fixtures.fake_supabase import FakeSupabase, _Query


class _Q(_Query):
    """FakeSupabase query that also honours .neq (drafts stay out of lists)."""

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self._neqs: list[tuple[str, object]] = []

    def neq(self, col, val):
        self._neqs.append((col, val))
        return self

    def _match(self, row) -> bool:
        return super()._match(row) and all(row.get(c) != v for c, v in self._neqs)


class _DB(FakeSupabase):
    def table(self, name: str) -> _Q:
        return _Q(self.tables, name)


def _tir(id_, year, status="submitted", user="u-x", **kw):
    return {"id": id_, "user_id": user, "status": status, "cohort_year": year,
            "display_seq": 1, "submitted_at": f"{year}-03-01T00:00:00Z",
            "basic_full_name": id_, **kw}


def _sip(id_, year, status="submitted", user="u-x", rdi=None, **kw):
    return {**_tir(id_, year, status, user, **kw), "rdi_apply": rdi}


EXCLUDED = "s27x"


def _world() -> dict:
    return {
        "tir_applications": [
            _tir("t26", 2026, user="u1"),
            _tir("t27", 2027, status="under_review", user="u2"),
            _tir("t27d", 2027, status="draft", user="u5"),
        ],
        "sip_applications": [
            _sip("s26", 2026, status="rejected", user="u1"),
            _sip("s26d", 2026, status="draft", user="u1"),
            _sip("s27r", 2027, user="u3", rdi="Yes"),
            _sip("s27n", 2027, user="u4", rdi="No"),
            # VIP+RDI app moved to TIR: counts as TIR, not RDI.
            _sip("s27m", 2027, user="u6", rdi="Yes", moved_to_track="tir"),
            _sip(EXCLUDED, 2027, user="u7", rdi="Yes"),
        ],
        "admin_decisions": [
            {"id": "d1", "application_id": "s26", "application_track": "sip",
             "gate_stage": "gate1", "decision": "rejected", "decided_at": "2026-05-01"},
            {"id": "d2", "application_id": "s27r", "application_track": "sip",
             "gate_stage": "gate1", "decision": "shortlisted", "decided_at": "2027-05-01"},
        ],
        "reviewer_assignments": [
            {"id": "as1", "application_id": "t26", "application_track": "tir",
             "reviewer_user_id": "rv1", "assigned_at": "2026-04-01"},
            {"id": "as2", "application_id": "t27", "application_track": "tir",
             "reviewer_user_id": "rv1", "assigned_at": "2027-04-01"},
            {"id": "as3", "application_id": "s27r", "application_track": "sip",
             "reviewer_user_id": "rv1", "assigned_at": "2027-04-01"},
            {"id": "as4", "application_id": "s27n", "application_track": "sip",
             "reviewer_user_id": "rv2", "assigned_at": "2027-04-01"},
        ],
        "reviews": [
            {"id": "r1", "application_id": "t26", "application_track": "tir",
             "reviewer_user_id": "rv1", "submitted_at": "2026-04-10"},
            {"id": "r2", "application_id": "t27", "application_track": "tir",
             "reviewer_user_id": "rv1", "submitted_at": "2027-04-10"},
        ],
        "batches": [
            {"id": "b26", "name": "Alpha", "cohort_year": 2026},
            {"id": "b27", "name": "Beta", "cohort_year": 2027},
        ],
    }


def _cohort(year, state):
    return cohorts.Cohort(year=year, state=state, tir_open=state == "open",
                          sip_open=state == "open", next_opens_on=None)


@pytest.fixture
def db(monkeypatch):
    fake = _DB(_world())
    from app.routers import admin_platform, leadership, reviewer
    for mod in (applications_query, stats, admin_query, reviewer_query, cohort_stats,
                decisions, admin_platform, leadership, reviewer):
        monkeypatch.setattr(mod, "get_admin_client", lambda: fake)
    monkeypatch.setattr(staff_exclusions, "STAFF_EXCLUDED_APPLICATION_IDS", frozenset({EXCLUDED}))
    monkeypatch.setattr(settings, "feature_year_filter", True)
    monkeypatch.setattr(cohorts, "list_cohorts",
                        lambda: [_cohort(2027, "open"), _cohort(2026, "in_review")])
    monkeypatch.setattr(admin_platform, "write_audit", lambda **k: None)
    yield fake
    app.dependency_overrides.clear()


def _as(roles, uid="staff-1"):
    app.dependency_overrides[get_current_user] = lambda: {
        "user_id": uid, "email": f"{uid}@x.com", "roles": roles}
    return TestClient(app)


def _ids(items, key="id"):
    return sorted(i[key] for i in items)


# ─── Default year ────────────────────────────────────────────────────────


def test_default_year_is_open_cohort_else_latest(monkeypatch):
    monkeypatch.setattr(settings, "feature_year_filter", True)
    monkeypatch.setattr(cohorts, "list_cohorts",
                        lambda: [_cohort(2027, "closed"), _cohort(2026, "open")])
    assert cohorts.resolve_year(None) == 2026
    monkeypatch.setattr(cohorts, "list_cohorts",
                        lambda: [_cohort(2027, "closed"), _cohort(2026, "in_review")])
    assert cohorts.resolve_year(None) == 2027
    assert cohorts.resolve_year(2025) == 2025


# ─── Admin pipeline ──────────────────────────────────────────────────────


def test_admin_pipeline_defaults_to_open_cohort_and_tags_rdi(db):
    body = _as(["admin"]).get("/admin/platform/applications").json()
    items = {i["id"]: i for i in body["applications"]}
    # Drafts and the staff-excluded app never show.
    assert sorted(items) == ["s27m", "s27n", "s27r", "t27"]
    assert all(i["cohort_year"] == 2027 for i in items.values())
    assert items["s27r"]["is_rdi"] is True
    assert items["s27n"]["is_rdi"] is False
    # Moved VIP→TIR keeps rdi_apply='Yes' but is no longer RDI.
    assert items["s27m"]["track"] == "tir" and items["s27m"]["is_rdi"] is False


def test_admin_pipeline_explicit_year_and_rdi_filter(db):
    c = _as(["admin"])
    assert _ids(c.get("/admin/platform/applications?year=2026").json()["applications"]) == [
        "s26", "t26"]
    rdi = c.get("/admin/platform/applications?track=rdi").json()["applications"]
    assert _ids(rdi) == ["s27r"]


def test_admin_pipeline_no_open_cohort_uses_latest(db, monkeypatch):
    monkeypatch.setattr(cohorts, "list_cohorts",
                        lambda: [_cohort(2027, "closed"), _cohort(2026, "in_review")])
    body = _as(["admin"]).get("/admin/platform/applications").json()
    assert {i["cohort_year"] for i in body["applications"]} == {2027}


def test_feature_flag_off_means_no_year_filter(db, monkeypatch):
    monkeypatch.setattr(settings, "feature_year_filter", False)
    body = _as(["admin"]).get("/admin/platform/applications?year=2026").json()
    assert _ids(body["applications"]) == ["s26", "s27m", "s27n", "s27r", "t26", "t27"]


# ─── Stats ───────────────────────────────────────────────────────────────


def test_leadership_stats_by_year_with_rdi_subset(db):
    c = _as(["leadership"])
    body = c.get("/leadership/stats").json()
    t = body["totals"]
    assert (t["apps_submitted"], t["tir_count"], t["sip_count"], t["rdi_count"]) == (4, 2, 2, 1)
    assert body["by_track"] == {"tir": 2, "sip": 2, "rdi": 1}
    by_track = body["pipeline_breakdown"]["by_track"]
    assert by_track["rdi"]["total"] == 1
    assert by_track["tir"]["total"] + by_track["sip"]["total"] == body["pipeline_breakdown"]["total"]
    assert body["funnel"]["drafted"] == 1  # the 2027 TIR draft only
    submitted = next(s for s in body["status_counts_by_track"] if s["id"] == "submitted")
    assert submitted["rdi"] == 1

    old = c.get("/leadership/stats?year=2026").json()["totals"]
    assert (old["apps_submitted"], old["tir_count"], old["sip_count"], old["rdi_count"]) == (
        2, 1, 1, 0)


def test_admin_stats_decisions_scoped_to_year(db):
    c = _as(["admin"])
    assert c.get("/admin/platform/stats?year=2026").json()["decisions"] == {"rejected": 1}
    assert c.get("/admin/platform/stats").json()["decisions"] == {"shortlisted": 1}


# ─── Leadership list ─────────────────────────────────────────────────────


def test_leadership_list_year_and_rdi(db):
    c = _as(["leadership"])
    body = c.get("/leadership/applications").json()
    assert _ids(body["applications"]) == ["s27m", "s27n", "s27r", "t27"]
    rows = {a["id"]: a for a in body["applications"]}
    assert rows["s27r"]["is_rdi"] is True and rows["s27m"]["is_rdi"] is False
    assert rows["t27"]["cohort_year"] == 2027
    assert _ids(c.get("/leadership/applications?year=2026").json()["applications"]) == [
        "s26", "t26"]
    assert _ids(c.get("/leadership/applications?track=rdi").json()["applications"]) == ["s27r"]


# ─── Reviewer ────────────────────────────────────────────────────────────


def test_reviewer_queue_and_history_by_year(db):
    c = _as(["reviewer"], uid="rv1")
    queue = c.get("/reviewer/queue").json()
    assert _ids(queue) == ["s27r", "t27"]
    assert {q["id"]: q["is_rdi"] for q in queue} == {"s27r": True, "t27": False}
    assert _ids(c.get("/reviewer/queue?year=2026").json()) == ["t26"]

    hist = c.get("/reviewer/history").json()
    assert [r["appId"] for r in hist["rows"]] == ["t27"]
    assert hist["rows"][0]["cohort_year"] == 2027
    assert hist["stats"]["total"] == 1
    assert [r["appId"] for r in c.get("/reviewer/history?year=2026").json()["rows"]] == ["t26"]


def test_reviewer_inbox_by_year(db):
    c = _as(["reviewer"], uid="rv1")
    got = c.get("/reviewer/assignments?year=2026").json()["assignments"]
    assert [a["application_id"] for a in got] == ["t26"]


# ─── Cohort years ────────────────────────────────────────────────────────


def test_cohort_years_counts(db):
    for path, roles in (("/admin/platform/cohort-years", ["admin"]),
                        ("/leadership/cohort-years", ["leadership"])):
        body = _as(roles).get(path).json()
        assert body["default_year"] == 2027
        assert [(y["year"], y["state"], y["label"]) for y in body["years"]] == [
            (2027, "open", "open now"), (2026, "in_review", "in review")]
        assert body["years"][0]["counts"] == {"total": 4, "tir": 2, "vip": 2, "rdi": 1}
        assert body["years"][1]["counts"] == {"total": 2, "tir": 1, "vip": 1, "rdi": 0}


def test_reviewer_cohort_years_counts_own_work_only(db):
    body = _as(["reviewer"], uid="rv1").get("/reviewer/cohort-years").json()
    counts = {y["year"]: y["counts"] for y in body["years"]}
    assert counts[2027] == {"total": 2, "tir": 1, "vip": 1, "rdi": 1}
    assert counts[2026] == {"total": 1, "tir": 1, "vip": 0, "rdi": 0}


# ─── Detail blocks ───────────────────────────────────────────────────────


def test_rdi_block_math():
    row = {"rdi_apply": "Yes", "rdi_private_capital": "Yes",
           "rdi_investors": [{"name": "A", "amount_inr": 10_000_000, "mode": "CCPS"},
                             {"name": "B", "amount_inr": 5_000_000, "mode": "Equity"}],
           "rdi_total_raise": 50_000_000, "rdi_valuation": 400_000_000,
           "rdi_project_file": {"path": "u/rdi/x.pdf", "name": "plan.pdf", "size": 10,
                                "mime": "application/pdf"}}
    ai = {"rdi_extraction": {"amount_asked_inr": 20_000_000},
          "rdi_flags": [{"code": "trl_below_4", "message": "m"}]}
    block = applications_query.rdi_block("sip", row, ai)
    assert block["committed_total"] == 15_000_000
    assert block["uncovered_inr"] == 15_000_000
    assert block["project_file"]["path"] == "u/rdi/x.pdf"
    assert block["flags"] == [{"code": "trl_below_4", "message": "m"}]
    # Amount asked unknown (no extraction yet) → uncovered unknown.
    assert applications_query.rdi_block("sip", row, None)["uncovered_inr"] is None
    assert applications_query.rdi_block("sip", {"rdi_apply": None}, ai) is None
    assert applications_query.rdi_block("tir", row, ai) is None


def test_admin_detail_other_applications_and_rdi(db):
    c = _as(["admin"])
    body = c.get("/admin/platform/applications/tir/t26").json()
    assert body["cohort_year"] == 2026 and body["is_rdi"] is False and body["rdi"] is None
    # Same user's other non-draft app (s26), never itself or the draft.
    assert body["other_applications"] == [{
        "track": "sip", "effective_track": "sip", "id": "s26", "display_id": "SIP-1",
        "cohort_year": 2026, "status": "rejected", "is_rdi": False}]

    rdi = c.get("/admin/platform/applications/sip/s27r").json()
    assert rdi["is_rdi"] is True and rdi["rdi"]["apply"] == "Yes"


def test_reviewer_content_carries_cohort_and_rdi(db):
    body = _as(["reviewer"], uid="rv1").get("/reviewer/applications/sip/s27r/content").json()
    assert body["is_rdi"] is True and body["cohort_year"] == 2027
    assert body["rdi"]["apply"] == "Yes"
    assert body["other_applications"] == []
    rdi = next(s for s in body["sections"] if s["title"] == "RDI Scheme")
    assert rdi["questions"][0]["answer"] == "Yes"


def test_rdi_project_file_is_on_the_signed_url_allow_list(db):
    path = "u3/rdi/plan.pdf"
    next(r for r in db.tables["sip_applications"] if r["id"] == "s27r")["rdi_project_file"] = {
        "path": path, "name": "plan.pdf"}
    assert applications_query.collect_application_file_paths(
        "sip", {"rdi_project_file": {"path": path}}) == {path: "sip-evidence-files"}
    signed: list[tuple[str, str]] = []

    class _Bucket:
        def __init__(self, name):
            self.name = name

        def create_signed_url(self, p, ttl):
            signed.append((self.name, p))
            return {"signedURL": "https://signed"}

    db.storage = type("S", (), {"from_": staticmethod(lambda b: _Bucket(b))})()
    r = _as(["leadership"]).get(f"/leadership/applications/s27r/files/signed-url?storage_path={path}")
    assert r.status_code == 200, r.text
    assert signed == [("sip-evidence-files", path)]


def test_leadership_detail_moved_app_not_rdi(db):
    body = _as(["leadership"]).get("/leadership/applications/s27m").json()
    assert body["track"] == "tir"
    assert body["is_rdi"] is False
    assert body["rdi"]["apply"] == "Yes"  # answers kept, read-only


def test_presenter_rdi_section_and_not_asked():
    new = {"cohort_year": 2027, "rdi_apply": "Yes", "rdi_private_capital": "Yes",
           "rdi_investors": [{"name": "Fund", "amount_inr": 5_000_000, "mode": "CCPS"}],
           "rdi_total_raise": 50_000_000, "rdi_project_file": {"name": "plan.pdf", "path": "p"}}
    sec = next(s for s in review_presenter.build_sections(new, "sip")
               if s["title"] == "RDI Scheme")
    answers = {q["prompt"]: q["answer"] for q in sec["questions"]}
    assert answers["Your current investors"] == "Fund — ₹50,00,000 (CCPS)"
    assert answers["Total amount you are raising (₹)"] == "₹5,00,00,000"
    assert answers["TRL 4 innovation project under RDI"] == "plan.pdf"

    old = next(s for s in review_presenter.build_sections({"cohort_year": 2026}, "sip")
               if s["title"] == "RDI Scheme")
    assert old["questions"] == [{"prompt": "Do you want to apply for the RDI Scheme?",
                                 "answer": review_presenter.NOT_ASKED, "type": "text"}]
    assert [a["kind"] for a in review_presenter.collect_attachment_paths(new, "sip")] == [
        "rdi_project"]


# ─── Batches ─────────────────────────────────────────────────────────────


def test_batches_listed_and_unique_per_year(db):
    c = _as(["admin"])
    assert [b["id"] for b in c.get("/admin/platform/batches").json()["batches"]] == ["b27"]
    assert [b["id"] for b in c.get("/admin/platform/batches?year=2026").json()["batches"]] == [
        "b26"]
    # "Alpha" exists in 2026 only → free in the default (2027) year.
    r = c.post("/admin/platform/batches", json={"name": "alpha"})
    assert r.status_code == 200, r.text
    assert r.json()["cohort_year"] == 2027
    assert c.post("/admin/platform/batches", json={"name": "Beta"}).status_code == 409
    r = c.post("/admin/platform/batches", json={"name": "Beta", "cohort_year": 2026})
    assert r.status_code == 200 and r.json()["cohort_year"] == 2026


# ─── Applicant feedback ──────────────────────────────────────────────────


def test_applicant_feedback_stored_on_decision(db, monkeypatch):
    monkeypatch.setattr(decisions.state_machine, "assert_legal_transition", lambda *a: None)
    monkeypatch.setattr(decisions.state_machine, "apply_status_change", lambda *a, **k: None)
    monkeypatch.setattr(decisions, "write_audit", lambda **k: None)
    monkeypatch.setattr(decisions.decision_email, "notify_applicant_decided", lambda *a, **k: None)
    monkeypatch.setattr(decisions.applications_query, "detach_application_from_review",
                        lambda *a, **k: {})
    c = _as(["admin"])
    r = c.post("/admin/platform/applications/tir/t27/decision",
               json={"decision": "rejected", "rationale": "weak",
                     "applicant_feedback": "  Sharpen the problem statement.  "})
    assert r.status_code == 200, r.text
    row = next(d for d in db.tables["admin_decisions"] if d["application_id"] == "t27")
    assert row["applicant_feedback"] == "Sharpen the problem statement."

    decisions.record_decision(track="sip", application_id="s27n", decision="on_hold",
                              rationale="later", decided_by="a", applicant_feedback="  ")
    row = next(d for d in db.tables["admin_decisions"] if d["application_id"] == "s27n")
    assert "applicant_feedback" not in row


# ─── Year-scoped child lists (IC documents, jury, calibration, audit) ────


def test_ic_documents_scoped_to_year(db, monkeypatch):
    from app.routers import ic_documents
    monkeypatch.setattr(ic_documents, "get_admin_client", lambda: db)
    db.tables["ic_documents"] = [
        {"id": "ic26", "application_id": "s26", "application_track": "sip",
         "superseded_at": None},
        {"id": "ic27", "application_id": "s27r", "application_track": "sip",
         "superseded_at": None},
    ]
    c = _as(["admin"])
    assert _ids(c.get("/admin/platform/ic-documents").json()["documents"]) == ["ic27"]
    assert _ids(c.get("/admin/platform/ic-documents?year=2026").json()["documents"]) == ["ic26"]


def test_jury_roster_and_juror_apps_scoped_to_year(db):
    db.tables["user_roles"] = [{"user_id": "j1", "role": "jury"}]
    db.tables["jury_assignments"] = [
        {"id": "ja1", "juror_user_id": "j1", "application_id": "s26", "application_track": "sip"},
        {"id": "ja2", "juror_user_id": "j1", "application_id": "t27", "application_track": "tir"},
        {"id": "ja3", "juror_user_id": "j1", "application_id": "s27r", "application_track": "sip"},
    ]
    db.tables["jury_selections"] = [
        {"id": "js1", "juror_user_id": "j1", "application_id": "s26", "application_track": "sip",
         "submitted_at": "2026-06-01"},
    ]
    c = _as(["admin"])
    (j,) = c.get("/admin/platform/jurors").json()["jurors"]
    assert (j["assigned"], j["picksSubmitted"]) == (2, 0)
    (j,) = c.get("/admin/platform/jurors?year=2026").json()["jurors"]
    assert (j["assigned"], j["picksSubmitted"]) == (1, 1)

    assert _ids(c.get("/admin/platform/jurors/j1/applications").json()["applications"]) == [
        "s27r", "t27"]
    old = c.get("/admin/platform/jurors/j1/applications?year=2026").json()["applications"]
    assert [(a["id"], a["picked"]) for a in old] == [("s26", True)]


def test_reviewer_calibration_scoped_to_year(db):
    db.tables["user_roles"] = [{"user_id": "rv1", "role": "reviewer"}]
    # A second 2027 review so the two years differ in count.
    db.tables["reviews"].append({"id": "r3", "application_id": "s27r", "application_track": "sip",
                                 "reviewer_user_id": "rv1", "submitted_at": "2027-04-11"})
    c = _as(["admin"])
    (rv,) = c.get("/admin/platform/analytics/reviewer-calibration").json()["reviewers"]
    assert rv["n_reviews"] == 2
    (rv,) = c.get("/admin/platform/analytics/reviewer-calibration?year=2026").json()["reviewers"]
    assert rv["n_reviews"] == 1


def test_audit_log_year_scopes_application_entries_only(db):
    db.tables["audit_log_v2"] = [
        {"id": "a1", "created_at": "2026-05-01", "action_type": "decision",
         "target_table": "sip_applications", "target_id": "s26"},
        {"id": "a2", "created_at": "2027-05-01", "action_type": "decision",
         "target_table": "tir_applications", "target_id": "t27"},
        {"id": "a3", "created_at": "2027-05-02", "action_type": "role_grant",
         "target_table": "user_roles", "target_id": "u9"},
    ]
    db.tables["application_status_log"] = [
        {"id": "l1", "changed_at": "2026-05-03", "application_id": "t26",
         "application_track": "tir", "from_status": "submitted", "to_status": "under_review"},
        {"id": "l2", "changed_at": "2027-05-03", "application_id": "s27n",
         "application_track": "sip", "from_status": "submitted", "to_status": "under_review"},
    ]
    c = _as(["admin"])
    targets = lambda q: sorted(e["target"] for e in c.get(f"/admin/platform/audit-log{q}").json()["entries"])  # noqa: E731
    assert targets("") == ["sip_applications:s27n", "tir_applications:t27", "user_roles:u9"]
    assert targets("?year=2026") == [
        "sip_applications:s26", "tir_applications:t26", "user_roles:u9"]


def test_reviewer_completed_reviews_by_year(db):
    for r in db.tables["reviews"]:
        r["locked_at"] = "2025-01-01T00:00:00Z"  # locked = lock time has passed
    c = _as(["reviewer"], uid="rv1")
    got = c.get("/reviewer/reviews?mine=true&locked=true").json()
    assert [r["application_id"] for r in got["reviews"]] == ["t27"]
    got = c.get("/reviewer/reviews?mine=true&locked=true&year=2026").json()
    assert [r["application_id"] for r in got["reviews"]] == ["t26"]
