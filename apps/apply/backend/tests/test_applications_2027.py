"""Applications 2027: cohort intake, re-apply gate, submit rules, RDI, applicant
overview, CV parse preview, RDI document upload and admin overrides.

Supabase is an in-memory FakeSupabase (plus stamp_submission RPC and a storage
double); the cohort world comes from the conftest autouse fixture unless a test
overrides `cohorts.list_cohorts`.
"""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from app.config import settings
from app.deps import get_current_user
from app.main import app as fastapi_app
from app.models.application import ApplicationRead
from app.models.sip_application import SipApplicationRead, SipApplicationUpdate
from app.routers import applicant as applicant_mod
from app.routers import applications as apps_mod
from app.routers import auth as auth_mod
from app.routers import rdi_project_file as rdi_mod
from app.routers import reapply_overrides as overrides_mod
from app.routers import resume as resume_mod
from app.routers import sip_applications as sip_mod
from app.services import audit as audit_mod
from app.services import cohorts, reapply
from app.services import submission_rules as rules
from app.utils.rate_limit import reset_buckets_for_tests
from pydantic import ValidationError

from tests.fixtures.fake_supabase import FakeSupabase

UID = "00000000-0000-0000-0000-0000000000aa"
OTHER = "00000000-0000-0000-0000-0000000000bb"
R_TIR = "00000000-0000-0000-0000-00000000a001"
R_SIP = "00000000-0000-0000-0000-00000000a002"
LONG = " ".join(["word"] * 90)  # 90 words, 449 characters
TEAM_NO = rules.TEAM_NO
TEAM_YES = rules.TEAM_YES


# ─── Fakes / fixtures ────────────────────────────────────────────────

class _Storage:
    def __init__(self):
        self.objects: dict[str, int] = {}  # path -> size
        self.removed: list[str] = []

    def from_(self, _bucket):
        return self

    def create_signed_upload_url(self, path):
        return {"signed_url": f"/storage/v1/upload/sign/{path}?token=t", "token": "t"}

    def list(self, folder, options=None):
        name = (options or {}).get("search")
        return [{"name": p.rsplit("/", 1)[1], "metadata": {"size": s}}
                for p, s in self.objects.items()
                if p.rsplit("/", 1)[0] == folder and (not name or p.endswith("/" + name))]

    def remove(self, paths):
        self.removed.extend(paths)
        for p in paths:
            self.objects.pop(p, None)


class Fake(FakeSupabase):
    def __init__(self, tables=None):
        super().__init__(tables)
        self.rpcs: list[tuple[str, dict]] = []
        self.storage = _Storage()

    def table(self, name):
        q = super().table(name)
        if name.endswith("_applications"):  # DB column defaults on insert
            insert = q.insert
            q.insert = lambda payload: insert({"status": "draft", "completion_pct": 0,
                                               "created_at": _now(), "updated_at": _now(), **payload})
        return q

    def rpc(self, name, params=None):
        self.rpcs.append((name, params))
        seq = 27340 if params["p_track"] == "tir" else 27001
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=seq))


@pytest.fixture
def fake(monkeypatch):
    f = Fake({"tir_applications": [], "sip_applications": [], "reapply_overrides": [],
              "tir_resume_uploads": [{"id": R_TIR, "user_id": UID}],
              "sip_resume_uploads": [{"id": R_SIP, "user_id": UID}],
              "audit_logs": [], "audit_log_v2": [], "ai_screening": [], "admin_decisions": [],
              "profiles": [{"id": UID, "email": "me@example.com"}]})
    for mod in (apps_mod, sip_mod, reapply, applicant_mod, rdi_mod, overrides_mod, audit_mod):
        monkeypatch.setattr(mod, "get_admin_client", lambda: f)
    monkeypatch.setattr(apps_mod, "_send_submission_email", lambda **k: None)
    monkeypatch.setattr(sip_mod, "_send_submission_email", lambda **k: None)
    monkeypatch.setattr(apps_mod.sqs_publisher, "publish", lambda *a, **k: None)
    reset_buckets_for_tests()
    yield f
    reset_buckets_for_tests()


@pytest.fixture
def as_user():
    def _set(user_id=UID, roles=("applicant",)):
        fastapi_app.dependency_overrides[get_current_user] = lambda: {
            "user_id": user_id, "email": "me@example.com", "roles": list(roles)}
    _set()
    yield _set
    fastapi_app.dependency_overrides.clear()


def _cohort(year=2027, state="open", tir=True, sip=True, next_on=None):
    return cohorts.Cohort(year=year, state=state, tir_open=tir, sip_open=sip, next_opens_on=next_on)


def _ago(days: int) -> str:
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


def _now() -> str:
    return datetime.now(UTC).isoformat()


