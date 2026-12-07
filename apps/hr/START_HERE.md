# START HERE — Building the ARTPARK Platform with Claude Code (v2)
**What changed since v1 of this kit:** (1) the **v8 prototypes are now the spec** — we build these exact UIs, fully working; (2) scope is **two personas only: Candidate + HR/People** (HM/Interviewer/Marketing, social syndication, interviews and offers are deferred to v1.1). Everything below reflects that. Read once, top to bottom (~15 min).

---

## 1. What's in this kit
```
artpark-claude-code-kit-v2/
├── START_HERE.md              ← you are here
├── CLAUDE.md                  ← project memory — repo root; every session reads it
├── MASTER_PLAN.md             ← 5 phases, tasks, owners, dependencies, v1.1 backlog
├── CHECKPOINTS.md             ← quality gates incl. the UI-parity gate
├── .claude/agents/            ← 6 subagent personas (copy folder to repo root)
└── docs/
    ├── prototypes/            ← the v8 HTML files — THE SPEC (already included)
    │   ├── ARTPARK_Talent_Engine_Demo_v8.html
    │   ├── ARTPARK_Hiring_Engine_Full_v8.html
    │   └── ARTPARK_Profile_Walkthrough.docx
    └── prompts/KICKOFF_PROMPTS.md
```

## 2. The mental model
**Two kinds of parallelism — don't confuse them:**

**A) Multiple SESSIONS (you manage).** Separate terminals, each running `claude` in its own git worktree. You are the tech lead who assigns and merges.

| Session | Owns | v1 mission |
|---|---|---|
| **A — Backend** | `server/`, `packages/shared-types`, `packages/api-client`, `docs/openapi.yaml` | Auth, roles, candidate JSON pipeline, FIT service, applications, notifications, pipeline |
| **B — Talent** | `apps/talent-engine/`, `packages/ui` | ARTPARK OS design system from v8 + the full candidate journey |
| **C — Hiring** | `apps/hiring-engine/` | The HR portal: post/publish roles, ranked applications with reasoning, pool, pipeline |

**B) SUBAGENTS (Claude manages).** The personas in `.claude/agents/` — any session can invoke them ("use the code-reviewer subagent"); they run in isolated context, in parallel, and return results. These are your "different roles for different stages": architect for design, fit-scoring-specialist for the scorer, QA + reviewer after every task, security auditor before go-live.

**The two golden rules:**
1. **Contract wall:** only Session A edits `docs/openapi.yaml` + `shared-types`; B/C build against it (with MSW mocks when A lags). That's what makes 3 parallel sessions safe — and why Phase 0 is deliberately single-session.
2. **v8 parity wall:** for UI work, sessions port the v8 markup/styles/copy — no redesigning. Every checkpoint includes a side-by-side parity check. If it doesn't look like v8, it isn't done.

## 3. One-time setup
```bash
# 3.1 Install + login (details: https://docs.claude.com/en/docs/claude-code/overview)
npm install -g @anthropic-ai/claude-code
claude --version

# 3.2 Repo + kit
mkdir artpark-platform && cd artpark-platform
git init -b main
# copy the ENTIRE kit contents into the repo root (CLAUDE.md, MASTER_PLAN.md,
# CHECKPOINTS.md, .claude/, docs/ — the v8 prototypes are already inside docs/prototypes/)
git add -A && git commit -m "chore: project kit v2 — plan, agents, v8 prototypes"

# 3.3 Worktrees (one per session)
git branch feature/backend feature/talent feature/hiring
git worktree add ../artpark-backend  feature/backend
git worktree add ../artpark-talent   feature/talent
git worktree add ../artpark-hiring   feature/hiring

# 3.4 Open 3 terminals
cd ../artpark-backend  && claude     # Session A
cd ../artpark-talent   && claude     # Session B
cd ../artpark-hiring   && claude     # Session C
```
Note: agents in `.claude/agents/` load at session startup — if you edit them mid-session, restart that session.

## 4. The daily loop
```
1. Open MASTER_PLAN.md → current phase.
2. Paste each session's kickoff prompt (docs/prompts/KICKOFF_PROMPTS.md).
3. Claude plans first (Shift+Tab plan mode) → you approve → it implements with tests.
4. Task done → "Run the qa-test-engineer subagent on what you built, then the
   code-reviewer subagent on the diff vs main. Fix everything they flag."
5. You merge that branch into main (§6) and re-run `npm run verify`.
6. End of phase → run the CHECKPOINT in main. Green → tag → next phase.
   Red → paste the failure into the owning session, fix, re-run the WHOLE checkpoint.
```
**Session commands:** `Shift+Tab` plan mode · `/clear` between tasks · `/compact` when long · `/agents` list personas · `Esc` interrupt · `claude -c` resume from shell · `/help` everything else.

**Production-grade habits:** plan before code, always · one task ID per conversation · tests are part of the task (Definition of Done in CLAUDE.md) · review every diff with the subagents · commit small, merge daily · never blanket-approve destructive commands.

## 5. Merging parallel work (in the MAIN folder)
```bash
cd artpark-platform
git merge feature/backend && npm run verify     # backend first — others depend on it
git merge feature/talent  && npm run verify
git merge feature/hiring  && npm run verify
```
Then in each session: *"Merge latest main into this branch, resolve conflicts preserving main's contract and invariants, re-run npm run verify."* If two sessions touched the same file → ownership violation; check §2.

## 6. Your first 30 minutes (literal script)
1. Do §3 fully.
2. **Session A only:** paste the Phase 0 kickoff prompt. (B/C stay idle — Phase 0 builds the contract everyone depends on.)
3. While A works: read MASTER_PLAN.md end to end, and skim both v8 files in a browser so you know the UI you're holding everyone to.
4. A finishes → run **Checkpoint 0** in the main folder → tag `cp0`.
5. Paste the three Phase 1 kickoffs into A, B, C. You're now running three parallel Claude developers against the same contract and the same v8 spec.

## 7. FAQ
**Where did HM/Interviewer/Marketing go?** v1.1 backlog (bottom of MASTER_PLAN.md). The server keeps all 4 personas in its CAN map and the contract stubs their routes, so enabling them later is additive — we're deferring, not deleting.
**B and C both need a UI piece?** B owns `packages/ui`. C builds a local copy if urgent and you assign promotion to B.
**Claude asks permission constantly.** Safe default. Pre-approve safe commands (tests/lint) in `.claude/settings.json` if it annoys you; never destructive ones.
**Quality degrading mid-session?** Context is full: `/compact`, finish the task, `/clear`, next task fresh. Normal operation.
**A screen looks "better" than v8.** It's still wrong — parity first, improvements as flagged proposals to you.
