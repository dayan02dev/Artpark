"""VIP memo v2 RDI Scheme sections: only for RDI applications (VIP + rdi_apply Yes).

Schema/salvage, writer prompt, computed round split + founder questions, inputs,
the generator end to end, store rows and the PDF/DOCX export. Hermetic."""
from __future__ import annotations

import copy
import io
import json
from pathlib import Path

import pytest
from app.services import vip_memo_v2_export
from app.services.vip_memo_gen import inputs, market, openrouter, pipeline, rdi, store
from app.services.vip_memo_gen.config import load_config
from app.services.vip_memo_gen.openrouter import LlmResult, Usage
from app.services.vip_memo_gen.prompts import render_writer_messages
from app.services.vip_memo_gen.schema import (
    RDI_SECTION_KEYS,
    SECTION_KEYS,
    memo_to_dict,
    parse_memo,
    salvage,
    writer_json_schema,
)
from app.services.vip_memo_gen.tags import FOUNDER

from tests.fixtures.fake_supabase import FakeSupabase
from tests.test_vip_memo_v2 import _both_texts

FAKE = Path(__file__).parent / "fixtures" / "vip_memo_v2_fake.json"
APP = "11111111-1111-1111-1111-111111111111"
CFG = load_config()
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _base() -> dict:
    return json.loads(FAKE.read_text())


def _rdi_sections() -> dict:
    return {
        "rdi_ask": {"rows": [], "total": "", "uncovered": "", "note": ["Part of the round is uncovered."]},
        "rdi_project": {"findings": ["Prototype tested at two plants."], "target": "A certified robot.",
                        "amount_asked": "", "note": ""},
        "rdi_funds": {"rows": [["Hardware", "Robot arms", 60, "₹30 L"], ["Hiring", "2 engineers", 40, "₹20 L"]],
                      "total": "₹50 L", "note": ""},
        "rdi_questions": {"questions": ["Which plant hosts the trial?"]},
    }


def _rdi_memo_json() -> dict:
    d = _base()
    d["sections"].update(_rdi_sections())
    for k in RDI_SECTION_KEYS:
        d["takeaways"][k] = f"{k} takeaway"
        d["sources"][k] = "RDI project document"
    return d


def _row(**over) -> dict:
    row = {"id": APP, "user_id": None, "status": "submitted", "basic_org": "Acme Robotics",
           "rdi_apply": "Yes", "rdi_private_capital": "Yes",
           "rdi_investors": [{"name": "Seed Fund", "amount_inr": 3000000, "mode": "CCPS"}],
           "rdi_total_raise": 10000000, "rdi_valuation": 80000000,
           "basic_dpiit_recognition_number": "DIPP12345",
           "rdi_project_file": {"file_uuid": "f", "path": "u/rdi/p.docx", "name": "plan.docx",
                                "size": 100, "mime": DOCX_MIME}}
    row.update(over)
    return row


EXTRACTION = {"amount_asked_inr": 5000000, "status_findings": "Prototype tested.",
              "funds_usage": [{"category": "Hardware", "pct": 60}], "project_description": "Robot.",
              "confidence": 0.8, "source": "AI extraction", "error": None}


# ── schema + salvage ───────────────────────────────────────────────────────────
def test_schema_accepts_rdi_sections():
    memo = memo_to_dict(parse_memo(_rdi_memo_json()))
    assert memo["sections"]["rdi_funds"]["rows"][0] == ["Hardware", "Robot arms", 60, "₹30 L"]
    assert memo["sections"]["rdi_questions"]["questions"] == ["Which plant hosts the trial?"]
    assert memo["takeaways"]["rdi_ask"] == "rdi_ask takeaway"


def test_non_rdi_memo_shape_unchanged():
    memo = memo_to_dict(parse_memo(_base()))
    assert set(memo["sections"]) == set(SECTION_KEYS)
    assert set(memo["takeaways"]) == set(SECTION_KEYS) == set(memo["sources"])


