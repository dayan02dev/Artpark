# Applications 2027 — Part 1 audit: wizard vs backend vs database

Checked against the code (frontend `questions.jsx`, `questions_sip.jsx`, `lib/fieldMap*.js`; backend
`routers/applications.py`, `routers/sip_applications.py`, `models/*application.py`) and the production
schema (`tir_applications`, `sip_applications`) on 2026-12-29. Every answer is a typed column; there is no
answers blob.

## Findings that changed the plan

| Finding | Effect |
|---|---|
| Submit never blocked on missing answers (TIR `_MANDATORY_FIELDS` empty, VIP no check); limits (max chars, min words) enforced nowhere | Backend now enforces the target set on submit (`services/submission_rules.py`), same rules as the UI |
| One draft per user per track (partial unique index); unlimited submitted rows; TIR and VIP independent | Re-applying and applying to both programmes need no schema change; the 4-month gate is added in code |
| No cohort/year column; display IDs come from a sequence started at 26001 and assigned to drafts; TIR legacy IDs already reach TIR-27339 (52 submitted 2026 apps sit in 27001–27339) | `cohort_year` added; submit allocates a YYNNN number; drafts moved to their own 1000001+ sequence; TIR 2027 continues after TIR-27339 to stay unique |
| DPIIT "Yes" could never be stored (stray line break inside the CHECK literal); only "No — not yet" rows exist | CHECK replaced with the design values plus the legacy ones |
| Co-founder "Send invite" only flags the JSON; no email, no shared editing | Kept as is (brief: keep the existing component); copy promises an email — flagged |
| CV parse needs a signed-in user, but both designs ask for the CV before the account exists | New `POST /resume/parse-preview` (anonymous, rate-limited, stores nothing) |
| VIP pitch deck / patents: UI says 10 MB, backend takes 5 MiB (Lambda request cap) | Wizard states the backend limits; RDI document (10 MB) uses a signed-URL direct upload |
| Prod and staging share one Supabase database | No sample 2027 data seeded (it would appear in production); see the verification report |

## TIR — target question → storage

| # | Question | Column | Required (UI = backend) | Shown when | Status |
|---|---|---|---|---|---|
| 1.1 | CV | `resume_file_id` → `tir_resume_uploads` | yes (was UI only) | always | differed → fixed |
| 1.2/1.3 | LinkedIn / GitHub | `linkedin_url` / `github_url` | no | always | upload-screen inputs were discarded → now saved |
| 2.1–2.5 | name, phone, email (= login), org, degree | `basic_full_name`, `basic_phone`, `basic_email`, `basic_org`, `basic_degree` | yes | always | matches |
| 2.6/2.7 | team / co-founders (1–3) | `basic_has_team` / `basic_teammates` | yes / when team = Yes | | matches (backend cap 10 → 3) |
| 2.8/2.9 | incubator / details (≤800, ≥20 words) | `basic_incubator_association` / `basic_incubator_details` | yes / when Yes | | matches; limits now enforced |
| 2.10 | How did you hear | `basic_hear_about` | yes | always | matches (kept for TIR) |
| 3.1/3.2 | problem (≤2000, ≥80) / well-defined | `problem_describe` / `problem_defined` | yes | | matches; limits now enforced |
| 4.1–4.3 | solution (≥80), core tech (≥60), insight (≤1500, optional) | `solution_describe`, `solution_core_tech`, `solution_contrarian_insight` | yes, yes, no | | matches |
| 5.1–5.6 | stage, hurdles (≤1000, ≥30), milestones (≤2000, ≥60), infrastructure (≤1000, ≥25), failure, hw-sw | `solution_stage`, `execution_will_break`, `execution_milestone`, `execution_infrastructure`, `execution_failure`, `execution_hwsw_integration` | yes, when stage ≠ Still exploring, yes, yes, no, no | | matches |
| 6.1/6.2 | evidence files / video link | `evidence_files` / `evidence_video_url` | no | | matches |
| 7.x | declarations | `declaration_truthful/_ref_checks/_terms/_newsletter` | 3 required | | matches |
| 8.x | login (password, code) | auth user | new accounts only | | moved from "right after the code" to the last step |

