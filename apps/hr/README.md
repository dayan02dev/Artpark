# ARTPARK Talent & Hiring Engine

A talent-matching platform for ARTPARK. **v1 scope: three personas — Candidate (public Talent
Engine), HR/People (internal Hiring Engine), and Finance (job-posting approval).** The
[v8 prototypes](docs/prototypes/) are the UI spec; see [`CLAUDE.md`](CLAUDE.md) for scope,
conventions and invariants, and [`MASTER_PLAN.md`](MASTER_PLAN.md) for the build plan.

## Dev sign-in (ARTPARK single login)

Both portals sign in with the shared ARTPARK identity — the AP_os API over Supabase Auth
(`VITE_IDENTITY_API_URL`, default `http://localhost:8000`; its `FRONTEND_ORIGIN` must list both
`http://localhost:5173` and `http://localhost:5174`). The first sign-in is "First time here? Email me
a 6-digit code" → enter the code → create a password; after that, email + password. "Forgot
password?" emails a code, then asks for a new password. The emails come from that identity project,
not this repo's dev outbox.

The careers app (:5173/careers/) admits any verified email (a first sign-in creates the candidate).
The hiring portal (:5174) admits only staff issued in the backend (`create-admin-login.ts`,
`create-tir-login.ts`), and their HR-issued password keeps working: the server checks the identity
password, then the HR one, and issues the member's identity on that sign-in (set `IDENTITY_API_URL`
and `HR_PROVISION_KEY`, matching the AP_os API's `HR_PROVISION_KEY`). Staff codes go through
`POST /auth/hr/otp/request`, which only emails issued staff. Seeded:

| Persona | Email                 | Dev password  | Portal                                         |
| ------- | --------------------- | ------------- | ---------------------------------------------- |
| HR      | `sumangal@artpark.in` | `artpark-dev` | Publish roles, run the pool and pipeline       |
| TIR     | `nirav@artpark.in`    | `artpark-hm`  | The TIR portal: post roles, own-role data only |

**Finance approval flow:** HR authors a role (optionally AI-drafts the JD from a prompt) → submits it
with a proposed band → Finance reviews in their portal, can edit the JD + band, then approves or
returns with comments → only an **approved** role can be published to the public careers site. A
material edit (title, family, experience, band, JD bullets) to an approved/live role reverts it to
`submitted` for re-approval.

## Prerequisites

- Node **20+** (repo developed on Node 24)
- npm 10+

## Quickstart

```bash
npm install           # installs all workspaces + activates the git pre-commit hook
cp .env.example .env  # then edit as needed
npm run seed          # reset the local SQLite DB to v8 seed data (roles + candidates)
npm run dev           # start the API (talent :5173 / hiring :5174 wired in as apps land)
```

## Scripts (run from the repo root)

| Script                            | What it does                                                               |
| --------------------------------- | -------------------------------------------------------------------------- |
| `npm run dev`                     | Run the dev servers (API now; SPAs as Sessions B/C scaffold them)          |
| `npm run verify`                  | **build → lint → typecheck → test** — must pass before any merge           |
| `npm run build` / `build:deps`    | Build all workspaces / just the library packages (shared-types+api-client) |
| `npm run test`                    | Run all workspace test suites once (Vitest)                                |
| `npm run lint` / `lint:fix`       | ESLint across the repo                                                     |
| `npm run format` / `format:check` | Prettier                                                                   |
| `npm run seed`                    | Reset the local DB to seed data                                            |

> **Build runs first** in `verify`, and `dev`/`seed` auto-build their workspace deps first
> (`predev`/`preseed`). This is required on a fresh checkout: type-aware ESLint and `tsx` both
> resolve the `@artpark/*` packages through their compiled `dist/`, so those must exist before lint
> or the dev/seed scripts run. `npm install && npm run verify && npm run seed && npm run dev` works
> with no manual steps.

## Monorepo layout (npm workspaces)

| Path                     | Contents                                                    |
| ------------------------ | ----------------------------------------------------------- |
| `server/`                | Node + Express + better-sqlite3 (WAL) — the API             |
| `packages/shared-types/` | Types matching `docs/openapi.yaml` + WTW taxonomy constants |
| `packages/api-client/`   | Typed fetch client over the contract                        |
| `apps/talent-engine/`    | Candidate SPA (React + Vite) — _added by Session B_         |
| `apps/hiring-engine/`    | HR SPA — _added by Session C_                               |
| `docs/openapi.yaml`      | **The contract** — only Session A edits it                  |
| `docs/prototypes/`       | The v8 HTML files — read-only, the UI spec                  |

### Adding an app (Sessions B & C)

`apps/*` is **already in the workspace glob** (root `package.json` `workspaces`) and in the
Vitest `projects` glob (root `vitest.config.ts`), so scaffolding `apps/talent-engine` or
`apps/hiring-engine` does **not** require editing those root files — the glob picks the new
workspace up automatically on the next `npm install`. Until an app exists, `npm run dev` runs
the API only.

When you scaffold your app, the one root change you own is wiring it into the dev fan-out:

1. Add your app's `dev` server (Vite on :5173 for talent, :5174 for hiring) and give it a
   `dev` script in its own `package.json`.
2. Update the root `dev` script to run the API and the SPAs concurrently (add `concurrently`
   as a root devDep and fan out, e.g. `concurrently -n api,talent "npm run dev -w @artpark/server" "npm run dev -w @artpark/talent-engine"`).

The root `dev` script is the agreed integration seam for this — coordinate the edit rather
than each session overwriting the other's fan-out.

## Git hooks

`npm install` runs husky's `prepare` step, which installs a **pre-commit** hook that runs
`lint-staged` (ESLint `--fix` + Prettier on staged files). This repo may be checked out as a
**git worktree** — husky installs into the shared hooks directory, so running `npm install`
once in the worktree activates the hook.
