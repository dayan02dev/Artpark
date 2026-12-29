"""AI screening for the 2027 forms: serializer fields, RDI document extraction + flags,
persistence, admin re-run for VIP, and the scoring weights. Offline: fake Supabase,
fake storage, LLM calls patched."""
from __future__ import annotations

import io
import json

import pytest
from app.services.ai_pipeline import pipeline, rdi_extraction
from app.services.ai_pipeline.rdi_extraction import RdiDocument, compute_flags, load_document
from app.services.ai_pipeline.serialize import build_app_text, inr, is_rdi
from workers.ai_screener.scoring import WEIGHTS, ScoreResult, compute_overall

from tests.fixtures.fake_supabase import FakeSupabase

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
APP_ID = "22222222-2222-2222-2222-222222222222"


# ── fixtures ──────────────────────────────────────────────────────────────────
def _pdf(text: str | None = "RDI project: ask Rs 50 lakh", password: str | None = None) -> bytes:
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    w = PdfWriter()
    page = w.add_blank_page(width=300, height=300)
    if text:
        font = DictionaryObject({NameObject("/Type"): NameObject("/Font"),
                                 NameObject("/Subtype"): NameObject("/Type1"),
                                 NameObject("/BaseFont"): NameObject("/Helvetica")})
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): w._add_object(font)})})
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 20 150 Td ({text}) Tj ET".encode())
        page[NameObject("/Contents")] = w._add_object(stream)
    if password:
        w.encrypt(user_password=password, owner_password="owner", algorithm="RC4-128")
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


def _docx(text: str) -> bytes:
    import docx

    d = docx.Document()
    d.add_paragraph(text)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


class _Bucket:
    def __init__(self, blobs, name):
        self.blobs, self.name = blobs, name

    def download(self, path):
        if (self.name, path) not in self.blobs:
            raise RuntimeError("object not found")
        return self.blobs[(self.name, path)]


class _Storage:
    def __init__(self, blobs):
        self.blobs = blobs

    def from_(self, name):
        return _Bucket(self.blobs, name)


class Client(FakeSupabase):
    def __init__(self, tables=None, blobs=None):
        super().__init__(tables)
        self.storage = _Storage(blobs or {})


def _file(name="project.pdf", mime="application/pdf", size=1000, path="u1/rdi/f.pdf"):
    return {"file_uuid": "f", "path": path, "name": name, "size": size, "mime": mime,
            "uploaded_at": "2027-01-10T00:00:00Z"}


def _rdi_row(**over) -> dict:
    row = {
        "id": APP_ID, "status": "submitted", "basic_org": "Acme Robotics",
        "problem_describe": "P", "solution_describe": "S",
        "sip_incorporated": "Yes — Pvt Ltd, registered in India",
        "sip_trl": "TRL 5 — pilot-tested in a relevant environment",
        "basic_dpiit_registered": "Yes — DPIIT recognised",
        "rdi_apply": "Yes", "rdi_private_capital": "Yes",
        "rdi_investors": [{"name": "Seed Fund", "amount_inr": 3000000, "mode": "CCPS"}],
        "rdi_total_raise": 10000000, "rdi_valuation": 80000000,
        "rdi_project_file": _file(),
    }
    row.update(over)
    return row


_LLM_OK = {"amount_asked_inr": 5000000, "status_findings": "Prototype tested in two plants.",
           "funds_usage": [{"category": "Hardware", "pct": 60}, {"category": "Hiring", "pct": "40%"}],
           "project_description": "Builds an inspection robot.", "confidence": 0.8}


def _llm(monkeypatch, reply=_LLM_OK):
    calls = []

    def fake(self, messages):
        calls.append(messages)
        if isinstance(reply, Exception):
            raise reply
        return json.dumps(reply)

    monkeypatch.setattr(rdi_extraction.RdiExtractionAgent, "_call_api", fake)
    return calls