def tir_row(**over) -> dict:
    row = {
        "id": str(uuid4()), "user_id": UID, "status": "draft", "completion_pct": 0,
        "created_at": _now(), "updated_at": _now(), "submitted_at": None,
        "resume_file_id": R_TIR, "linkedin_url": None, "github_url": None,
        "basic_full_name": "Arun Kumar", "basic_phone": "+91 98765 43210",
        "basic_email": "arun@example.com", "basic_org": "IISc", "basic_degree": "PhD",
        "basic_has_team": TEAM_NO, "basic_teammates": [],
        "basic_incubator_association": "No", "basic_incubator_details": None,
        "basic_hear_about": "Search engine",
        "problem_describe": LONG, "problem_defined": "Yes",
        "solution_describe": LONG, "solution_core_tech": LONG,
        "solution_stage": "Prototype built", "execution_will_break": LONG,
        "execution_milestone": LONG, "execution_infrastructure": LONG,
        "declaration_truthful": True, "declaration_ref_checks": True, "declaration_terms": True,
    }
    row.update(over)
    return row


def sip_row(**over) -> dict:
    row = {
        "id": str(uuid4()), "user_id": UID, "status": "draft", "completion_pct": 0,
        "created_at": _now(), "updated_at": _now(), "submitted_at": None,
        "resume_file_id": R_SIP, "linkedin_url": "https://www.linkedin.com/in/arun", "github_url": None,
        "basic_full_name": "Arun Kumar", "basic_phone": "+91 98765 43210",
        "basic_email": "arun@example.com", "basic_degree": "PhD",
        "basic_has_team": TEAM_NO, "basic_teammates": [], "basic_org": "Acme Pvt Ltd",
        "sip_incorporated": rules.INCORPORATED_YES, "sip_trl": "TRL 4 — lab-validated prototype",
        "basic_dpiit_registered": "Yes — DPIIT recognised",
        "basic_dpiit_recognition_number": "DIPP1", "basic_dpiit_recognition_date": "2025-01-01",
        "sip_founders": [{"name": "A", "share": 60, "type": "Founder"},
                         {"name": "B", "share": "40", "type": "Co-founder"}],
        "basic_incubator_association": "No", "basic_incubator_details": None,
        "problem_describe": LONG, "solution_describe": LONG, "solution_core_tech": LONG,
        "sip_traction": "Pre-revenue — building toward our first pilot", "sip_traction_details": LONG,
        "execution_will_break": LONG, "execution_milestone": LONG, "execution_infrastructure": LONG,
        "rdi_apply": "No", "rdi_private_capital": None, "rdi_investors": [],
        "rdi_total_raise": None, "rdi_valuation": None, "rdi_project_file": None,
        "sip_pitch_deck": {"path": f"{UID}/pitch-deck/x.pdf", "name": "deck.pdf"},
        "declaration_truthful": True, "declaration_ref_checks": True, "declaration_terms": True,
    }
    row.update(over)
    return row


def rdi_yes(**over) -> dict:
    return sip_row(**{
        "rdi_apply": "Yes", "rdi_private_capital": "Yes",
        "rdi_investors": [{"name": "Fund", "amount_inr": 5000000, "mode": "Equity"}],
        "rdi_total_raise": 50000000, "rdi_valuation": 400000000,
        "rdi_project_file": {"path": f"{UID}/rdi/f.pdf", "name": "project.pdf"},
        **over,
    })


# ─── Intake follows cohorts (+ kill switch) ──────────────────────────

def test_no_open_cohort_blocks_new_drafts_both_tracks(client, fake, as_user, monkeypatch):
    monkeypatch.setattr(cohorts, "list_cohorts", lambda: [_cohort(state="closed", tir=False, sip=False)])
    assert client.get("/applications/me").json()["error"]["code"] == "tir_submissions_closed"
    assert client.get("/sip-applications/me").json()["error"]["code"] == "sip_submissions_closed"
    assert fake.tables["tir_applications"] == fake.tables["sip_applications"] == []


def test_kill_switch_overrides_open_cohort(client, fake, as_user, monkeypatch):
    monkeypatch.setattr(settings, "tir_submissions_closed", True)
    res = client.get("/applications/me")
    assert res.status_code == 403 and res.json()["error"]["code"] == "tir_submissions_closed"
    assert client.get("/sip-applications/me").status_code == 200  # VIP unaffected


def test_new_draft_carries_intake_year(client, fake, as_user):
    res = client.get("/sip-applications/me")
    assert res.status_code == 200, res.text
    assert fake.tables["sip_applications"][0]["cohort_year"] == 2027
    assert res.json()["cohort_year"] == 2027 and res.json()["display_id"] is None