def test_salvage_for_non_rdi_app_drops_rdi_sections():
    out, notes = salvage(_rdi_memo_json(), rdi=False)
    assert not set(RDI_SECTION_KEYS) & set(out["sections"])
    assert not set(RDI_SECTION_KEYS) & set(out["takeaways"])
    assert "sections.rdi_ask: not an RDI application; dropped" in notes


def test_salvage_for_rdi_app_fills_missing_sections():
    out, notes = salvage(_base(), rdi=True)
    memo = memo_to_dict(parse_memo(out))
    assert set(RDI_SECTION_KEYS) <= set(memo["sections"])
    assert memo["sections"]["rdi_questions"] == {"questions": []}
    assert "sections.rdi_funds: missing; filled with an empty section" in notes
    assert memo["takeaways"]["rdi_ask"] == "[To be confirmed]"


def test_salvage_rdi_coerces_shapes_and_none_keeps_present():
    d = _base()
    d["sections"]["rdi_questions"] = ["Q1", 2]
    d["sections"]["rdi_project"] = "Only a note"
    out, _ = salvage(d, rdi=None)
    memo = memo_to_dict(parse_memo(out))
    assert memo["sections"]["rdi_questions"]["questions"] == ["Q1", "2"]
    assert memo["sections"]["rdi_project"]["note"] == "Only a note"
    assert "rdi_ask" not in memo["sections"]  # absent and not required


def test_writer_schema_has_rdi_keys_only_for_rdi():
    plain = writer_json_schema()
    for key in ("sections", "takeaways", "sources"):
        assert not set(RDI_SECTION_KEYS) & set(plain["properties"][key]["properties"])
    full = writer_json_schema(rdi=True)
    assert set(RDI_SECTION_KEYS) <= set(full["properties"]["sections"]["properties"])


def test_writer_prompt_rdi_only_when_asked():
    plain = render_writer_messages("app", [], "{}")[1]["content"]
    assert "RDI SCHEME" not in plain and "rdi_ask" not in plain
    msgs = render_writer_messages("app", [], "{}", rdi_questions=["How was the ₹8 Cr valuation set?"])
    user = msgs[1]["content"]
    assert "RDI SCHEME" in user and "rdi_questions" in user
    assert "How was the ₹8 Cr valuation set?" in user
    assert '"rdi_ask"' in user  # in the schema


# ── facts, round split, questions ──────────────────────────────────────────────
def test_round_split_from_form_and_extraction():
    f = rdi.rdi_facts(_row(), EXTRACTION)
    assert (f.amount_asked, f.committed, f.uncovered) == (5000000, 3000000, 2000000)
    assert rdi.ask_rows(f) == [
        [rdi.ASK_LABEL, "₹50,00,000", "AI extraction of the RDI project document"],
        ["Seed Fund (CCPS)", "₹30,00,000", "Committed (named investor)"],
        [rdi.UNCOVERED_LABEL, "₹20,00,000", "Round size less the RDI ask and named commitments"],
    ]
    qs = rdi.baseline_questions(f)
    assert "What is the source of the uncovered ₹20,00,000 of the ₹1,00,00,000 round?" in qs
    assert "How was the pre-money valuation of ₹8,00,00,000 set?" in qs


def test_missing_facts_become_questions_never_figures():
    f = rdi.rdi_facts(_row(rdi_valuation=None, rdi_investors=[{"name": "Angel", "mode": "Equity"}]),
                      {**EXTRACTION, "amount_asked_inr": None, "funds_usage": [], "status_findings": None})
    rows = rdi.ask_rows(f)
    assert rows[0][1] == FOUNDER and rows[1][1] == FOUNDER and rows[-1][1] == FOUNDER
    qs = rdi.baseline_questions(f)
    assert any("does not state the amount asked" in q for q in qs)
    assert "What amount has Angel committed to the round?" in qs
    assert "What is the pre-money valuation, and how was it set?" in qs
    assert any("How will the RDI funds be used" in q for q in qs)
    assert any("Where does the project stand today" in q for q in qs)


def test_unreadable_document_question():
    f = rdi.rdi_facts(_row(), {"amount_asked_inr": None, "error": "The RDI project document is "
                                                                    "password-protected and could not be read."})
    qs = rdi.baseline_questions(f)
    assert qs[0].startswith("The RDI project document is password-protected")
    assert "What is the amount asked from the RDI Scheme?" in qs