# ── serializer ────────────────────────────────────────────────────────────────
def test_serialize_vip_2027_fields():
    row = _rdi_row(
        linkedin_url="https://linkedin.com/in/fay", basic_degree="PhD",
        basic_dpiit_recognition_number="DIPP12345", basic_dpiit_recognition_date="2026-03-01",
        sip_founders=[{"name": "Fay", "percent": 60, "type": "Founder"},
                      {"name": "ESOP", "share": "10", "role": "Employee pool (ESOP)"}],
        rdi_investors=[{"name": "Seed Fund", "amount_inr": "30,00,000", "mode": "CCPS"}],
    )
    text = build_app_text(row, "sip", rdi_document_text="We ask ₹50 lakh for pilots.")
    assert "LinkedIn: https://linkedin.com/in/fay" in text
    assert "Highest technology degree of the technology lead: PhD" in text
    assert "- Fay — 60% — Founder" in text and "- ESOP — 10% — Employee pool (ESOP)" in text
    assert "DPIIT recognition number: DIPP12345" in text
    assert "DPIIT recognition date: 2026-03-01" in text
    assert "Applying for the RDI Scheme: Yes" in text
    assert "RDI private capital raised or committed: Yes" in text
    assert "- Seed Fund — ₹30,00,000 — CCPS" in text
    assert "RDI total round size: ₹1,00,00,000" in text
    assert "RDI pre-money valuation: ₹8,00,00,000" in text
    assert "We ask ₹50 lakh for pilots." in text


def test_serialize_tir_keeps_degree_label_and_ignores_rdi():
    row = {"basic_org": "Acme", "basic_degree": "PhD", "rdi_apply": "Yes", "rdi_total_raise": 5}
    text = build_app_text(row, "tir", rdi_document_text="secret doc")
    assert "Degree: PhD" in text and "technology lead" not in text
    assert "RDI" not in text and "secret doc" not in text


def test_serialize_rdi_document_truncated_and_only_for_rdi_apps():
    long = "x" * 10000
    text = build_app_text(_rdi_row(), "sip", rdi_document_text=long)
    assert "[TRUNCATED]" in text and "x" * 6001 not in text
    no = build_app_text(_rdi_row(rdi_apply="No"), "sip", rdi_document_text="doc text")
    assert "Applying for the RDI Scheme: No" in no and "doc text" not in no
    moved = _rdi_row(moved_to_track="tir")
    assert not is_rdi(moved, "sip")
    assert "RDI total round size" not in build_app_text(moved, "sip")


def test_serialize_tolerates_old_and_malformed_rows():
    old = {"basic_org": "Old Co", "basic_hear_about": "Other", "sip_cap_table_file": {"path": "x"},
           "sip_founders": [{"name": "A", "role": "CEO", "percent": 50}, "junk", {"percent": 3}],
           "basic_dpiit_registered": "No — not yet"}
    text = build_app_text(old, "sip")
    assert "Old Co" in text and "- A — 50% — CEO" in text and "No — not yet" in text
    assert "Other" not in text  # hear-about is no longer serialised
    weird = _rdi_row(rdi_investors="not a list", rdi_total_raise="n/a", rdi_valuation=None)
    assert "Applying for the RDI Scheme: Yes" in build_app_text(weird, "sip")
    assert build_app_text({}, "sip") == "No application details provided."


def test_inr_grouping():
    assert inr(5000000) == "₹50,00,000"
    assert inr(999) == "₹999"
    assert inr(-123456) == "-₹1,23,456"


# ── document loading ──────────────────────────────────────────────────────────
def test_load_pdf_and_docx():
    c = Client(blobs={("sip-evidence-files", "u1/rdi/f.pdf"): _pdf()})
    doc = load_document(c, _rdi_row())
    assert doc.error is None and "ask Rs 50 lakh" in doc.text
    c = Client(blobs={("sip-evidence-files", "u1/rdi/f.docx"): _docx("Docx project plan")})
    doc = load_document(c, _rdi_row(rdi_project_file=_file("p.docx", DOCX_MIME, path="u1/rdi/f.docx")))
    assert doc == RdiDocument("Docx project plan", None)