def test_signup_options_shape(client, monkeypatch):
    monkeypatch.setattr(cohorts, "list_cohorts", lambda: [
        _cohort(year=2027, state="closed", tir=False, sip=False, next_on=date(2099, 1, 15)),
        _cohort(year=2026, state="in_review", tir=False, sip=False),
    ])
    monkeypatch.setattr(settings, "feature_rdi", False)
    assert client.get("/auth/signup-options").json() == {
        "tir_open": False, "sip_open": False, "cohort_year": None,
        "next_opens_on": "2099-01-15", "reapply_cooldown_months": 4,
        "features": {"rdi": False, "reapply_gate": True},
    }


def test_request_otp_uses_cohort_intake(client, monkeypatch):
    anon = MagicMock()
    monkeypatch.setattr(auth_mod, "get_anon_client", lambda: anon)
    monkeypatch.setattr(cohorts, "list_cohorts", lambda: [_cohort(tir=True, sip=False)])
    reset_buckets_for_tests()
    client.post("/auth/request-otp", json={"email": "a@example.com", "track": "sip"})
    assert anon.auth.sign_in_with_otp.call_args[0][0]["options"]["should_create_user"] is False
    client.post("/auth/request-otp", json={"email": "b@example.com", "track": "tir"})
    assert anon.auth.sign_in_with_otp.call_args[0][0]["options"]["should_create_user"] is True


# ─── Re-apply gate rules (pure) ──────────────────────────────────────

def _hist(native, status, submitted_at, moved=None):
    return {"id": str(uuid4()), "_native": native, "status": status,
            "submitted_at": submitted_at, "created_at": submitted_at, "moved_to_track": moved}


def test_cooldown_boundary_in_calendar_months():
    h = [_hist("tir", "rejected", "2026-10-02T06:00:00+00:00")]
    locked = reapply.evaluate("tir", h, [], today=date(2027, 2, 1))
    assert (locked.eligible, locked.reason, locked.next_eligible_at) == (False, "cooldown", date(2027, 2, 2))
    assert reapply.evaluate("tir", h, [], today=date(2027, 2, 2)).eligible is True


def test_cooldown_uses_indian_date_and_clamps_month_end():
    # 2026-10-01 20:00 UTC is already 2 Oct in India.
    h = [_hist("tir", "withdrawn", "2026-10-01T20:00:00+00:00")]
    assert reapply.evaluate("tir", h, [], today=date(2027, 2, 1)).next_eligible_at == date(2027, 2, 2)
    assert reapply.add_months(date(2026, 10, 31), 4) == date(2027, 2, 28)


def test_active_and_selected_block_without_date():
    active = reapply.evaluate("sip", [_hist("sip", "under_review", "2025-01-01T00:00:00+00:00")], [])
    assert (active.eligible, active.reason, active.next_eligible_at) == (False, "active", None)
    sel = reapply.evaluate("sip", [_hist("sip", "onboarded", "2024-01-01T00:00:00+00:00")], [])
    assert (sel.eligible, sel.reason) == (False, "selected")
    jury = reapply.evaluate("tir", [_hist("tir", "jury_review", "2024-01-01T00:00:00+00:00")], [])
    assert (jury.eligible, jury.reason) == (False, "active")


def test_rejected_after_cooldown_can_reapply():
    e = reapply.evaluate("tir", [_hist("tir", "rejected", "2025-01-10T00:00:00+00:00")], [],
                         today=date(2027, 1, 1))
    assert e.eligible is True and e.last_submitted_at.startswith("2025-01-10")


def test_programmes_are_independent_and_follow_effective_track():
    history = [
        _hist("tir", "under_review", "2026-12-01T00:00:00+00:00"),
        # A VIP application moved to TIR counts for TIR, not VIP.
        _hist("sip", "rejected", "2026-12-20T00:00:00+00:00", moved="tir"),
    ]
    assert reapply.evaluate("sip", history, [], today=date(2027, 1, 5)).eligible is True
    assert reapply.evaluate("tir", history, [], today=date(2027, 1, 5)).reason == "active"


def test_override_lifts_block_and_gate_feature_off(monkeypatch):
    h = [_hist("sip", "rejected", "2026-12-20T00:00:00+00:00")]
    e = reapply.evaluate("sip", h, [{"id": "ov1", "track": "sip"}], today=date(2027, 1, 5))
    assert (e.eligible, e.override, e.override_id) == (True, True, "ov1")
    assert reapply.evaluate("sip", h, [{"id": "ov2", "track": "tir"}], today=date(2027, 1, 5)).eligible is False
    monkeypatch.setattr(settings, "feature_reapply_gate", False)
    assert reapply.evaluate("sip", h, [], today=date(2027, 1, 5)).eligible is True