def test_apply_facts_overrides_model_figures_and_merges_questions():
    memo = memo_to_dict(parse_memo(_rdi_memo_json()))
    memo["sections"]["rdi_ask"]["rows"] = [["Invented", "₹9 Cr", "x"]]
    memo["sections"]["rdi_questions"]["questions"].append("How was the pre-money valuation of ₹8,00,00,000 set?")
    f = rdi.rdi_facts(_row(), EXTRACTION)
    out = rdi.apply_facts(memo, f)
    ask = out["sections"]["rdi_ask"]
    assert ask["rows"] == rdi.ask_rows(f) and ask["total"] == "₹1,00,00,000"
    assert ask["uncovered"] == "₹20,00,000" and ask["note"] == ["Part of the round is uncovered."]
    assert out["sections"]["rdi_project"]["amount_asked"] == "₹50,00,000"
    qs = out["sections"]["rdi_questions"]["questions"]
    assert qs[: len(rdi.baseline_questions(f))] == rdi.baseline_questions(f)
    assert qs[-1] == "Which plant hosts the trial?"
    assert len(qs) == len(set(qs))  # the duplicate valuation question is not repeated


# ── inputs ─────────────────────────────────────────────────────────────────────
def test_application_block_rdi_lines():
    f = rdi.rdi_facts(_row(), EXTRACTION)
    block = inputs.build_application_block(_row(), "sip", f)
    assert "RDI amount asked (AI extraction of the RDI project document): ₹50,00,000" in block
    assert "RDI committed by named investors: ₹30,00,000" in block
    assert "RDI uncovered (round size less the RDI ask and named commitments): ₹20,00,000" in block
    assert block.count("DIPP12345") == 1
    plain = inputs.build_application_block(_row(rdi_apply="No"), "sip")
    assert "RDI amount asked" not in plain and "RDI uncovered" not in plain


def test_collect_files_rdi_project_only_for_rdi_apps():
    refs = inputs.collect_files(FakeSupabase(), _row(), "sip")
    (ref,) = (r for r in refs if r.kind == "rdi_project")
    assert (ref.bucket, ref.path, ref.filename, ref.mime) == ("sip-evidence-files", "u/rdi/p.docx",
                                                              "plan.docx", DOCX_MIME)
    for row, track in ((_row(rdi_apply="No"), "sip"), (_row(moved_to_track="tir"), "sip")):
        assert "rdi_project" not in {r.kind for r in inputs.collect_files(FakeSupabase(), row, track)}


# ── generator end to end ───────────────────────────────────────────────────────
class _Bucket:
    def __init__(self, parent, name):
        self.p, self.name = parent, name

    def download(self, path):
        return self.p.blobs[(self.name, path)]

    def upload(self, path, file, file_options=None):
        self.p.uploads[(self.name, path)] = file


class _Storage:
    def __init__(self, blobs):
        self.blobs, self.uploads = blobs, {}

    def from_(self, name):
        return _Bucket(self, name)


class Client(FakeSupabase):
    def __init__(self, tables=None, blobs=None):
        super().__init__(tables)
        self.storage = _Storage(blobs or {})


def _docx(text: str) -> bytes:
    import docx

    d = docx.Document()
    d.add_paragraph(text)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


@pytest.fixture
def chat(monkeypatch):
    log = {"writer_messages": [], "writer_text": FAKE.read_text()}

    def fake(model, messages, **kw):
        if model == CFG.research_model:
            text = json.dumps({"market": [], "competitors": []})
        else:
            log["writer_messages"].append(messages)
            text = log["writer_text"]
        return LlmResult(text, [], Usage(input_tokens=1, output_tokens=1, cost_usd=0.01), model)

    monkeypatch.setattr(openrouter, "chat", fake)
    monkeypatch.setattr(market, "refresh", lambda memo, *a, **k: market.MarketResult(memo, [], [], "none"))
    return log