@pytest.mark.parametrize("file_obj, blobs, error", [
    (None, {}, rdi_extraction.ERR_MISSING),
    (_file(), {}, rdi_extraction.ERR_DOWNLOAD),
    (_file(size=11 * 1024 * 1024), {}, rdi_extraction.ERR_OVERSIZE),
    (_file("old.doc", "application/msword", path="u1/rdi/f.doc"), {}, rdi_extraction.ERR_LEGACY_DOC),
    (_file(), {("sip-evidence-files", "u1/rdi/f.pdf"): _pdf(None)}, rdi_extraction.ERR_SCANNED),
    (_file(), {("sip-evidence-files", "u1/rdi/f.pdf"): _pdf(password="pw")}, rdi_extraction.ERR_PASSWORD),
    (_file(), {("sip-evidence-files", "u1/rdi/f.pdf"): b"\0" * (10 * 1024 * 1024 + 1)},
     rdi_extraction.ERR_OVERSIZE),
    (_file(), {("sip-evidence-files", "u1/rdi/f.pdf"): b"%PDF-1.4 garbage"}, rdi_extraction.ERR_UNREADABLE),
])
def test_load_document_graceful_errors(file_obj, blobs, error):
    doc = load_document(Client(blobs=blobs), _rdi_row(rdi_project_file=file_obj))
    assert doc == RdiDocument(None, error)


def test_owner_only_encrypted_pdf_is_read():
    from pypdf import PdfReader, PdfWriter

    src = PdfReader(io.BytesIO(_pdf("Owner locked text")))
    w = PdfWriter(clone_from=src)
    w.encrypt(user_password="", owner_password="owner", algorithm="RC4-128")
    buf = io.BytesIO()
    w.write(buf)
    c = Client(blobs={("sip-evidence-files", "u1/rdi/f.pdf"): buf.getvalue()})
    assert "Owner locked text" in load_document(c, _rdi_row()).text


# ── extraction ────────────────────────────────────────────────────────────────
def test_extract_success_shape(monkeypatch):
    calls = _llm(monkeypatch)
    out = rdi_extraction.extract(APP_ID, RdiDocument("doc text", None), "form text", no_cache=True)
    assert out["amount_asked_inr"] == 5000000
    assert out["status_findings"] == "Prototype tested in two plants."
    assert out["funds_usage"] == [{"category": "Hardware", "pct": 60.0}, {"category": "Hiring", "pct": 40.0}]
    assert out["project_description"] == "Builds an inspection robot."
    assert out["confidence"] == 0.8
    assert out["source"] == "AI extraction" and out["error"] is None
    assert out["model"] == rdi_extraction.RdiExtractionAgent._MODEL and out["extracted_at"]
    user = calls[0][1]["content"]
    assert "doc text" in user and "form text" in user


def test_extract_document_error_skips_llm(monkeypatch):
    calls = _llm(monkeypatch)
    out = rdi_extraction.extract(APP_ID, RdiDocument(None, rdi_extraction.ERR_PASSWORD), "f")
    assert calls == []
    assert out["error"] == rdi_extraction.ERR_PASSWORD and out["amount_asked_inr"] is None
    assert out["funds_usage"] == [] and out["source"] == "AI extraction"


def test_extract_llm_failure_is_recorded(monkeypatch):
    _llm(monkeypatch, RuntimeError("openrouter down"))
    out = rdi_extraction.extract(APP_ID, RdiDocument("doc", None), "f", no_cache=True)
    assert out["error"] == rdi_extraction.ERR_EXTRACTION and out["amount_asked_inr"] is None


def test_extract_drops_invented_or_bad_values(monkeypatch):
    _llm(monkeypatch, {"amount_asked_inr": "50,00,000", "funds_usage": [{"category": "X", "pct": 140},
                                                                        "junk", {"pct": 5}],
                       "confidence": 0.5, "status_findings": "  "})
    out = rdi_extraction.extract(APP_ID, RdiDocument("doc", None), "f", no_cache=True)
    assert out["amount_asked_inr"] == 5000000
    assert out["funds_usage"] == [] and out["status_findings"] is None


# ── flags ─────────────────────────────────────────────────────────────────────
def _codes(row, extraction):
    return [f["code"] for f in compute_flags(row, extraction)]


def test_no_flags_for_clean_round():
    # 1 Cr round, 50 L ask, 30 L committed: 20 L uncovered.
    assert _codes(_rdi_row(), {"amount_asked_inr": 5000000}) == []