# ─── Gate through the routers ────────────────────────────────────────

def test_locked_blocks_new_draft_with_detail(client, fake, as_user):
    fake.tables["tir_applications"].append(tir_row(status="rejected", submitted_at=_ago(30)))
    res = client.get("/applications/me")
    assert res.status_code == 403
    detail = res.json()["detail"]
    assert detail["code"] == "reapply_locked" and detail["reason"] == "cooldown"
    assert detail["next_eligible_at"] and "apply again from" in detail["message"]
    assert len(fake.tables["tir_applications"]) == 1  # no draft created
    # PATCH without a draft is refused the same way.
    assert client.patch("/applications/me", json={"basic_org": "X"}).json()["detail"]["code"] == "reapply_locked"
    # VIP is independent.
    assert client.get("/sip-applications/me").status_code == 200


def test_existing_draft_returned_but_submit_refused_while_locked(client, fake, as_user):
    draft = sip_row()
    fake.tables["sip_applications"] += [sip_row(status="submitted", submitted_at=_ago(10)), draft]
    assert client.get("/sip-applications/me").json()["id"] == draft["id"]
    res = client.post("/sip-applications/me/submit")
    assert res.status_code == 403 and res.json()["detail"]["reason"] == "active"
    assert fake.rpcs == [] and fake.row("sip_applications", draft["id"])["status"] == "draft"


def test_override_consumed_on_submit(client, fake, as_user):
    draft = tir_row()
    fake.tables["tir_applications"] += [tir_row(status="withdrawn", submitted_at=_ago(20)), draft]
    fake.tables["reapply_overrides"].append({"id": "ov1", "user_id": UID, "track": "tir", "used_at": None})
    res = client.post("/applications/me/submit")
    assert res.status_code == 200, res.text
    ov = fake.row("reapply_overrides", "ov1")
    assert ov["used_at"] and ov["used_application_id"] == draft["id"]


# ─── Submit ──────────────────────────────────────────────────────────

def test_tir_submit_success_stamps_intake_year(client, fake, as_user):
    draft = tir_row()
    fake.tables["tir_applications"].append(draft)
    res = client.post("/applications/me/submit")
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["display_id"], body["cohort_year"]) == ("TIR-27340", 2027)
    assert fake.rpcs == [("stamp_submission", {"p_track": "tir", "p_id": draft["id"], "p_year": 2027})]
    assert fake.row("tir_applications", draft["id"])["status"] == "submitted"


def test_vip_rdi_submit_success(client, fake, as_user):
    draft = rdi_yes()
    fake.tables["sip_applications"].append(draft)
    res = client.post("/sip-applications/me/submit")
    assert res.status_code == 200, res.text
    assert res.json()["display_id"] == "SIP-27001"
    assert fake.rpcs[0][1] == {"p_track": "sip", "p_id": draft["id"], "p_year": 2027}


def test_submit_422_field_map_and_orphan_cv(client, fake, as_user):
    fake.tables["tir_applications"].append(tir_row(
        resume_file_id="00000000-0000-0000-0000-00000000dead", problem_describe="too short",
        basic_incubator_association="Yes", basic_incubator_details=None,
    ))
    res = client.post("/applications/me/submit")
    assert res.status_code == 422
    fields = res.json()["detail"]["fields"]
    assert set(fields) == {"resume_file_id", "problem_describe", "basic_incubator_details"}
    assert "80 words" in fields["problem_describe"]
    assert fake.rpcs == []


def test_submit_clears_hidden_answers(client, fake, as_user):
    draft = sip_row(
        basic_has_team=TEAM_NO, basic_teammates=[{"fullName": "x"}],
        basic_incubator_details="stale", sip_incorporated=rules.INCORPORATED_NO,
        rdi_apply="No", rdi_private_capital="Yes", rdi_total_raise=5, rdi_valuation=9,
        rdi_investors=[{"name": "F", "amount_inr": 1, "mode": "Debt"}],
        rdi_project_file={"path": "p", "name": "n"},
    )
    fake.tables["sip_applications"].append(draft)
    assert client.post("/sip-applications/me/submit").status_code == 200
    saved = fake.row("sip_applications", draft["id"])
    assert saved["basic_teammates"] == [] and saved["basic_incubator_details"] is None
    assert saved["sip_trl"] is None and saved["basic_dpiit_registered"] is None
    assert saved["basic_dpiit_recognition_number"] is None and saved["basic_dpiit_recognition_date"] is None
    assert (saved["rdi_private_capital"], saved["rdi_investors"], saved["rdi_total_raise"],
            saved["rdi_valuation"], saved["rdi_project_file"]) == (None, [], None, None, None)


