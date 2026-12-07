# CHECKPOINTS.md — Quality Gates (v2 · Candidate + HR scope, v8 UI parity)
Run in the **main worktree after merging all session branches**. Four parts each: scripted verify, smoke, subagent reviews, your manual pass. All green → `git tag -a cpN`. Never start the next phase on a red checkpoint.

## Universal scripted gate (every checkpoint)
```bash
git status --porcelain    # clean
npm run verify            # lint + typecheck + tests + build, zero failures
npm run seed && npm run dev   # boots :4000 / :5173 / :5174 with v8 seed data
```

## Universal subagent gate (every checkpoint)
> Use the code-reviewer subagent on the diff since the previous checkpoint tag and the qa-test-engineer subagent on everything new. Consolidated report: blockers / should-fix / nice-to-have. Fix all blockers now.

## Universal UI-parity gate (every checkpoint from CP1 on)
Open the v8 prototype file next to the running app for every screen shipped this phase. Check: Trebuchet headings, 2px radii, no shadows (except modals), tone-correct badges, exact copy, same flow. **If it doesn't look like v8, the task isn't done** — this is the project's stated #1 requirement.

---

## CP0 — Foundation
- [ ] `npx @redocly/cli lint docs/openapi.yaml` passes; contract covers every Phase 1–3 screen's data needs (read it yourself — 15 minutes, highest-leverage review of the project)
- [ ] Schema has all v1 tables + `UNIQUE(candidate_id, role_id)`; v1.1 tables/states stubbed not built
- [ ] Seed = the 12 real ARTPARK roles + ~15 candidates from the v8 file incl. FIT edge cases; `curl :4000/api/v1/health` → 200
- [ ] CAN map exists server-side with 4 personas defined, only `hr` + `candidate` enabled; denied persona → 403 + audit row (tested)

## CP1 — Design system + shells
- [ ] packages/ui demo page vs v8 file: btn variants, badges (6 tones + dot), eyebrow, inputs, modal — pixel-close
- [ ] Talent: Landing/SignIn/Browse/JobDetail render seeded live roles; candidate OTP login works (code visible in dev outbox)
- [ ] Hiring: HR login → Sidebar shows exactly HR's CAN screens; Dashboard counts real
- [ ] PostRole → role saved with taxonomy tags → publish-to-website → appears on Talent Browse without reload hacks
- [ ] Social publish row visible but disabled with v1.1 badge (matches decision, not an accident)
- [ ] Illegal role transitions rejected with tests

## CP2 — THE E2E DEMO GATE (most important)
Journey (later automated in Playwright):
1. Talent: new candidate → all 6 steps (step-4 parse lands on confirm screen, never auto-submits) → "Make my profile live" → profile_json in DB validates against schema, families derived
2. Browse = FIT-sorted matched roles with "why this matches you" chips
3. "Apply with your profile" → ApplicationConfirmed; DB row has snapshot + breakdown + scoring_version
4. Hiring (HR): candidate appears in ApplicationsReceived at the correct rank, ≥70 shows Matched chip
5. CandidateModal: 9 bars with earned/max + reasons; **hand-recompute one score from the FIT table and confirm it matches**; UI renders API values only (no client recomputation)
- [ ] FIT tests: all 9 dimensions, salary boundaries exactly +15%/+30%, unknown CTC, 'exploring' nudge, clamps 0/100, one hand-computed fixture
- [ ] v8 `computeMatch()` diff performed; any deviations documented and resolved v8-wins
- [ ] Duplicate apply → 409; hide-from candidate absent from that org's pool/search/suggested
- [ ] Candidate A cannot read candidate B via any endpoint (tested)
- [ ] Manual: wizard + ApplicationsReceived + CandidateModal side-by-side with v8 — parity

## CP3 — v1 complete
- [ ] HR shortlists → candidate email in outbox + MyApplications status flips; HR rejects → rejection email (asserted in tests, visible in FounderInbox viewer)
- [ ] PipelineBoard moves persist + audit rows; Dashboard tiles match DB truth
- [ ] MyRoles pause/close work; paused role vanishes from public Browse immediately
- [ ] Talent Engine a11y pass done (frontend-engineer subagent findings fixed)
- [ ] Funnel analytics returns sane numbers on seed data

## CP4 — GO-LIVE GATE
- [ ] security-auditor: zero CRITICAL/HIGH/MEDIUM open (probes: candidate-reads-candidate, hide-from bypass via every query path, unauthenticated non-public access, rate limits on /auth/* + POST /applications, secrets scan incl. history)
- [ ] Playwright E2E (CP2 journey + decision-email loop) green in CI
- [ ] `docker compose up` on a clean machine serves both apps + API; snapshot cron works; restore drill performed once for real
- [ ] Lighthouse ≥90 perf/a11y/BP on Talent Engine
- [ ] DPDP: consent stored at creation; export returns canonical JSON; delete-request flow works
- [ ] README + DEPLOYMENT + runbook complete; `.env.example` current
- [ ] Tag `v1.0.0`

## When a checkpoint fails
Copy the exact failing item + output → paste into the owning session (ownership in CLAUDE.md): *"CP<N> failed on: <item>. Root-cause first, then plan, then fix with a test that would have caught it."* → re-run the WHOLE checkpoint → tag only on an all-green single run.
