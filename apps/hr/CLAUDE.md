# CLAUDE.md — ARTPARK Talent & Hiring Engine (Project Memory · v2)

Read by every Claude Code session. Single source of truth for scope, conventions and invariants. Priority order when in doubt: **the v8 prototypes → this file → MASTER_PLAN.md → ask the human.**

## THE PRIME DIRECTIVE — build around the v8 UI
`docs/prototypes/ARTPARK_Talent_Engine_Demo_v8.html` and `docs/prototypes/ARTPARK_Hiring_Engine_Full_v8.html` are **the spec**. We are not redesigning — we are making these exact screens fully working. For every screen: open the v8 file, port its markup/classes/copy into React components, then wire real data behind it. Visual parity with v8 is an acceptance criterion on every UI task. When the architecture docs and the v8 HTML disagree on look or flow, **v8 wins**.

## Scope — v1 is TWO personas only
1. **Candidate** (Talent Engine, public): sign in → 6-step profile wizard → "Make my profile live" serializes to canonical JSON → Browse is FIT-sorted with "why this matches you" → "Apply with your profile" auto-applies from the stored JSON → MyApplications with statuses. (Full journey per docs/ARTPARK_Profile_Walkthrough.docx.)
2. **HR / People** (Hiring Engine, internal): sign in as HR → Dashboard → Post a Role (structured JD, WTW taxonomy) → publish to website → MyRoles / RoleDetail → **ApplicationsReceived ranked top-to-bottom by FIT (0–100, ≥70 = Matched) with the full 9-dimension reasoning in CandidateModal** → CandidatePool → PipelineBoard → shortlist/reject decisions with automated candidate emails.