def test_tir_still_exploring_hides_hurdles():
    row = tir_row(solution_stage="Still exploring", execution_will_break="old answer")
    assert rules.hidden_answer_patch("tir", row) == {"execution_will_break": None}
    errors, _ = rules.validate("tir", {**row, "execution_will_break": None})
    assert errors == {}
    errors, _ = rules.validate("tir", tir_row(execution_will_break=None))
    assert "execution_will_break" in errors


def test_text_caps_and_word_minimums():
    errors, _ = rules.validate("tir", tir_row(
        solution_contrarian_insight="x" * 1501,
        execution_infrastructure=" ".join(["w"] * 24),
        execution_milestone="word " * 401,  # 2005 chars
    ))
    assert "1,500 characters" in errors["solution_contrarian_insight"]
    assert "25 words" in errors["execution_infrastructure"]
    assert "2,000 characters" in errors["execution_milestone"]
    ok, _ = rules.validate("tir", tir_row(execution_infrastructure=" ".join(["w"] * 25)))
    assert ok == {}


def test_profile_links_and_cv():
    errors, _ = rules.validate("sip", sip_row(linkedin_url=None, resume_file_id=None))
    assert {"linkedin_url", "resume_file_id"} <= set(errors)
    errors, _ = rules.validate("sip", sip_row(linkedin_url="https://twitter.com/x", github_url="gitlab.com/x"))
    assert set(errors) == {"linkedin_url", "github_url"}
    assert rules.validate("tir", tir_row(linkedin_url=None))[0] == {}  # optional for TIR


def test_teammates_one_to_three_complete():
    m = {"fullName": "A", "phone": "1", "org": "O", "email": "a@x.io"}
    base = {"basic_has_team": TEAM_YES}
    assert "basic_teammates" in rules.validate("tir", tir_row(**base, basic_teammates=[]))[0]
    assert "basic_teammates" in rules.validate("tir", tir_row(**base, basic_teammates=[m, {"fullName": "B"}]))[0]
    assert "basic_teammates" in rules.validate("tir", tir_row(**base, basic_teammates=[m] * 4))[0]
    assert rules.validate("tir", tir_row(**base, basic_teammates=[m, {"fullName": ""}]))[0] == {}


def test_cap_table_rules():
    def check(lines):
        return rules.validate("sip", sip_row(sip_founders=lines))

    errors, warnings = check([{"name": "A", "share": 90, "type": "Founder"}])
    assert errors == {} and "90%" in warnings["sip_founders"]
    assert "more than 100" in check([{"name": "A", "share": 70, "type": "Founder"},
                                     {"name": "B", "share": 31, "type": "Investor"}])[0]["sip_founders"]
    assert "sip_founders" in check([{"name": "A", "share": 100, "type": "Boss"}])[0]
    assert "sip_founders" in check([{"name": "A", "share": 0, "type": "Founder"}])[0]
    assert "sip_founders" in check([{"name": f"S{i}", "share": 5, "type": "Other"} for i in range(13)])[0]
    assert "sip_founders" in check([])[0]


def test_rdi_rules():
    assert rules.validate("sip", rdi_yes())[0] == {}
    errors, _ = rules.validate("sip", rdi_yes(rdi_investors=[], rdi_project_file=None,
                                              rdi_total_raise=0, rdi_valuation=None))
    assert set(errors) == {"rdi_investors", "rdi_project_file", "rdi_total_raise", "rdi_valuation"}
    bad_line = [{"name": "F", "amount_inr": 100, "mode": "Grant"}]
    assert "rdi_investors" in rules.validate("sip", rdi_yes(rdi_investors=bad_line))[0]
    # No private capital: investors not asked (and cleared on submit).
    row = rdi_yes(rdi_private_capital="No")
    assert rules.validate("sip", {**row, **rules.hidden_answer_patch("sip", row)})[0] == {}
    assert rules.hidden_answer_patch("sip", row) == {"rdi_investors": []}
    assert "rdi_apply" in rules.validate("sip", sip_row(rdi_apply=None))[0]


def test_rdi_not_required_when_feature_off(monkeypatch):
    monkeypatch.setattr(settings, "feature_rdi", False)
    assert rules.validate("sip", sip_row(rdi_apply=None))[0] == {}


def test_dpiit_number_and_date_only_when_recognised():
    errors, _ = rules.validate("sip", sip_row(basic_dpiit_recognition_number=None))
    assert "basic_dpiit_recognition_number" in errors
    row = sip_row(basic_dpiit_registered="Not yet")
    assert set(rules.hidden_answer_patch("sip", row)) == {
        "basic_dpiit_recognition_number", "basic_dpiit_recognition_date"}
    # Legacy 'Yes' literal still counts as recognised.
    legacy = sip_row(basic_dpiit_registered="Yes — we're DPIIT recognised")
    assert rules.hidden_answer_patch("sip", legacy) == {}


