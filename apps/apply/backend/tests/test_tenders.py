"""Tender portal API (migration 048): public listing, vendor registration and
bids, tender admin.

Behaviour under test:
  1. RBAC — tender_admin carries manage_tenders + review_vendors, vendor carries
     vendor_self, and no other role (admin included) reaches /tender-admin.
  2. Vendor registration validates GSTIN / PAN / required KYC documents and the
     upload folder, sets the password like /auth/set-password, swaps the
     auto-granted applicant role for vendor, audits and emails.
  3. KYC uploads go straight to storage; confirm sniffs the content.
  4. Bids: refused after the deadline (409 bids_closed), replaced files are
     deleted, withdrawal also closes at the deadline; unapproved vendors 403.
  5. The public list never shows drafts and orders open tenders first.
  6. Admin flow: draft with tender document → publish → public; extraction
     degrades to 200 + extraction_error when the LLM fails.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from app.deps import get_current_user
from app.main import app
from app.rbac import capabilities_for, has_capability
from app.routers import auth as auth_mod
from app.routers import tender_admin, tenders_public, vendor
from app.services import tenders as svc
from app.services.llm_service import LLMParseError
from app.utils.rate_limit import reset_buckets_for_tests

from tests.fixtures.fake_supabase import FakeSupabase

USER_ID = "11111111-1111-4111-8111-111111111111"
ADMIN_ID = "22222222-2222-4222-8222-222222222222"
TENDER_ID = "33333333-3333-4333-8333-333333333333"
VENDOR_ID = "44444444-4444-4444-8444-444444444444"
PDF = b"%PDF-1.7 test document"
PNG = b"\x89PNG\r\n\x1a\nnot really an image"


# ─── Fakes ──────────────────────────────────────────────────────

class _Bucket:
    def __init__(self, storage: _Storage, name: str):
        self._s = storage
        self._name = name

    def _url(self, path: str, ttl: int) -> str:
        return f"https://storage.example/{self._name}/{path}?exp={ttl}"

    def create_signed_upload_url(self, path):
        # storage3 really does join "…/storage/v1/" and "/object/…" like this.
        return {"signed_url": f"https://example.supabase.co/storage/v1//object/upload/sign/"
                              f"{self._name}/{path}?token=tok", "token": "tok", "path": path}

    def create_signed_url(self, path, expires_in):
        if (self._name, path) not in self._s.objects:
            raise RuntimeError("{'statusCode': 404, 'error': 'not_found', 'message': 'Object not found'}")
        return {"signedURL": self._url(path, expires_in)}

    def create_signed_urls(self, paths, expires_in):
        return [{"path": p, "signedURL": self._url(p, expires_in), "error": None} for p in paths]

    def download(self, path):
        if (self._name, path) not in self._s.objects:
            raise RuntimeError("{'statusCode': 404, 'error': 'not_found', 'message': 'Object not found'}")
        return self._s.objects[(self._name, path)]

    def remove(self, paths):
        for p in paths:
            self._s.objects.pop((self._name, p), None)
            self._s.removed.append(p)
        return []


class _Storage:
    def __init__(self):
        self.objects: dict[tuple[str, str], bytes] = {}
        self.removed: list[str] = []

    def from_(self, bucket):
        return _Bucket(self, bucket)


class FakeTenderSupabase(FakeSupabase):
    def __init__(self, tables=None):
        super().__init__(tables)
        self.storage = _Storage()
        self.auth = SimpleNamespace(admin=MagicMock(name="auth-admin"))
        self.auth.admin.get_user_by_id.return_value = SimpleNamespace(
            user=SimpleNamespace(app_metadata={"provider": "email"}))


def _probe(fake: FakeTenderSupabase, bucket: str, path: str, head_bytes: int = 8):
    data = fake.storage.objects.get((bucket, path))
    return None if data is None else (len(data), data[:head_bytes])


@pytest.fixture
def env(monkeypatch):
    fake = FakeTenderSupabase({
        "vendors": [], "tenders": [], "tender_documents": [], "tender_bids": [],
        "audit_logs": [], "tir_applications": [], "sip_applications": [],
        "user_roles": [{"user_id": USER_ID, "role": "applicant"},
                       {"user_id": ADMIN_ID, "role": "tender_admin"}],
        "profiles": [{"id": USER_ID, "email": "vendor@example.com"},
                     {"id": ADMIN_ID, "email": "nirav@artpark.in"}],
    })
    for module in (tenders_public, vendor, tender_admin):
        monkeypatch.setattr(module, "get_admin_client", lambda: fake)
    monkeypatch.setattr(svc, "probe_object",
                        lambda sb, bucket, path, head_bytes=8: _probe(fake, bucket, path, head_bytes))
    emails = MagicMock(name="email-service")
    monkeypatch.setattr(svc, "get_email_service", lambda: emails)
    reset_buckets_for_tests()
    yield SimpleNamespace(sb=fake, emails=emails)
    app.dependency_overrides.clear()
    reset_buckets_for_tests()


def _as(roles: list[str], user_id: str = USER_ID, email: str = "vendor@example.com") -> None:
    app.dependency_overrides[get_current_user] = lambda: {
        "user_id": user_id, "email": email, "roles": roles, "track": None}


def _kyc_upload(sb, kind: str, data: bytes = PDF, user_id: str = USER_ID) -> dict:
    path = f"{user_id}/kyc/{kind}-{uuid.uuid4()}.pdf"
    sb.storage.objects[("vendor-files", path)] = data
    return {"kind": kind, "path": path, "name": f"{kind}.pdf", "mime": "application/pdf",
            "size": len(data), "uploaded_at": "2026-12-18T10:00:00+00:00"}


def _vendor_body(sb, **overrides) -> dict:
    body = {
        "legal_name": "Acme Robotics Pvt Ltd", "entity_type": "private_limited",
        "gstin": "29abcde1234f1z5", "pan": "ABCDE1234F",
        "address_line": "12 MG Road", "city": "Bengaluru", "state": "Karnataka",
        "pincode": "560001", "categories": ["Robotics & automation"],
        "contact_name": "Asha Rao", "contact_email": "asha@acme.example",
        "contact_phone": "+91 98450 12345",
        "decl_not_debarred": True, "decl_no_conflict": True, "decl_truthful": True,
        "password": "Str0ng!pass",
        "documents": {k: _kyc_upload(sb, k)
                      for k in ("pan_card", "gst_certificate", "incorporation_certificate")},
    }
    body.update(overrides)
    return body


def _vendor_row(sb, status: str = "approved") -> dict:
    row = {"id": VENDOR_ID, "user_id": USER_ID, "status": status,
           "legal_name": "Acme Robotics Pvt Ltd", "contact_name": "Asha Rao",
           "contact_email": "asha@acme.example", "documents": {}}
    sb.tables["vendors"].append(row)
    return row


def _tender_row(sb, *, due: datetime | None, status: str = "published", **extra) -> dict:
    row = {"id": TENDER_ID, "slug": "gpu-servers", "title": "Supply of GPU servers",
           "kind": "tender", "category": "Equipment", "status": status, "phase": 0,
           "no_prebid": False, "published_on": "2026-12-01",
           "bid_due_at": due.isoformat() if due else None, **extra}
    sb.tables["tenders"].append(row)
    return row


def _bid_file(sb, kind: str, data: bytes = PDF) -> dict:
    path = f"{USER_ID}/bids/{TENDER_ID}/{kind}-{uuid.uuid4()}.pdf"
    sb.storage.objects[("vendor-files", path)] = data
    return {"kind": kind, "path": path, "name": f"{kind} bid.pdf"}


# ─── 1. RBAC ────────────────────────────────────────────────────

def test_tender_roles_capabilities():
    assert capabilities_for(["tender_admin"]) == {"manage_tenders", "review_vendors"}
    assert capabilities_for(["vendor"]) == {"vendor_self"}
    assert not has_capability(["admin", "leadership"], "manage_tenders")
    assert not has_capability(["vendor"], "review_vendors")
    assert not has_capability(["tender_admin"], "manage_users")


_ADMIN_ENDPOINTS = [
    ("GET", "/tender-admin/overview", None),
    ("GET", "/tender-admin/tenders", None),
    ("POST", "/tender-admin/tenders", {"title": "Supply of GPU servers"}),
    ("POST", "/tender-admin/tenders/extract", {"path": f"uploads/{uuid.uuid4()}.pdf"}),
    ("POST", "/tender-admin/uploads/upload-url", {"name": "nit.pdf", "mime": "application/pdf"}),
    ("POST", f"/tender-admin/tenders/{TENDER_ID}/publish", None),
    ("GET", f"/tender-admin/tenders/{TENDER_ID}/bids", None),
    ("GET", "/tender-admin/vendors", None),
    ("POST", f"/tender-admin/vendors/{VENDOR_ID}/approve", {}),
]


@pytest.mark.parametrize("roles", [["vendor"], ["admin", "leadership"], ["applicant"]])
@pytest.mark.parametrize("method,path,body", _ADMIN_ENDPOINTS)
def test_tender_admin_endpoints_forbid_other_roles(env, client, roles, method, path, body):
    _as(roles)
    r = client.request(method, path, json=body)
    assert r.status_code == 403, r.text
    assert r.json()["detail"]["code"] == "missing_capability"


def test_tender_admin_overview_counts(env, client):
    _vendor_row(env.sb, status="pending")
    _tender_row(env.sb, due=None, status="draft")
    _as(["tender_admin"], user_id=ADMIN_ID)
    r = client.get("/tender-admin/overview")
    assert r.status_code == 200
    body = r.json()
    assert body["tenders"]["draft"] == 1 and body["tenders"]["published"] == 0
    assert body["vendors"] == {"pending": 1, "approved": 0, "rejected": 0, "suspended": 0}
    assert body["bids_total"] == 0


# ─── 2. Registration ────────────────────────────────────────────

def test_register_rejects_bad_gstin_pan_and_missing_documents(env, client):
    _as(["applicant"])
    body = _vendor_body(env.sb, gstin="29ABCDE1234F1Z", pan="ABCDE1234", documents={})
    r = client.post("/vendor/register", json=body)
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["code"] == "invalid_vendor"
    assert detail["message"]
    for field in ("gstin", "pan", "documents.pan_card", "documents.gst_certificate",
                  "documents.incorporation_certificate"):
        assert field in detail["fields"], field
    assert env.sb.tables["vendors"] == []
    env.sb.auth.admin.update_user_by_id.assert_not_called()


@pytest.mark.parametrize("entity_type,expected", [
    ("private_limited", 422), ("sole_proprietor", 201), ("partnership", 201),
])
def test_register_incorporation_certificate_rule(env, client, entity_type, expected):
    _as(["applicant"])
    body = _vendor_body(env.sb, entity_type=entity_type)
    del body["documents"]["incorporation_certificate"]
    r = client.post("/vendor/register", json=body)
    assert r.status_code == expected, r.text
    if expected == 422:
        assert "documents.incorporation_certificate" in r.json()["detail"]["fields"]


FULL_EXTRA = {"vendor_type": "supplier_trader", "gst_registration": "regular",
              "bank_branch": "MG Road", "bank_account_type": "current",
              "msme_registered": True, "msme_category": "small", "decl_dpdp": True}


def test_vendor_extra_round_trips(env, client):
    _as(["applicant"])
    body = _vendor_body(env.sb, extra=FULL_EXTRA, msme_udyam="UDYAM-KR-03-0012345")
    body["documents"]["udyam_certificate"] = _kyc_upload(env.sb, "udyam_certificate")
    r = client.post("/vendor/register", json=body)
    assert r.status_code == 201, r.text
    vendor_id = r.json()["vendor"]["id"]
    assert r.json()["vendor"]["extra"] == FULL_EXTRA
    assert env.sb.tables["vendors"][0]["extra"] == FULL_EXTRA

    _as(["vendor"])
    assert client.get("/vendor/me").json()["vendor"]["extra"] == FULL_EXTRA
    _as(["tender_admin"], user_id=ADMIN_ID, email="nirav@artpark.in")
    assert client.get(f"/tender-admin/vendors/{vendor_id}").json()["extra"] == FULL_EXTRA
    listed = client.get("/tender-admin/vendors").json()["vendors"]
    assert listed[0]["extra"] == FULL_EXTRA


@pytest.mark.parametrize("overrides,field", [
    ({"extra": {"favourite_colour": "blue"}}, "extra"),
    ({"extra": {"vendor_type": "wholesaler"}}, "extra"),
    ({"extra": {"msme_registered": "yes"}}, "extra"),
    ({"extra": {"bank_branch": "x" * 201}}, "extra"),
    ({"extra": {"gst_registration": "regular"}, "gstin": None}, "gstin"),
    ({"extra": {"gst_registration": "not_registered"}}, "gstin"),
    ({"extra": {"msme_registered": True}}, "msme_udyam"),
    ({"entity_type": "llp_but_wrong"}, "entity_type"),
])
def test_vendor_extra_validation(env, client, overrides, field):
    _as(["applicant"])
    r = client.post("/vendor/register", json=_vendor_body(env.sb, **overrides))
    assert r.status_code == 422, r.text
    assert r.json()["detail"]["code"] == "invalid_vendor"
    assert field in r.json()["detail"]["fields"]
    assert env.sb.tables["vendors"] == []


def test_entity_type_optional_but_incorporation_certificate_required(env, client):
    _as(["applicant"])
    body = _vendor_body(env.sb)
    del body["entity_type"]
    del body["documents"]["incorporation_certificate"]
    r = client.post("/vendor/register", json=body)
    assert r.status_code == 422
    assert list(r.json()["detail"]["fields"]) == ["documents.incorporation_certificate"]

    body = _vendor_body(env.sb, extra={"gst_registration": "not_registered"}, gstin=None)
    del body["entity_type"]
    del body["documents"]["gst_certificate"]
    r = client.post("/vendor/register", json=body)
    assert r.status_code == 201, r.text
    assert r.json()["vendor"]["entity_type"] is None
    assert r.json()["vendor"]["extra"] == {"gst_registration": "not_registered"}


def test_register_rejects_documents_from_another_folder(env, client):
    _as(["applicant"])
    body = _vendor_body(env.sb)
    body["documents"]["pan_card"] = _kyc_upload(env.sb, "pan_card", user_id=ADMIN_ID)
    r = client.post("/vendor/register", json=body)
    assert r.status_code == 422
    assert "documents.pan_card" in r.json()["detail"]["fields"]


def test_register_requires_declarations_and_password(env, client):
    _as(["applicant"])
    r = client.post("/vendor/register",
                    json=_vendor_body(env.sb, decl_truthful=False, password="short"))
    assert r.status_code == 422
    fields = r.json()["detail"]["fields"]
    assert "decl_truthful" in fields and "password" in fields


def test_register_creates_pending_vendor_and_swaps_roles(env, client):
    _as(["applicant"])
    r = client.post("/vendor/register", json=_vendor_body(env.sb))
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["roles"] == ["vendor"]
    v = body["vendor"]
    assert v["status"] == "pending"
    assert v["gstin"] == "29ABCDE1234F1Z5"
    assert v["documents"]["pan_card"]["url"].startswith("https://storage.example/vendor-files/")
    assert v["documents"]["pan_card"]["size"] == len(PDF)

    # Password set like /auth/set-password: existing app_metadata kept + flag.
    uid, attrs = env.sb.auth.admin.update_user_by_id.call_args[0]
    assert uid == USER_ID
    assert attrs == {"password": "Str0ng!pass",
                     "app_metadata": {"provider": "email", "password_set": True}}

    roles = {(r["user_id"], r["role"]) for r in env.sb.tables["user_roles"]}
    assert (USER_ID, "vendor") in roles and (USER_ID, "applicant") not in roles
    assert [a["action"] for a in env.sb.tables["audit_logs"]] == ["vendor.registered"]

    received = env.emails.send_vendor_registration_received.call_args.kwargs
    assert received["to"] == ["vendor@example.com", "asha@acme.example"]
    admin_mail = env.emails.send_tender_admin_vendor_registration.call_args.kwargs
    assert admin_mail["to"] == ["nirav@artpark.in"]
    assert admin_mail["review_url"].endswith(f"/tender-admin/vendors/{v['id']}")

    again = client.post("/vendor/register", json=_vendor_body(env.sb))
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "already_registered"


def test_register_keeps_applicant_role_when_user_has_an_application(env, client):
    env.sb.tables["sip_applications"].append({"id": "app-1", "user_id": USER_ID})
    _as(["applicant"])
    r = client.post("/vendor/register", json=_vendor_body(env.sb))
    assert r.status_code == 201
    assert sorted(r.json()["roles"]) == ["applicant", "vendor"]
    assert {"user_id": USER_ID, "role": "applicant"} in env.sb.tables["user_roles"]


def test_register_weak_password_is_422_and_creates_nothing(env, client):
    env.sb.auth.admin.update_user_by_id.side_effect = Exception(
        "Password should contain at least one character of each: abc, ABC, 123, !@#")
    _as(["applicant"])
    r = client.post("/vendor/register", json=_vendor_body(env.sb))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "weak_password"
    assert env.sb.tables["vendors"] == []


def test_email_failure_does_not_fail_registration(env, client):
    env.emails.send_vendor_registration_received.side_effect = RuntimeError("resend down")
    _as(["applicant"])
    r = client.post("/vendor/register", json=_vendor_body(env.sb))
    assert r.status_code == 201
    assert len(env.sb.tables["vendors"]) == 1


def test_review_cycle_reject_resubmit_approve(env, client):
    _as(["applicant"])
    vendor_id = client.post("/vendor/register", json=_vendor_body(env.sb)).json()["vendor"]["id"]

    _as(["tender_admin"], user_id=ADMIN_ID, email="nirav@artpark.in")
    assert client.post(f"/tender-admin/vendors/{vendor_id}/reject", json={}).status_code == 422
    r = client.post(f"/tender-admin/vendors/{vendor_id}/reject",
                    json={"note": "Upload a clearer PAN card."})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    rejected = env.emails.send_vendor_rejected.call_args.kwargs
    assert rejected["reason"] == "Upload a clearer PAN card."

    _as(["vendor"])
    body = _vendor_body(env.sb)
    old_pan = env.sb.tables["vendors"][0]["documents"]["pan_card"]["path"]
    r = client.put("/vendor/me", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["vendor"]["status"] == "pending"
    assert old_pan in env.sb.storage.removed
    assert env.emails.send_tender_admin_vendor_registration.call_args.kwargs["resubmitted"] is True
    actions = [a["action"] for a in env.sb.tables["audit_logs"]]
    assert actions == ["vendor.registered", "vendor.rejected", "vendor.resubmitted"]

    _as(["tender_admin"], user_id=ADMIN_ID, email="nirav@artpark.in")
    r = client.post(f"/tender-admin/vendors/{vendor_id}/approve")
    assert r.status_code == 200 and r.json()["status"] == "approved"
    approved = env.emails.send_vendor_approved.call_args.kwargs
    assert approved["to"] == ["vendor@example.com", "asha@acme.example"]
    assert approved["signin_url"].endswith("/apply/signin")
    assert env.sb.tables["audit_logs"][-1]["action"] == "vendor.approved"

    _as(["vendor"])
    r = client.put("/vendor/me", json=_vendor_body(env.sb))
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "vendor_locked"


# ─── 3. KYC uploads ─────────────────────────────────────────────

def test_kyc_upload_url_and_confirm_sniff_the_content(env, client):
    _as(["applicant"])
    r = client.post("/vendor/me/files/upload-url",
                    json={"kind": "pan_card", "name": "pan.pdf", "mime": "application/pdf"})
    assert r.status_code == 200
    path, url = r.json()["path"], r.json()["signed_url"]
    assert path.startswith(f"{USER_ID}/kyc/pan_card-") and path.endswith(".pdf")
    assert "/storage/v1/object/upload/sign/vendor-files/" in url

    env.sb.storage.objects[("vendor-files", path)] = PNG  # a PNG renamed to .pdf
    r = client.post("/vendor/me/files/confirm", json={"kind": "pan_card", "path": path})
    assert r.status_code == 415
    assert path in env.sb.storage.removed

    env.sb.storage.objects[("vendor-files", path)] = PDF
    r = client.post("/vendor/me/files/confirm",
                    json={"kind": "pan_card", "path": path, "name": "PAN.pdf"})
    assert r.status_code == 200
    assert r.json() | {"uploaded_at": None} == {
        "kind": "pan_card", "path": path, "name": "PAN.pdf", "mime": "application/pdf",
        "size": len(PDF), "uploaded_at": None}

    other = f"{ADMIN_ID}/kyc/pan_card-{uuid.uuid4()}.pdf"
    r = client.post("/vendor/me/files/confirm", json={"kind": "pan_card", "path": other})
    assert r.status_code == 422


# ─── 4. Bids ────────────────────────────────────────────────────

def test_bid_after_deadline_is_refused(env, client):
    _vendor_row(env.sb)
    _tender_row(env.sb, due=datetime.now(UTC) - timedelta(minutes=1))
    _as(["vendor"])
    files = [_bid_file(env.sb, "technical"), _bid_file(env.sb, "financial")]

    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid", json={"files": files})
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "bids_closed"
    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid/upload-url", json={"kind": "technical"})
    assert r.status_code == 409
    assert env.sb.tables["tender_bids"] == []


def test_bid_submit_replace_and_withdraw_window(env, client):
    _vendor_row(env.sb)
    tender = _tender_row(env.sb, due=datetime.now(UTC) + timedelta(days=2))
    _as(["vendor"])
    technical, financial = _bid_file(env.sb, "technical"), _bid_file(env.sb, "financial")

    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid",
                    json={"files": [financial, technical], "quoted_amount": 1250000,
                          "note": "Delivery in six weeks."})
    assert r.status_code == 200, r.text
    bid = r.json()
    assert bid["status"] == "submitted" and bid["quoted_amount"] == 1250000
    assert [f["kind"] for f in bid["files"]] == ["technical", "financial"]
    assert all(f["url"] and f["size"] == len(PDF) for f in bid["files"])
    assert env.emails.send_vendor_bid_received.call_args.kwargs["resubmitted"] is False
    assert env.emails.send_tender_admin_new_bid.call_args.kwargs["to"] == ["nirav@artpark.in"]

    new_financial = _bid_file(env.sb, "financial")
    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid",
                    json={"files": [technical, new_financial]})
    assert r.status_code == 200
    assert len(env.sb.tables["tender_bids"]) == 1
    assert financial["path"] in env.sb.storage.removed
    assert technical["path"] not in env.sb.storage.removed
    assert env.emails.send_vendor_bid_received.call_args.kwargs["resubmitted"] is True

    tender["bid_due_at"] = (datetime.now(UTC) - timedelta(minutes=1)).isoformat()
    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid/withdraw")
    assert r.status_code == 409
    assert env.sb.tables["tender_bids"][0]["status"] == "submitted"


def test_bid_needs_technical_and_financial_pdfs(env, client):
    _vendor_row(env.sb)
    _tender_row(env.sb, due=datetime.now(UTC) + timedelta(days=2))
    _as(["vendor"])
    r = client.post(f"/vendor/tenders/{TENDER_ID}/bid",
                    json={"files": [_bid_file(env.sb, "technical")]})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "invalid_bid"


@pytest.mark.parametrize("status", ["pending", "rejected", "suspended"])
def test_unapproved_vendor_cannot_list_or_bid(env, client, status):
    _vendor_row(env.sb, status=status)
    _tender_row(env.sb, due=datetime.now(UTC) + timedelta(days=2))
    _as(["vendor"])
    r = client.get("/vendor/tenders")
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "vendor_not_approved"
    files = [_bid_file(env.sb, "technical"), _bid_file(env.sb, "financial")]
    assert client.post(f"/vendor/tenders/{TENDER_ID}/bid", json={"files": files}).status_code == 403


# ─── 5. Public listing ──────────────────────────────────────────

def test_public_list_hides_drafts_and_orders_open_tenders_first(env, client):
    now = datetime.now(UTC)
    ids = {slug: str(uuid.uuid4()) for slug in
           ("draft-one", "later", "sooner", "old-closed", "recent-cancelled")}
    for slug, status, due, published_on in (
        ("draft-one", "draft", now + timedelta(days=1), None),
        ("later", "published", now + timedelta(days=10), "2026-12-01"),
        ("sooner", "published", now + timedelta(days=2), "2026-11-01"),
        ("old-closed", "closed", now - timedelta(days=300), "2025-02-01"),
        ("recent-cancelled", "cancelled", now - timedelta(days=30), "2026-06-01"),
    ):
        env.sb.tables["tenders"].append({
            "id": ids[slug], "slug": slug, "title": slug, "kind": "tender",
            "category": "Equipment", "status": status, "phase": 0, "no_prebid": False,
            "bid_due_at": due.isoformat(), "published_on": published_on})
    stored_doc, link_doc = str(uuid.uuid4()), str(uuid.uuid4())
    env.sb.tables["tender_documents"] += [
        {"id": stored_doc, "tender_id": ids["sooner"], "label": "Tender document",
         "role": "tender", "kind": "PDF", "storage_path": "uploads/nit.pdf", "sort": 0},
        {"id": link_doc, "tender_id": ids["old-closed"], "label": "Tender document",
         "role": "tender", "kind": "Drive", "href": "https://drive.google.com/file/d/x", "sort": 0},
    ]
    env.sb.storage.objects[("tender-documents", "uploads/nit.pdf")] = PDF

    r = client.get("/public/tenders")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "public, max-age=60"
    tenders = r.json()["tenders"]
    assert [t["slug"] for t in tenders] == ["sooner", "later", "recent-cancelled", "old-closed"]
    by_slug = {t["slug"]: t for t in tenders}
    assert by_slug["sooner"]["accepting_bids"] is True
    assert by_slug["old-closed"]["accepting_bids"] is False
    assert by_slug["sooner"]["bid_due_at"].endswith("+05:30")
    doc_url = by_slug["sooner"]["documents"][0]["url"]
    assert doc_url == f"http://testserver/public/tenders/sooner/documents/{stored_doc}"
    assert by_slug["old-closed"]["documents"][0]["url"] == "https://drive.google.com/file/d/x"

    assert client.get("/public/tenders/draft-one").status_code == 404
    assert client.get("/public/tenders/sooner").json()["id"] == ids["sooner"]

    r = client.get(doc_url, follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"].startswith("https://storage.example/tender-documents/uploads/nit.pdf")
    r = client.get(f"/public/tenders/old-closed/documents/{link_doc}", follow_redirects=False)
    assert r.headers["location"] == "https://drive.google.com/file/d/x"


# ─── 6. Admin flow + extraction ─────────────────────────────────

def test_admin_drafts_publishes_and_tender_goes_public(env, client):
    _as(["tender_admin"], user_id=ADMIN_ID, email="nirav@artpark.in")
    path = f"uploads/{uuid.uuid4()}.pdf"
    env.sb.storage.objects[("tender-documents", path)] = PDF
    due = (datetime.now(svc.IST) + timedelta(days=30)).strftime("%Y-%m-%dT15:00")

    r = client.post("/tender-admin/tenders", json={"title": "Supply of GPU servers"})
    assert r.status_code == 201
    no_due = r.json()
    r = client.post(f"/tender-admin/tenders/{no_due['id']}/publish")
    assert r.status_code == 422
    assert r.json()["detail"]["problems"] == ["Attach the tender document.",
                                              "Set the bid due date and time."]

    r = client.post("/tender-admin/tenders", json={
        "title": "Supply of GPU servers", "bid_due_at": due, "emd_amount": 50000,
        "tender_document": {"path": path, "name": "NIT.pdf", "size": len(PDF)}})
    assert r.status_code == 201, r.text
    draft = r.json()
    assert draft["status"] == "draft" and draft["slug"] == "supply-of-gpu-servers-2"
    assert draft["bid_due_at"] == f"{due}:00+05:30"
    assert draft["documents"][0]["role"] == "tender"
    assert draft["documents"][0]["url"].startswith("https://storage.example/tender-documents/")
    assert client.get("/public/tenders").json()["tenders"] == []

    r = client.post(f"/tender-admin/tenders/{draft['id']}/publish")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "published"
    assert r.json()["published_on"] == svc.today_ist().isoformat()

    public = client.get("/public/tenders").json()["tenders"]
    assert [t["id"] for t in public] == [draft["id"]]
    assert public[0]["accepting_bids"] is True
    assert client.delete(f"/tender-admin/tenders/{draft['id']}").status_code == 409


class _FailingLLM:
    async def complete_json(self, *args, **kwargs):
        raise LLMParseError("openrouter returned 401: key expired")


class _CannedLLM:
    async def complete_json(self, *args, **kwargs):
        return {
            "tender_no": "ARTPARK/PUR/2026/07", "kind": "TENDER",
            "title": "Supply of robot arms", "published_on": "05/12/2026",
            "prebid_at": "20.12.2026 11:30 AM", "bid_due_at": "2026-12-28",
            "tech_open_at": "2026-12-29T11:00:00+05:30", "emd_amount": "Rs. 1,50,000/-",
            "tender_fee": "2.5 lakh", "estimated_value": 12000000,
            "contact_email": "procurement[at]artpark.in", "no_prebid": False,
            "eligibility": ["ISO 9001 certified", "Three years in robotics"],
        }


@pytest.fixture
def uploaded_nit(env, monkeypatch):
    path = f"uploads/{uuid.uuid4()}.pdf"
    env.sb.storage.objects[("tender-documents", path)] = PDF
    seen = {}

    def _extract_text(data, mime, max_chars=15000):
        seen.update(mime=mime, max_chars=max_chars)
        return "NOTICE INVITING TENDER ..."

    monkeypatch.setattr(svc, "extract_text", _extract_text)
    _as(["tender_admin"], user_id=ADMIN_ID, email="nirav@artpark.in")
    return SimpleNamespace(path=path, seen=seen)


def test_extract_degrades_to_manual_entry_when_llm_fails(env, client, uploaded_nit, monkeypatch):
    monkeypatch.setattr(svc, "OpenRouterClient", _FailingLLM)
    r = client.post("/tender-admin/tenders/extract",
                    json={"path": uploaded_nit.path, "name": "NIT.pdf"})
    assert r.status_code == 200
    body = r.json()
    assert body["fields"] == {}
    assert body["extraction_error"]
    assert body["upload"] == {"path": uploaded_nit.path, "name": "NIT.pdf", "size": len(PDF)}
    assert uploaded_nit.seen == {"mime": "application/pdf", "max_chars": 40000}


def test_extract_normalises_dates_to_ist_and_amounts_to_rupees(env, client, uploaded_nit,
                                                               monkeypatch):
    monkeypatch.setattr(svc, "OpenRouterClient", _CannedLLM)
    r = client.post("/tender-admin/tenders/extract", json={"path": uploaded_nit.path})
    assert r.status_code == 200
    fields = r.json()["fields"]
    assert r.json()["extraction_error"] is None
    assert set(fields) == set(svc.TENDER_FIELD_KEYS)
    assert fields["kind"] == "tender"
    assert fields["published_on"] == "2026-12-05"
    assert fields["prebid_at"] == "2026-12-20T11:30:00+05:30"
    assert fields["bid_due_at"] == "2026-12-28T23:59:00+05:30"
    assert fields["tech_open_at"] == "2026-12-29T11:00:00+05:30"
    assert (fields["emd_amount"], fields["tender_fee"], fields["estimated_value"]) == (
        150000, 250000, 12000000)
    assert fields["contact_email"] is None
    assert fields["eligibility"] == "- ISO 9001 certified\n- Three years in robotics"
    assert fields["summary"] is None


# ─── Auth: vendor sign-up door ──────────────────────────────────

def test_request_otp_vendor_signup_ignores_closed_intake(client, monkeypatch):
    anon = MagicMock(name="anon-client")
    monkeypatch.setattr(auth_mod, "get_anon_client", lambda: anon)
    monkeypatch.setattr(auth_mod.settings, "tir_submissions_closed", True)
    monkeypatch.setattr(auth_mod.settings, "sip_submissions_closed", True)
    auth_mod._reset_email_rate_limits()

    r = client.post("/auth/request-otp", json={"email": "vendor@example.com", "app": "vendor"})
    assert r.status_code == 200
    options = anon.auth.sign_in_with_otp.call_args[0][0]["options"]
    assert options == {"should_create_user": True, "data": {"signup_app": "vendor"}}
