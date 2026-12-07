# MASTER_PLAN.md — ARTPARK Platform v1 · Claude Code Build Plan (v2 — rescoped)
**Scope: Candidate journey + HR/People portal ONLY, built to exact v8 UI parity. 5 phases · 3 parallel sessions · checkpoint gate between phases.**
Task IDs `<Phase>.<Session>.<n>`. One task = one conversation, then `/clear`.
Deferred to v1.1 (tracked at the bottom, kept additive in the contract): HM/Interviewer/Marketing portals, social syndication, interviews, offers.

---

## PHASE 0 — Foundation & Contract (Session A only — solo on purpose)
> Product of this phase: a contract and skeleton that let B and C run in parallel safely.

| ID | Task |
|---|---|
| 0.A.1 | Monorepo scaffold per CLAUDE.md: npm workspaces, TS strict, ESLint+Prettier, husky+lint-staged, Vitest; root `dev`/`verify`/`test`/`seed` scripts; minimal CI running `verify` |
| 0.A.2 | `docs/openapi.yaml` v1: auth (candidate OTP + HR staff), roles (CRUD, lifecycle, publish-website), candidates (draft steps, go-live, me), applications (create/list/ranked/status), fit (score/rank/config), pipeline, ops (health, outbox). Mark v1.1 paths (interviews, offers, social) as stubs so the shape is future-proof. Review with backend-architect subagent |
| 0.A.3 | `packages/shared-types` mirroring the contract + WTW taxonomy constants (families/sub-families exactly as in the v8 file) |
| 0.A.4 | DB schema + migrations + seed: **port the v8 data** — the 12 real ARTPARK roles, ~15 candidates with CANDIDATE_EXTRA expectations/culture markers — so the app boots looking like the prototype. Seed must exercise FIT edges (salary exactly +15%/+30%, unknown CTC, 'exploring', non-Bangalore) |
| 0.A.5 | Express skeleton: error envelope, zod middleware, JWT auth stub, server-side CAN map (all 4 personas defined, only `hr` + `candidate` enabled), audit logger |
| 0.A.6 | `packages/api-client` typed client from the contract |
| **CP0** | **Checkpoint 0** → tag `cp0` → open Sessions B & C |

## PHASE 1 — Design System + Core API + Shells (A ∥ B ∥ C)
| ID | Owner | Task |
|---|---|---|
| 1.A.1 | A | Auth for real: candidate email OTP (mock mailer → dev outbox) + HR staff login; JWT issue/refresh; persona claim; tests |
| 1.A.2 | A | Roles: CRUD + lifecycle (draft→live→paused→closed for v1; submitted/approved states exist in the enum for v1.1) + publish-to-website; audit rows; public `GET /roles?status=live` + `GET /roles/:id` |
| 1.A.3 | A | Candidates: per-step draft PATCH; `go-live` (zod-validate full profile, derive families from taxonomy, compute cultureFit, stamp profile_version, store canonical profile_json); `hide_from` query helper used everywhere |
| 1.B.1 | B | **packages/ui = ARTPARK OS ported from v8**: extract the canonical CSS (btn variants, badge+tones, eyebrow, form fields, modal shadow, tokens incl. Trebuchet/2px/no-shadow) into Tailwind config + React primitives. Acceptance: a Storybook-style demo page rendered side-by-side with the v8 file is visually identical |
| 1.B.2 | B | Talent shell: Vite app, router, auth context; port v8 `Landing`, `Header/Footer`, `SignIn` exactly; `Browse` + `JobCard` + `JobDetail` (read-only) listing live roles from the API (MSW-mock if A not merged; flag it) |
| 1.C.1 | C | Hiring shell: port v8 `Layout/Sidebar/TopBar` — sidebar driven by the CAN map but **only HR sign-in enabled**; `Dashboard` with real counts |
| 1.C.2 | C | Port v8 `PostRole` (structured JD form: BulletEditor, WTW taxonomy dropdowns, FieldRow/FormSection) + `PublishRole` (website-only; social row rendered but disabled with a "v1.1" badge, matching v8 visuals) + `PublishSuccess` + `PublicRolePreviewModal`, wired to roles API |
| **CP1** | | **Checkpoint 1** → tag `cp1` |