# ─── PATCH: RDI answers ──────────────────────────────────────────────

def test_patch_normalises_rdi_money_and_investors(client, fake, as_user):
    fake.tables["sip_applications"].append(sip_row())
    res = client.patch("/sip-applications/me", json={
        "rdi_apply": "Yes", "rdi_total_raise": "5,00,00,000", "rdi_valuation": " 40 00 00 000 ",
        "rdi_investors": [{"name": "Fund", "amount_inr": "50,00,000", "mode": "CCPS"},
                          {"name": "", "amount_inr": "", "mode": None}],
        "basic_dpiit_registered": "Not yet",
    })
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["rdi_total_raise"], body["rdi_valuation"]) == (50000000, 400000000)
    assert body["rdi_investors"][0] == {"name": "Fund", "amount_inr": 5000000, "mode": "CCPS"}
    assert body["is_rdi"] is True


@pytest.mark.parametrize("patch", [
    {"rdi_total_raise": "0"},
    {"rdi_valuation": "12.5 lakh"},
    {"rdi_investors": [{"name": "F", "amount_inr": "-5", "mode": "Equity"}]},
    {"rdi_investors": [{"name": "F", "amount_inr": "10", "mode": "Grant"}]},
    {"rdi_apply": "Maybe"},
    {"basic_dpiit_registered": "Yes"},
])
def test_patch_rejects_invalid_rdi(client, fake, as_user, patch):
    fake.tables["sip_applications"].append(sip_row())
    res = client.patch("/sip-applications/me", json=patch)
    assert res.status_code == 422 and res.json()["error"]["code"] == "validation_error"


def test_patch_ignores_rdi_when_feature_off(client, fake, as_user, monkeypatch):
    monkeypatch.setattr(settings, "feature_rdi", False)
    draft = sip_row(rdi_apply=None)
    fake.tables["sip_applications"].append(draft)
    res = client.patch("/sip-applications/me", json={"rdi_apply": "Yes", "basic_org": "New"})
    assert res.status_code == 200
    assert fake.row("sip_applications", draft["id"])["rdi_apply"] is None


def test_investor_list_capped():
    with pytest.raises(ValidationError):
        SipApplicationUpdate(rdi_investors=[{"name": "F"}] * 21)


# ─── Read models ─────────────────────────────────────────────────────

def test_read_models_display_id_and_is_rdi():
    base = {"id": "a", "user_id": UID, "created_at": _now(), "updated_at": _now()}
    moved = SipApplicationRead.model_validate({**base, "status": "submitted", "display_seq": 27001,
                                               "rdi_apply": "Yes", "moved_to_track": "tir", "cohort_year": 2027})
    assert (moved.display_id, moved.is_rdi, moved.moved_to_track) == ("SIP-27001", False, "tir")
    tir = ApplicationRead.model_validate({**base, "status": "draft", "display_seq": 1000004})
    assert tir.model_dump()["display_id"] is None


# ─── Applicant overview / application view ───────────────────────────

def _world(fake):
    tir_old = tir_row(status="rejected", submitted_at="2025-03-01T00:00:00+00:00", display_seq=25010,
                      cohort_year=2025, basic_org="Lab")
    vip = rdi_yes(status="under_review", submitted_at=_ago(5), display_seq=27002, cohort_year=2027)
    vip_draft = sip_row()
    foreign = tir_row(user_id=OTHER, status="submitted", submitted_at=_ago(1))
    fake.tables["tir_applications"] += [tir_old, foreign]
    fake.tables["sip_applications"] += [vip, vip_draft]
    fake.tables["ai_screening"].append({"application_id": vip["id"], "application_track": "sip",
                                        "project_name": "Soil AI", "score_overall": 8.1, "summary": "secret"})
    fake.tables["admin_decisions"] += [
        {"application_id": tir_old["id"], "application_track": "tir", "decision": "rejected",
         "decided_at": "2025-05-01T00:00:00+00:00", "rationale": "internal only",
         "applicant_feedback": "Strong tech; come back with a pilot."},
    ]
    return tir_old, vip, vip_draft, foreign