**Explicitly DEFERRED to v1.1 (do not build, but don't design them out):** Hiring Manager / Interviewer / Marketing portals, LinkedIn/X social syndication, interview scheduling & feedback, offers & salary gate. The v8 hiring file contains these screens and a 4-persona CAN map — port only the HR-reachable screens; keep the CAN map structure server-side so adding personas later is additive.

## Repository layout (monorepo, npm workspaces)
```
apps/talent-engine/        # candidate SPA (React 18 + TS + Vite + Tailwind)  — Session B
apps/hiring-engine/        # HR SPA                                            — Session C
packages/ui/               # ARTPARK OS design system ported from v8           — Session B
packages/shared-types/     # types matching docs/openapi.yaml                  — Session A
packages/api-client/       # typed fetch client over the contract              — Session A
server/                    # Node + Express + better-sqlite3 (WAL)             — Session A
  api/  services/  repositories/  integrations/  db/
docs/openapi.yaml          # THE CONTRACT — only Session A edits, versioned
docs/prototypes/           # the v8 HTML files — read-only, the spec
```
**SINGLE-SESSION MODE (since Phase 2, permanent until further notice):** all work happens directly on `main`; the multi-session ownership walls and the feature-branch merge policy are **suspended**. One branch, one verify loop, per-task commits — contract, server, talent and hiring changes land on main together. The worktree/branch structure (Session A/B/C, `feature/*` worktrees) is retained for future parallel work only. The "Cross-session edits are forbidden" rule below does **not** apply while in this mode — do not stop to ask about cross-session boundaries.

Cross-session edits are forbidden — stop and tell the human instead. *(Historical rule — suspended by single-session mode above.)*

## ARTPARK OS brand system (v8 canonical — differs from v7, do NOT use v7 values)
- **Fonts:** Trebuchet MS (display/headings, 600–700) with 'Lucida Grande', Tahoma fallbacks; Open Sans (body, 400/600/700). Base font-size 16px. NO Outfit.
- **Shape:** border-radius 2px everywhere (3px max on 2xl/3xl); **no box shadows** except `.shadow-modal: 0 20px 60px rgba(36,36,36,0.15)`. Badges are the only pill (radius 999px).
- **Colors:** ARTBlue `#3213b7`, Deep Blue `#1f0a8a`, Mint `#aafcf0`, Black `#242424`, White `#ffffff`, Violet `#6B5CFF`, Coral `#FF5A5F`, Amber `#FFB703` (+muted `#b7a06a`), Green `#2F6F62`; text-muted `#4a4a52`, text-soft `#8a8a92`; border `#e3e3e8`, border-strong `#c8c8d0`; bg-soft `#f6f6f8`, bg-tint `#f1efff`; focus ring `0 0 0 3px rgba(50,19,183,0.15)`.
- **Tone system** (badges/chips): slate `#f6f6f8/#e3e3e8/#4a4a52` · amber `#fff8e6/#f6d98a/#9a6206` · purple `#f1efff/#d6cfff/#6B5CFF` · green `#eef5f1/#bcd7cd/#2F6F62` · blue `#efecfb/#cdc4f1/#1f0a8a` · red `#fff0f0/#f8c2c4/#d23b40`.
- **Canonical components** (port from v8 CSS verbatim into packages/ui): `.btn` (primary/dark/ghost/destructive/green/violet, sm), `.badge` (+dot, 6 tones), `.eyebrow`, form-field styles (border-strong, 2px radius, ARTBlue focus), modal shadow.

## Non-negotiable invariants (v1 scope)
1. Every application stores `profile_snapshot_json`, `fit_breakdown_json`, `scoring_version`.
2. FIT scores rank candidates but NEVER auto-reject anyone; the breakdown is always visible to HR.
3. The UI never recomputes scores — it renders exactly what the API returns.
4. Parsed resume data is never auto-submitted — candidate confirms on screen first.
5. One application per candidate per role — `UNIQUE(candidate_id, role_id)` → 409.
6. `candidates.hide_from_json` enforced server-side in every candidate query (pool, search, matches).
7. Every state change writes an `audit_log` row (actor, persona, action, entity, payload).
8. RBAC is enforced server-side (CAN map on the server); candidate endpoints can never read another candidate; unauthenticated access only to public live-role endpoints. The UI mirrors permissions, never replaces them.
9. Candidate decision (shortlist/reject) triggers the automated status email — asserted in tests, not optional.
10. All input zod-validated against the contract; parameterized SQL only; SQL lives only in `server/repositories/`.

## FIT scoring v1 (port faithfully from v8's computeMatch())
jobFamily 20 · subFamily 10 · artparkTrack 10 · workMode 10 · experience 10 ·
salary 15 (in/below band=15, ≤+15%=10, ≤+30%=5, beyond=0, unknown=8) ·
culture 15 (scaled) · notice 5 (immediate 5 / 30d 4 / longer 3) · location 5 (Bangalore 5 / flagged 4 / else 2) ·
status nudge −5 ("exploring") · clamp 0–100 · **≥70 = Matched**.
Config frozen in `server/services/fit/fit.config.v1.json`. Response: `{ score, breakdown: [{dimension, earned, max, reason}], version }` — reasons are human sentences. Before implementing, diff against the actual `computeMatch()` in the v8 hiring file; **if the v8 code differs from the numbers above, the v8 code wins — flag the difference to the human.**

## Tech & conventions
TypeScript strict everywhere (no unjustified `any`). Node 20+, Express, better-sqlite3 WAL, zod, Vitest + supertest (server), Vitest + RTL (apps), Playwright E2E (Phase 4). ESLint + Prettier + husky/lint-staged. React: function components + hooks, TanStack Query for server state (no useEffect fetching), no Redux. Errors: `{ error: { code, message } }` + correct status; never swallowed. Conventional commits (`feat(server): …`). Every endpoint: happy + failure path tests. `.env` never committed; `.env.example` always current.

## Commands (keep green)
```
npm run dev      # API :4000 + talent :5173 + hiring :5174, seeded SQLite, mocked adapters
npm run verify   # lint + typecheck + all tests + build — MUST pass before any merge
npm run seed     # reset DB to seed data (12 real ARTPARK roles from the v8 file + 15 candidates)
```

## Definition of Done (every task)
Contract-conformant · v8 visual parity for UI tasks (side-by-side check) · tests written & passing · `npm run verify` green · invariants intact · no console.logs/dead code · conventional commits · docs updated if behavior changed.

## Working style expected from Claude
Plan first (plan mode), list files, wait for approval on multi-file changes. Small diffs. Ask before adding dependencies. On finishing a task, suggest the qa-test-engineer + code-reviewer subagents. If the contract blocks you and you're not Session A: mock against `docs/openapi.yaml` with MSW and flag it.