def _generate(row, extraction=None):
    tables = {"sip_applications": [row], "ai_screening": []}
    if extraction is not None:
        tables["ai_screening"].append({"application_id": APP, "application_track": "sip",
                                       "rdi_extraction": extraction})
    c = Client(tables, {("sip-evidence-files", "u/rdi/p.docx"): _docx("RDI plan: ask 50 lakh.")})
    mid = store.create_memo_version(c, APP, "sip", None)["id"]
    assert pipeline.generate(c, mid, CFG) == "ready"
    return c, mid


def test_generate_rdi_memo(chat):
    chat["writer_text"] = json.dumps(_rdi_memo_json())
    c, mid = _generate(_row(), EXTRACTION)
    memo = store.get_memo(c, mid)["memo_json"]
    assert memo["sections"]["rdi_ask"]["rows"][0][1] == "₹50,00,000"
    assert memo["sections"]["rdi_ask"]["uncovered"] == "₹20,00,000"
    assert memo["sections"]["rdi_funds"]["total"] == "₹50 L"
    assert "plan.docx" in memo["source_files"]
    user = chat["writer_messages"][0][-1]["content"]
    assert "RDI SCHEME" in user and "RDI plan: ask 50 lakh." in user
    secs = sorted(c.tables["vip_memo_sections"], key=lambda s: s["position"])
    assert [s["section_key"] for s in secs] == [*SECTION_KEYS, *RDI_SECTION_KEYS]
    kinds = {r["kind"] for r in c.tables["vip_memo_inputs"]}
    assert "rdi_project" in kinds


def test_generate_rdi_memo_when_writer_skips_rdi_sections(chat):
    c, mid = _generate(_row(), None)  # no extraction yet, writer ignores RDI
    memo = store.get_memo(c, mid)["memo_json"]
    assert set(RDI_SECTION_KEYS) <= set(memo["sections"])
    assert memo["sections"]["rdi_ask"]["rows"][0][1] == FOUNDER
    assert any("amount asked" in q for q in memo["sections"]["rdi_questions"]["questions"])


def test_generate_non_rdi_memo_unchanged(chat):
    chat["writer_text"] = json.dumps(_rdi_memo_json())  # even if the model adds them
    c, mid = _generate(_row(rdi_apply="No"))
    memo = store.get_memo(c, mid)["memo_json"]
    assert not set(RDI_SECTION_KEYS) & set(memo["sections"])
    assert not set(RDI_SECTION_KEYS) & set(memo["takeaways"])
    assert "RDI SCHEME" not in chat["writer_messages"][0][-1]["content"]
    assert sorted(s["section_key"] for s in c.tables["vip_memo_sections"]) == sorted(SECTION_KEYS)
    assert "rdi_project" not in {r["kind"] for r in c.tables["vip_memo_inputs"]}


# ── export ─────────────────────────────────────────────────────────────────────
def _rdi_memo() -> dict:
    memo = memo_to_dict(parse_memo(_rdi_memo_json()))
    return rdi.apply_facts(memo, rdi.rdi_facts(_row(), EXTRACTION))


def test_export_blocks_include_rdi_sections_in_order():
    blocks = vip_memo_v2_export.build_blocks(_rdi_memo())
    heads = [b[1] for b in blocks if b[0] == "h1"]
    i = heads.index("Key risks & mitigants")
    assert heads[i + 1: i + 6] == ["RDI Scheme: the round", "RDI Scheme: the project",
                                   "RDI Scheme: use of funds", "RDI Scheme: questions for the founders",
                                   "Questions for the founders"]
    plain = [b[1] for b in vip_memo_v2_export.build_blocks(copy.deepcopy(_base())) if b[0] == "h1"]
    assert not any(h.startswith("RDI Scheme") for h in plain)


def test_export_pdf_and_docx_render_rdi_sections():
    for text in _both_texts(_rdi_memo()):
        assert "RDI Scheme: the round" in text and "Seed Fund (CCPS)" in text
        assert "20,00,000" in text and "Prototype tested at two plants." in text
        assert "Robot arms" in text and "Which plant hosts the trial?" in text