def test_overview(client, fake, as_user):
    tir_old, vip, vip_draft, _ = _world(fake)
    body = client.get("/applicant/overview").json()
    assert body["cooldown_months"] == 4 and body["cohort"]["year"] == 2027
    assert [a["id"] for a in body["applications"]] == [vip["id"], tir_old["id"]]
    first, second = body["applications"]
    assert (first["display_id"], first["is_rdi"], first["project_name"], first["status_label"]) == (
        "SIP-27002", True, "Soil AI", "Under review")
    assert (second["status_label"], second["has_feedback"], second["project_name"]) == ("Not selected", True, "Lab")
    assert second["decided_at"].startswith("2025-05-01")
    progs = body["programmes"]
    assert progs["tir"]["eligible"] is True and progs["tir"]["has_draft"] is False
    assert (progs["vip"]["eligible"], progs["vip"]["reason"]) == (False, "active")
    assert progs["vip"]["draft_id"] == vip_draft["id"] and progs["rdi"]["reason"] == "active"
    text = str(body)
    assert "score_overall" not in text and "secret" not in text and "internal only" not in text


def test_application_view_owner_only_and_no_internal_data(client, fake, as_user):
    tir_old, vip, vip_draft, foreign = _world(fake)
    res = client.get(f"/applicant/applications/tir/{tir_old['id']}")
    assert res.status_code == 200
    body = res.json()
    assert body["decision"] == {"status_label": "Not selected", "decided_at": "2025-05-01T00:00:00+00:00",
                                "applicant_feedback": "Strong tech; come back with a pilot."}
    assert "internal only" not in str(body)
    assert client.get(f"/applicant/applications/tir/{foreign['id']}").status_code == 404
    assert client.get(f"/applicant/applications/sip/{vip_draft['id']}").status_code == 404
    # Effective/native track mix-ups still resolve the caller's own row.
    vip_view = client.get(f"/applicant/applications/tir/{vip['id']}").json()
    rdi = next(s for s in vip_view["sections"] if s["title"] == "RDI Scheme")
    values = [i["value"] for i in rdi["items"]]
    assert "₹5,00,00,000" in values and ["Fund — ₹50,00,000 (Equity)"] in values
    assert [{"name": "project.pdf", "size": None, "mime": None}] in values
    assert "8.1" not in str(vip_view) and "secret" not in str(vip_view)


# ─── CV parse preview ────────────────────────────────────────────────

def test_parse_preview_parses_without_storing_and_rate_limits(client, monkeypatch):
    reset_buckets_for_tests()
    monkeypatch.setattr(settings, "resume_preview_per_hour", 2)
    monkeypatch.setattr(resume_mod, "get_admin_client", lambda: pytest.fail("must not touch the DB"))
    monkeypatch.setattr(resume_mod, "extract_text", lambda b, m: "Arun github.com/arunk lab")

    async def fake_parse(self, text, **k):
        return {"full_name": "Arun", "email": None, "phone": None, "linkedin_url": None,
                "location": "Bengaluru", "education": [{"degree": "B.Tech"}, {"degree": "M.Tech", "field": "AI"}],
                "work_experience": [{"company": "IISc"}], "skills": [], "ventures": [], "summary": ""}

    monkeypatch.setattr(resume_mod.OpenRouterClient, "parse_resume", fake_parse)
    pdf = ("cv.pdf", b"%PDF-1.4 hello", "application/pdf")
    res = client.post("/resume/parse-preview", files={"file": pdf})
    assert res.status_code == 200, res.text
    parsed = res.json()["parsed"]
    assert (parsed["full_name"], parsed["org"], parsed["degree"], parsed["github_url"]) == (
        "Arun", "IISc", "Master's degree", "github.com/arunk")
    assert client.post("/resume/parse-preview",
                       files={"file": ("cv.docx", b"PK", "application/msword")}).status_code == 415
    assert client.post("/resume/parse-preview", files={"file": pdf}).status_code == 429
    reset_buckets_for_tests()


def test_parse_preview_size_cap(client):
    reset_buckets_for_tests()
    big = b"%PDF" + b"0" * (5 * 1024 * 1024)
    res = client.post("/resume/parse-preview", files={"file": ("cv.pdf", big, "application/pdf")})
    assert res.status_code == 413
    reset_buckets_for_tests()


# ─── RDI project document ────────────────────────────────────────────