## PHASE 2 — THE CORE LOOP: profile → JSON → FIT → apply → ranked with reasoning
| ID | Owner | Task |
|---|---|---|
| 2.A.1 | A | FIT service v1: **diff the numbers against v8 `computeMatch()` first (v8 wins)**; config file; 9-dimension scorer with human-readable reasons; table-driven tests (build WITH fit-scoring-specialist subagent) |
| 2.A.2 | A | Applications: `POST /applications` (snapshot profile_json + score + breakdown + version; UNIQUE → 409); `GET /roles/:id/applications?sort=fit`; status PATCH (shortlist/reject) with audit |
| 2.A.3 | A | `GET /roles/matched` (candidate: FIT-sorted live roles + top reasons) and `GET /roles/:id/suggested-matches` (pool ≥70, not applied) |
| 2.B.1 | B | Wizard steps 1–3 ported from v8 (`Step1..Step3`, `StepHeader/Footer`, `ProfileNav`) with per-step autosave |
| 2.B.2 | B | Steps 4–6: experience with mock resume/LinkedIn parse → **mandatory confirm screen**; career prefs (org matrix, equity-vs-cash, CTC); about-you; `ProfilePreview` — all v8-parity |
| 2.B.3 | B | "Make my profile live" → go-live → `ProfileDone`; Browse switches to `/roles/matched` with "why this matches you" chips (v8 look) |
| 2.B.4 | B | `JobDetail` "Apply with your profile" → `ApplicationConfirmed`; `MyApplications` with status badges (tone system) |
| 2.C.1 | C | `RoleDetail` + `ApplicationsReceived`: FIT-ranked top→bottom, score badges, ≥70 Matched chip — port v8 exactly |
| 2.C.2 | C | `CandidateModal`: all 9 breakdown bars (earned/max + reason strings straight from the API), one-line rationale, Suggested Matches tab; shortlist/reject actions calling status PATCH |
| 2.C.3 | C | `CandidatePool` with search/filters (hide-from respected by the API) |
| **CP2** | | **Checkpoint 2 — E2E DEMO GATE** (the product moment) |

## PHASE 3 — Completing v1: pipeline, decisions, candidate status loop
| ID | Owner | Task |
|---|---|---|
| 3.A.1 | A | Notification service: event bus + templates (application-confirm, shortlisted, rejection) → mock email adapter writing to dev `outbox` table; decision automation: status PATCH → correct email event (asserted in tests) |
| 3.A.2 | A | Pipeline endpoints backing v8 `PipelineBoard` (stage counts + moves with audit); dashboard stats endpoint; funnel analytics from audit_log |
| 3.C.1 | C | Port v8 `PipelineBoard` (drag/move between stages → status PATCH) + Dashboard tiles wired to stats |
| 3.C.2 | C | Role management polish: `MyRoles` filters, pause/close actions, `SettingsPage` (profile + FIT threshold display, read-only config view) |
| 3.B.1 | B | Candidate status timeline in MyApplications; port v8 `FounderInbox` as the dev-only outbox viewer so every automated email is visible in demos |
| 3.B.2 | B | Accessibility + empty/loading/error states across the Talent Engine (frontend-engineer subagent audit first) |
| **CP3** | | **Checkpoint 3** |

## PHASE 4 — Hardening & Deployment (go-live)
| ID | Owner | Task |
|---|---|---|
| 4.A.1 | A | security-auditor subagent full pass → fix all CRITICAL/HIGH/MED (authz probes incl. candidate-reads-candidate, hide-from bypass attempts; rate limits on /auth/* and POST /applications; secrets scan) |
| 4.A.2 | A | Playwright E2E automating the CP2 journey + decision-email loop, wired into CI |
| 4.A.3 | A | Docker Compose: nginx (both built SPAs + /api proxy) + API + volume SQLite; nightly snapshot + documented restore drill (performed once) |
| 4.B.1 | B | Lighthouse ≥90 on Talent Engine; DPDP: consent checkbox at profile creation (stored), profile export (canonical JSON), delete-request flow |
| 4.C.1 | C | Hiring Engine polish: keyboard nav, print-friendly candidate view, error states |
| 4.ALL.1 | all | Docs: README quickstart, DEPLOYMENT.md, runbook (backup/restore, releasing a FIT config version, enabling a v1.1 persona) |
| **CP4** | | **Checkpoint 4 — GO-LIVE GATE** → tag `v1.0.0` |

---

## v1.1 BACKLOG (deferred — do not build now, do not break later)
Interview scheduling & feedback · HM / Interviewer / Marketing portals (CAN map rows already exist server-side) · LinkedIn/X syndication + Marketing queue (PublishRole social row already rendered disabled) · Offers, salary gate, CEO/COO escalation · LLM resume parsing replacing the mock · FIT v2 semantic blend.

## Dependency map
```
Phase 0 → everything
1.A.2 roles → 1.C.2 PostRole      (C mocks via MSW if A lags)
1.A.3 candidates → 2.B.*
2.A.1 FIT → 2.A.2/2.A.3 → 2.B.3/2.B.4 + 2.C.1/2.C.2
3.A.1 notifications → 3.B.1 outbox viewer
3.A.2 pipeline → 3.C.1 board
```
**Blocked-session rule:** B/C never idle — build against the contract with MSW fixtures, swap when A merges.

## Escalation rules
Contract change → human decides, Session A executes, version bump. Cross-ownership edit → stop, report. Weakening a test to pass → stop, report. New dependency → ask first, one-line justification. v8-vs-docs conflict → v8 wins, note it.