def test_flag_investors_exceed_room():
    flags = compute_flags(_rdi_row(), {"amount_asked_inr": 8000000})
    assert [f["code"] for f in flags] == ["investors_exceed_room"]
    assert "₹30,00,000" in flags[0]["message"] and "₹20,00,000" in flags[0]["message"]
    # exactly filling the room is fine
    assert _codes(_rdi_row(), {"amount_asked_inr": 7000000}) == []


def test_flag_amount_missing():
    assert _codes(_rdi_row(), {"amount_asked_inr": None, "error": "x"}) == ["amount_missing"]
    assert _codes(_rdi_row(), None) == ["amount_missing"]


def test_flag_trl_below_4():
    assert _codes(_rdi_row(sip_trl="TRL 3 or earlier — research stage"),
                  {"amount_asked_inr": 5000000}) == ["trl_below_4"]
    assert _codes(_rdi_row(sip_trl="TRL 4 — lab-validated prototype"), {"amount_asked_inr": 5000000}) == []


@pytest.mark.parametrize("dpiit, incorporated, flagged", [
    ("Not yet", "Yes — Pvt Ltd, registered in India", True),
    ("No — not yet", "Yes — Pvt Ltd, registered in India", True),
    (None, "Yes — Pvt Ltd, registered in India", True),
    (None, "Not yet — we're still pre-incorporation", False),
    ("Yes — DPIIT recognised", "Yes — Pvt Ltd, registered in India", False),
    ("Yes — we're DPIIT recognised", "Yes", False),
])
def test_flag_dpiit_not_yet(dpiit, incorporated, flagged):
    row = _rdi_row(basic_dpiit_registered=dpiit, sip_incorporated=incorporated)
    assert ("dpiit_not_yet" in _codes(row, {"amount_asked_inr": 5000000})) is flagged


# ── run + persist ─────────────────────────────────────────────────────────────
_SCORES = {"problem_impact": {"score": 8.0}, "completeness": {"score": 7.0},
           "technical_depth": {"score": 6.0}, "behavioural": {"score": 5.0},
           "commitment": {"score": 4.0}}


@pytest.fixture
def stages(monkeypatch):
    seen = {}
    monkeypatch.setattr(pipeline, "_classify", lambda text, **k: seen.setdefault("text", text) and {
        "project_name": "Acme", "industry_category_id": None, "industry_confidence": None,
        "new_industry_proposal": None})
    monkeypatch.setattr(pipeline, "_score", lambda *a, **k: (_SCORES, ""))
    monkeypatch.setattr(pipeline, "_summarize", lambda *a, **k: ("A summary.", ""))
    monkeypatch.setattr(pipeline, "_sections", lambda *a, **k: None)
    return seen


def _sip_client(row, blobs=None):
    return Client({"sip_applications": [row], "ai_screening": []}, blobs)


def test_run_rdi_app_extracts_and_persists(monkeypatch, stages):
    _llm(monkeypatch)
    c = _sip_client(_rdi_row(rdi_total_raise=7000000),
                    {("sip-evidence-files", "u1/rdi/f.pdf"): _pdf("Ask Rs 50 lakh")})
    result = pipeline.run_for_application(APP_ID, "sip", client=c, no_cache=True)
    assert "Ask Rs 50 lakh" in stages["text"]  # document text reached the scoring input
    assert result.score_overall == compute_overall(8.0, 7.0, 6.0, 5.0, 4.0)
    assert result.rdi_extraction["amount_asked_inr"] == 5000000
    # 70 L round - 50 L ask leaves 20 L; 30 L committed exceeds it.
    assert [f["code"] for f in result.rdi_flags] == ["investors_exceed_room"]
    pipeline.persist(c, APP_ID, "sip", result, advance_status=False)
    (row,) = c.tables["ai_screening"]
    assert row["rdi_extraction"]["source"] == "AI extraction"
    assert row["rdi_flags"] == result.rdi_flags
    assert row["score_overall"] == result.score_overall