Legacy TIR columns with no question (kept, read-only on old applications, not written): `basic_incubators`,
`problem_importance`, `solution_ten_x`, `solution_hurdles`, `solution_moat`, `solution_national_scale`,
`solution_customers`, `execution_budget`, `evidence_deck`, `execution_milestone_files`.

## VIP + RDI — target question → storage

| # | Question | Column | Required | Shown when | Status |
|---|---|---|---|---|---|
| 1.1 | CV | `resume_file_id` → `sip_resume_uploads` | yes | always | was UI only → fixed |
| 1.2 | LinkedIn | `linkedin_url` | **yes (new)** + linkedin.com URL | always | changed |
| 1.3 | GitHub | `github_url` | no | always | matches |
| 2.1–2.3 | name, phone, email (login ID) | `basic_full_name`, `basic_phone`, `basic_email` | yes | | matches |
| 2.6 | degree of the technology lead | `basic_degree` | yes | | wording changed, same column |
| 2.7/2.8 | team / co-founders | `basic_has_team` / `basic_teammates` | yes / when Yes | | backend didn't require → fixed |
| — | How did you hear | `basic_hear_about` | removed for VIP | | column kept, no longer asked or required |
| 3.1 | company name | `basic_org` | yes | | backend didn't require → fixed |
| 3.2/3.3 | incorporated? / note → TIR | `sip_incorporated` | yes | | "Not yet" used to exit the form; now a note with "Apply as an Innovator", VIP can continue |
| 3.4 | TRL | `sip_trl` | yes | incorporated | matches (TRL 3 no longer exits; flagged by AI) |
| 3.5–3.7 | DPIIT registered / number / date | `basic_dpiit_registered`, `basic_dpiit_recognition_number`, `basic_dpiit_recognition_date` | yes when shown | incorporated; number/date when DPIIT = Yes | values changed (CHECK fixed) |
| 3.8 | cap table lines (≤12; >100% blocks, ≠100% warns) | `sip_founders` `[{name,type,share}]` | yes | | UI demanded exactly 100% → now warn/block |
| — | cap table upload | `sip_cap_table_file` | removed | | column kept, not asked |
| 3.9/3.10 | incubator / details | incubator columns | yes / when Yes | | matches |
| 4.1–5.6 | problem, solution, core tech, insight, revenue stage, traction details (≥40), LOIs | existing columns | as design | | matches |
| 6.1–6.6 | hurdles, milestones, docs, infrastructure, failure, hw-sw | existing columns | as design | | `execution_will_break` now required |
| 7.1 | Apply for RDI? | `rdi_apply` **new** | yes | always | new |
| 7.2 | private capital identified? | `rdi_private_capital` **new** | yes | RDI = Yes | new |
| 7.3 | investors (name, ₹, mode) | `rdi_investors` jsonb **new** | ≥1 complete line | RDI = Yes and capital = Yes | new |
| 7.4/7.5 | total raise / pre-money valuation (₹) | `rdi_total_raise` / `rdi_valuation` bigint **new** | yes | RDI = Yes | new |
| 7.6 | TRL 4 project document (PDF/DOC, 10 MB) | `rdi_project_file` jsonb **new** | yes | RDI = Yes | new (signed-URL upload) |
| 8.1–8.3 | pitch deck / demo video / patents | `sip_pitch_deck`, `sip_demo_video_url`, `sip_patents_files` | yes, no, no | | matches |
| 9.x | declarations | same 4 columns | 3 required | | matches |

AI extraction of the RDI document is stored on `ai_screening.rdi_extraction` (source "AI extraction",
confidence, time stamp), separate from the applicant's answers; `ai_screening.rdi_flags` holds the RDI checks.