def test_rdi_upload_url_validates_up_front(client, fake, as_user):
    fake.tables["sip_applications"].append(sip_row())
    ok = client.post("/sip-applications/me/rdi-project-file/upload-url",
                     json={"name": "p.pdf", "size": 1000, "mime": "application/pdf"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["path"].startswith(f"{UID}/rdi/") and ok.json()["upload_url"].startswith("http")
    assert client.post("/sip-applications/me/rdi-project-file/upload-url",
                       json={"name": "p.png", "size": 10, "mime": "image/png"}).status_code == 415
    assert client.post("/sip-applications/me/rdi-project-file/upload-url",
                       json={"name": "p.pdf", "size": 10 * 1024 * 1024 + 1,
                             "mime": "application/pdf"}).status_code == 413


def test_rdi_finalize_validation_and_store(client, fake, as_user):
    draft = sip_row(rdi_project_file={"path": f"{UID}/rdi/old.pdf", "name": "old.pdf"})
    fake.tables["sip_applications"].append(draft)
    good = f"{UID}/rdi/{uuid4()}.pdf"
    body = {"path": good, "name": "project.pdf", "size": 2048, "mime": "application/pdf"}
    url = "/sip-applications/me/rdi-project-file/finalize"

    other = {**body, "path": f"{OTHER}/rdi/{uuid4()}.pdf"}
    assert client.post(url, json=other).json()["error"]["code"] == "bad_path"
    assert client.post(url, json=body).json()["error"]["code"] == "file_not_found"

    huge = f"{UID}/rdi/{uuid4()}.pdf"
    fake.storage.objects[huge] = 11 * 1024 * 1024
    assert client.post(url, json={**body, "path": huge}).status_code == 413
    assert huge in fake.storage.removed

    fake.storage.objects[good] = 4096
    res = client.post(url, json=body)
    assert res.status_code == 200, res.text
    stored = fake.row("sip_applications", draft["id"])["rdi_project_file"]
    assert (stored["path"], stored["size"], stored["name"]) == (good, 4096, "project.pdf")
    assert res.json()["rdi_project_file"]["path"] == good
    assert f"{UID}/rdi/old.pdf" in fake.storage.removed

    assert client.delete("/sip-applications/me/rdi-project-file").json()["rdi_project_file"] is None


# ─── Admin re-apply overrides ────────────────────────────────────────

def test_admin_grants_override_by_email_with_audit(client, fake, as_user):
    as_user(user_id="admin-1", roles=("admin",))
    res = client.post("/admin/platform/reapply-overrides",
                      json={"email": "ME@example.com", "track": "sip", "reason": "Jury asked for a re-pitch"})
    assert res.status_code == 201, res.text
    row = res.json()
    assert (row["user_id"], row["track"], row["granted_by"]) == (UID, "sip", "admin-1")
    audit = fake.tables["audit_log_v2"][-1]
    assert audit["action_type"] == "reapply.override" and audit["reason"] == "Jury asked for a re-pitch"
    listed = client.get(f"/admin/platform/reapply-overrides?user_id={UID}").json()
    assert [r["id"] for r in listed] == [row["id"]]
    assert client.post("/admin/platform/reapply-overrides",
                       json={"email": "nobody@example.com", "track": "tir", "reason": "valid reason"}
                       ).status_code == 404
    assert client.post("/admin/platform/reapply-overrides",
                       json={"user_id": UID, "track": "tir", "reason": "no"}).status_code == 422


def test_override_requires_decision_capability(client, fake, as_user):
    res = client.post("/admin/platform/reapply-overrides",
                      json={"user_id": UID, "track": "tir", "reason": "valid reason"})
    assert res.status_code == 403


def test_override_then_new_draft_allowed(client, fake, as_user):
    fake.tables["sip_applications"].append(sip_row(status="rejected", submitted_at=_ago(15)))
    assert client.get("/sip-applications/me").status_code == 403
    fake.tables["reapply_overrides"].append({"id": "ov9", "user_id": UID, "track": "sip", "used_at": None})
    assert client.get("/sip-applications/me").status_code == 200



def test_reviewer_default_year_falls_back_to_latest_year_with_work(monkeypatch):
    from app.routers import reviewer as reviewer_mod
    monkeypatch.setattr(settings, "feature_year_filter", True)
    monkeypatch.setattr(cohorts, "list_cohorts", lambda: [_cohort(2027), _cohort(2026, state="in_review")])
    monkeypatch.setattr(reviewer_mod.reviewer_query, "reviewer_app_keys", lambda uid: set())

    def years(counts):
        return lambda keys: {"default_year": cohorts.resolve_year(None), "years": [
            {"year": y, "counts": {"total": n, "tir": n, "vip": 0, "rdi": 0}} for y, n in counts.items()]}

    monkeypatch.setattr(reviewer_mod.cohort_stats, "cohort_years", years({2027: 0, 2026: 5}))
    assert reviewer_mod._reviewer_year(UID, None) == 2026  # open cohort empty for them
    assert reviewer_mod._reviewer_year(UID, 2027) == 2027  # explicit pick wins
    monkeypatch.setattr(reviewer_mod.cohort_stats, "cohort_years", years({2027: 1, 2026: 5}))
    assert reviewer_mod._reviewer_year(UID, None) == 2027
    monkeypatch.setattr(reviewer_mod.cohort_stats, "cohort_years", years({2027: 0, 2026: 0}))
    assert reviewer_mod._reviewer_year(UID, None) == 2027  # no work anywhere: staff default