def test_run_rdi_app_with_unreadable_document_still_scores(monkeypatch, stages):
    calls = _llm(monkeypatch)
    c = _sip_client(_rdi_row(rdi_project_file=_file("old.doc", "application/msword")))
    result = pipeline.run_for_application(APP_ID, "sip", client=c, no_cache=True)
    assert calls == [] and result.score_overall > 0
    assert result.rdi_extraction["error"] == rdi_extraction.ERR_LEGACY_DOC
    assert [f["code"] for f in result.rdi_flags] == ["amount_missing"]


def test_run_rdi_extraction_crash_never_fails_scoring(monkeypatch, stages):
    _llm(monkeypatch, ValueError("bad gateway"))
    c = _sip_client(_rdi_row(), {("sip-evidence-files", "u1/rdi/f.pdf"): _pdf()})
    result = pipeline.run_for_application(APP_ID, "sip", client=c, no_cache=True)
    assert result.summary == "A summary."
    assert result.rdi_extraction["error"] == rdi_extraction.ERR_EXTRACTION


def test_non_rdi_app_has_no_rdi_columns(monkeypatch, stages):
    calls = _llm(monkeypatch)
    c = _sip_client(_rdi_row(rdi_apply="No"))
    result = pipeline.run_for_application(APP_ID, "sip", client=c, no_cache=True)
    assert result.rdi_extraction is None and result.rdi_flags is None and calls == []
    c.tables["ai_screening"].append({"application_id": APP_ID, "application_track": "sip",
                                     "rdi_extraction": {"keep": 1}, "rdi_flags": []})
    pipeline.persist(c, APP_ID, "sip", result, advance_status=False)
    (row,) = c.tables["ai_screening"]
    assert row["rdi_extraction"] == {"keep": 1}  # upsert omits the RDI columns


def test_admin_rerun_for_sip_redoes_extraction(client, monkeypatch, stages):
    from app.deps import get_current_user
    from app.main import app
    from app.routers import ai_screening as router

    calls = _llm(monkeypatch)
    old = {"application_id": APP_ID, "application_track": "sip", "score_overall": 1.0,
           "rdi_extraction": {"amount_asked_inr": None, "error": "old"}, "rdi_flags": []}
    c = Client({"sip_applications": [_rdi_row()], "ai_screening": [old]},
               {("sip-evidence-files", "u1/rdi/f.pdf"): _pdf()})
    monkeypatch.setattr(router, "get_admin_client", lambda: c)
    app.dependency_overrides[get_current_user] = lambda: {
        "user_id": "u-admin", "email": "a@x.com", "roles": ["admin"]}
    try:
        res = client.post("/admin/ai-screening/run", json={"application_id": APP_ID, "track": "sip"})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["track"] == "sip" and body["results"][0]["ok"] is True
    assert len(calls) == 1
    (row,) = c.tables["ai_screening"]
    assert row["rdi_extraction"]["amount_asked_inr"] == 5000000 and row["rdi_extraction"]["error"] is None
    assert row["score_overall"] == compute_overall(8.0, 7.0, 6.0, 5.0, 4.0)


# ── scoring weights ───────────────────────────────────────────────────────────
def test_weights_are_22_30_22_14_12():
    assert WEIGHTS == {"score_problem": 0.22, "score_solution": 0.30, "score_tech": 0.22,
                       "score_founders": 0.14, "score_commitment": 0.12}
    assert sum(WEIGHTS.values()) == pytest.approx(1.0)


@pytest.mark.parametrize("scores", [
    (10, 0, 0, 0, 0), (0, 10, 0, 0, 0), (0, 0, 10, 0, 0), (0, 0, 0, 10, 0), (0, 0, 0, 0, 10),
    (9.0, 8.5, 8.0, 8.5, 9.0), (3.3, 7.1, 2.2, 9.9, 5.5),
])
def test_compute_overall_applies_weights(scores):
    p, s, t, f, c = scores
    expected = round(0.22 * p + 0.30 * s + 0.22 * t + 0.14 * f + 0.12 * c, 1)
    assert compute_overall(*scores) == expected


def test_score_result_rdi_fields_default_none():
    r = ScoreResult(score_problem=1, score_solution=1, score_tech=1, score_founders=1,
                    score_commitment=1, score_overall=1, summary="", model="m", raw_response="{}")
    assert r.rdi_extraction is None and r.rdi_flags is None
