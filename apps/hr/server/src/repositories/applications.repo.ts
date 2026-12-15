/**
 * applications repository. Parameterized SQL only (invariant #10).
 *
 * Backs the interim quick-apply (insert + duplicate lookup) AND, as of 2.A.2, the full HR
 * read/rank/decision surface: the FIT-ranked per-role list, single-get, and the status/stage
 * decision write. The `re-score on go-live` flow (2.A.2) also reads a candidate's open applications
 * here. The immutable snapshot columns (`profile_snapshot_json`, `fit_breakdown_json`,
 * `scoring_version`) are written once at create; only `status`/`stage` mutate afterwards (a decision
 * is the sole writer) — the FIT snapshot is deliberately updatable ONLY via the explicit re-score
 * path for a quick-apply row that later gains a real profile, never via a decision.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

/** The `applications` table row, verbatim. */
export interface ApplicationRow {
  id: string;
  role_id: string;
  candidate_id: string;
  status: string;
  stage: string;
  why_message: string | null;
  /** Serialized CustomAnswer[] snapshotted at apply time (contract 1.26.0), or null. */
  custom_answers_json: string | null;
  profile_snapshot_json: string;
  fit_breakdown_json: string;
  fit_score: number;
  scoring_version: string;
  /** System-owned FIT-scoring lifecycle (V3.4): 'provisional' | 'complete' | 'failed'. */
  scoring_status: 'provisional' | 'complete' | 'failed';
  /** Background AI-scoring attempt count (V3.4); the retry cap is enforced in the runner. */
  ai_scoring_attempts: number;
  /** ISO timestamp of the most recent AI-scoring attempt (V3.4), or null before the first. */
  ai_last_attempt_at: string | null;
  created_at: string;
  updated_at: string;
}

/** The immutable snapshot columns an insert must supply (invariant #1). */
export interface ApplicationWriteFields {
  roleId: string;
  candidateId: string;
  /** Serialized CandidateProfile snapshot at apply time. */
  profileSnapshotJson: string;
  /** Serialized full FitBreakdown ({score,matched,version,breakdown,...}). */
  fitBreakdownJson: string;
  /** Denormalized score for ranking/aggregation (mirrors fitBreakdown.score). */
  fitScore: number;
  scoringVersion: string;
  /**
   * FIT-scoring lifecycle at create (V3.4). Defaults to `'complete'` (every fit-v1 apply is synchronous
   * and final); the fit-v3 apply path passes `'provisional'` so the AI layer can finalize in the
   * background. System-owned — never derived from client input.
   */
  scoringStatus?: 'provisional' | 'complete' | 'failed';
  whyMessage?: string;
  /** Serialized CustomAnswer[] (contract 1.26.0) — snapshotted answers to the role's custom questions. */
  customAnswersJson?: string;
}

/** Find an application for a (candidate, role) pair, or undefined. Backs the 409 duplicate check. */
export function findApplicationByCandidateAndRole(
  db: Db,
  candidateId: string,
  roleId: string,
): ApplicationRow | undefined {
  return db
    .prepare(`SELECT * FROM applications WHERE candidate_id = ? AND role_id = ?`)
    .get(candidateId, roleId) as ApplicationRow | undefined;
}

/**
 * Insert an application. Status/stage default to the create state (`new`/`applied`). The
 * `UNIQUE(candidate_id, role_id)` constraint is the source of truth for duplicates — callers should
 * pre-check with `findApplicationByCandidateAndRole` for a friendly 409, but a racing insert still
 * throws the constraint error (caught at the service). Returns the new row.
 */
export function insertApplication(db: Db, fields: ApplicationWriteFields): ApplicationRow {
  const id = newId('app');
  const now = nowIso();
  db.prepare(
    `INSERT INTO applications
       (id, role_id, candidate_id, status, stage, why_message, custom_answers_json,
        profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, scoring_status,
        created_at, updated_at)
     VALUES (@id, @role_id, @candidate_id, 'new', 'applied', @why_message, @custom_answers_json,
        @profile_snapshot_json, @fit_breakdown_json, @fit_score, @scoring_version, @scoring_status,
        @now, @now)`,
  ).run({
    id,
    role_id: fields.roleId,
    candidate_id: fields.candidateId,
    why_message: fields.whyMessage ?? null,
    custom_answers_json: fields.customAnswersJson ?? null,
    profile_snapshot_json: fields.profileSnapshotJson,
    fit_breakdown_json: fields.fitBreakdownJson,
    fit_score: fields.fitScore,
    scoring_version: fields.scoringVersion,
    scoring_status: fields.scoringStatus ?? 'complete',
    now,
  });
  return db.prepare(`SELECT * FROM applications WHERE id = ?`).get(id) as ApplicationRow;
}

/** Find one application by id, or undefined. Backs the single-get + the decision write. */
export function findApplicationById(db: Db, id: string): ApplicationRow | undefined {
  return db.prepare(`SELECT * FROM applications WHERE id = ?`).get(id) as
    ApplicationRow | undefined;
}

/** All of a candidate's applications, newest first. Backs the candidate's own MyApplications (2.B.4). */
export function findApplicationsForCandidate(db: Db, candidateId: string): ApplicationRow[] {
  return db
    .prepare(`SELECT * FROM applications WHERE candidate_id = ? ORDER BY created_at DESC, id DESC`)
    .all(candidateId) as ApplicationRow[];
}

/**
 * The set of candidate ids that have already applied to `roleId`. Backs the suggested-matches filter
 * (2.A.3): a pool candidate who already applied is surfaced in the Applications tab, not as a
 * "suggested" (not-yet-applied) match. Returns a Set for O(1) exclusion.
 */
export function findApplicantCandidateIdsForRole(db: Db, roleId: string): Set<string> {
  const rows = db
    .prepare(`SELECT DISTINCT candidate_id FROM applications WHERE role_id = ?`)
    .all(roleId) as { candidate_id: string }[];
  return new Set(rows.map((r) => r.candidate_id));
}

/**
 * List a role's applications for the HR ranked view. Sort is either `fit` (highest score first —
 * the default ApplicationsReceived order) or `recent` (newest first). In BOTH orders, quick-apply
 * rows with a profile-incomplete FIT placeholder must never outrank a genuinely-scored application
 * (a placeholder `fit_score` of 0 is not a real low score), so a secondary key pushes incomplete
 * profiles to the bottom regardless of sort. `profile_incomplete` is read from the stored breakdown
 * JSON — the single source of truth — via a NULL-safe JSON extract (`0` for a normal application).
 * Optional `status` filter. SQL is parameterized; the sort key is a fixed literal, never interpolated
 * user input.
 */
export function listApplicationsForRole(
  db: Db,
  roleId: string,
  opts: { sort: 'fit' | 'recent'; status?: string },
): ApplicationRow[] {
  const incompleteExpr = `COALESCE(json_extract(fit_breakdown_json, '$.profileIncomplete'), 0)`;
  const primary =
    opts.sort === 'recent' ? `created_at DESC, id DESC` : `fit_score DESC, created_at ASC, id ASC`;
  const where = opts.status
    ? `WHERE role_id = @roleId AND status = @status`
    : `WHERE role_id = @roleId`;
  return db
    .prepare(
      `SELECT * FROM applications
       ${where}
       ORDER BY ${incompleteExpr} ASC, ${primary}`,
    )
    .all({ roleId, status: opts.status }) as ApplicationRow[];
}

/**
 * List ALL applications across every role for the HR global view (CS2.6). Same FIT ranking + honest
 * incomplete-last ordering as the per-role list, plus optional `roleId`/`status` filters and
 * limit/offset paging. Returns the page rows + the total matching count (for pagination). SQL is
 * parameterized; the sort key is a fixed literal.
 */
export function listAllApplications(
  db: Db,
  opts: {
    sort: 'fit' | 'recent';
    roleId?: string;
    status?: string;
    /** TIR isolation: when set, only applications to roles this owner created. undefined = all (HR). */
    ownerScope?: string;
    limit: number;
    offset: number;
  },
): { rows: ApplicationRow[]; total: number } {
  const incompleteExpr = `COALESCE(json_extract(fit_breakdown_json, '$.profileIncomplete'), 0)`;
  const primary =
    opts.sort === 'recent' ? `created_at DESC, id DESC` : `fit_score DESC, created_at ASC, id ASC`;
  const clauses: string[] = [];
  if (opts.roleId) clauses.push('role_id = @roleId');
  if (opts.status) clauses.push('status = @status');
  // Only applications to roles the actor owns (subquery on roles.created_by).
  if (opts.ownerScope)
    clauses.push('role_id IN (SELECT id FROM roles WHERE created_by = @ownerScope)');
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const params = {
    roleId: opts.roleId,
    status: opts.status,
    ownerScope: opts.ownerScope,
    limit: opts.limit,
    offset: opts.offset,
  };

  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM applications ${where}`).get(params) as { c: number }
  ).c;
  const rows = db
    .prepare(
      `SELECT * FROM applications
       ${where}
       ORDER BY ${incompleteExpr} ASC, ${primary}
       LIMIT @limit OFFSET @offset`,
    )
    .all(params) as ApplicationRow[];
  return { rows, total };
}

/**
 * Update an application's `status` + `stage` together (they are two views of one row — see the
 * PipelineStage bijection in the contract) and bump `updated_at`. The immutable FIT/snapshot columns
 * are untouched. Returns the fresh row, or undefined if the id is unknown.
 */
export function updateApplicationStatusStage(
  db: Db,
  id: string,
  status: string,
  stage: string,
): ApplicationRow | undefined {
  db.prepare(
    `UPDATE applications SET status = @status, stage = @stage, updated_at = @now WHERE id = @id`,
  ).run({ id, status, stage, now: nowIso() });
  return findApplicationById(db, id);
}

/**
 * All of a candidate's applications that are still "open" — status `new` or `reviewed` (i.e. not yet
 * decided). Backs the re-score-on-go-live flow (2.A.2): when a quick-apply candidate later builds a
 * live profile, their un-decided applications are re-scored against a real breakdown. A decided
 * (shortlisted/rejected) application is deliberately left frozen.
 */
export function findOpenApplicationsForCandidate(db: Db, candidateId: string): ApplicationRow[] {
  return db
    .prepare(
      `SELECT * FROM applications
       WHERE candidate_id = @candidateId AND status IN ('new','reviewed')`,
    )
    .all({ candidateId }) as ApplicationRow[];
}

/**
 * Overwrite an application's stored FIT snapshot (breakdown JSON + denormalized score) and stamp the
 * scoring version. The ONLY sanctioned mutation of the FIT columns after create, used exclusively by
 * the re-score-on-go-live path for a quick-apply row that had no scorable profile. The profile
 * snapshot itself is also refreshed here (the row now has a real profile to snapshot). Bumps
 * `updated_at`. Returns the fresh row.
 */
export function updateApplicationScore(
  db: Db,
  id: string,
  fields: {
    profileSnapshotJson: string;
    fitBreakdownJson: string;
    fitScore: number;
    scoringVersion: string;
  },
): ApplicationRow | undefined {
  db.prepare(
    `UPDATE applications
       SET profile_snapshot_json = @profile_snapshot_json,
           fit_breakdown_json = @fit_breakdown_json,
           fit_score = @fit_score,
           scoring_version = @scoring_version,
           updated_at = @now
     WHERE id = @id`,
  ).run({
    id,
    profile_snapshot_json: fields.profileSnapshotJson,
    fit_breakdown_json: fields.fitBreakdownJson,
    fit_score: fields.fitScore,
    scoring_version: fields.scoringVersion,
    now: nowIso(),
  });
  return findApplicationById(db, id);
}

// ─────────────────────────── FIT v3 async scoring (V3.4) ───────────────────────────

/** The AI-scoring retry cap. After this many failed attempts a provisional row becomes `failed`. */
export const AI_SCORING_MAX_ATTEMPTS = 5;

/**
 * Finalize a provisional application's FIT score with the completed AI-evidence layer. IDEMPOTENT: the
 * `WHERE scoring_status = 'provisional'` clause IS the guard — a row already `complete`/`failed` matches
 * zero rows and this no-ops (returns undefined), so a setImmediate and a sweep racing on the same row
 * cannot double-write. Overwrites the breakdown JSON + denormalized score and sets the terminal
 * `scoring_status` (`'complete'`). Bumps `updated_at`. Returns the fresh row, or undefined if it no-op'd.
 */
export function finalizeAiScore(
  db: Db,
  id: string,
  fields: { fitBreakdownJson: string; fitScore: number; scoringStatus: 'complete' },
): ApplicationRow | undefined {
  const info = db
    .prepare(
      `UPDATE applications
         SET fit_breakdown_json = @fit_breakdown_json,
             fit_score = @fit_score,
             scoring_status = @scoring_status,
             updated_at = @now
       WHERE id = @id AND scoring_status = 'provisional'`,
    )
    .run({
      id,
      fit_breakdown_json: fields.fitBreakdownJson,
      fit_score: fields.fitScore,
      scoring_status: fields.scoringStatus,
      now: nowIso(),
    });
  return info.changes > 0 ? findApplicationById(db, id) : undefined;
}

/**
 * Record ONE background AI-scoring attempt on a still-provisional row: bump `ai_scoring_attempts`, stamp
 * `ai_last_attempt_at`, and — when the incremented count reaches `AI_SCORING_MAX_ATTEMPTS` — flip
 * `scoring_status` to the terminal `'failed'` (transient provider outage exhausted its retries). Also
 * guarded to `scoring_status = 'provisional'` so a row finalized by a racing writer is left untouched.
 * Returns the fresh row (or undefined if the row was no longer provisional).
 */
export function recordAiAttempt(db: Db, id: string, at: string): ApplicationRow | undefined {
  const info = db
    .prepare(
      `UPDATE applications
         SET ai_scoring_attempts = ai_scoring_attempts + 1,
             ai_last_attempt_at = @at,
             scoring_status = CASE
               WHEN ai_scoring_attempts + 1 >= @cap THEN 'failed'
               ELSE 'provisional'
             END,
             updated_at = @now
       WHERE id = @id AND scoring_status = 'provisional'`,
    )
    .run({ id, at, cap: AI_SCORING_MAX_ATTEMPTS, now: nowIso() });
  return info.changes > 0 ? findApplicationById(db, id) : undefined;
}

/**
 * The catch-up sweep's candidate set: every still-`provisional` row under the retry cap. Backoff (per-row
 * spacing by attempt count) is applied by the CALLER in JS against `ai_last_attempt_at` — the volumes are
 * small and a JS filter is clearer than a `julianday` ladder in SQL. Ordered oldest-attempt-first so the
 * longest-waiting rows are retried first.
 */
export function findProvisionalApplicationsUnderCap(db: Db): ApplicationRow[] {
  return db
    .prepare(
      `SELECT * FROM applications
         WHERE scoring_status = 'provisional' AND ai_scoring_attempts < @cap
       ORDER BY ai_last_attempt_at IS NULL DESC, ai_last_attempt_at ASC, created_at ASC`,
    )
    .all({ cap: AI_SCORING_MAX_ATTEMPTS }) as ApplicationRow[];
}

/**
 * Ops-only re-drive after a provider outage: reset a `failed` row back to `provisional` with a clean
 * attempt count so the sweep re-scores it. Guarded to `scoring_status = 'failed'` (never touches a
 * `complete` row). HR-invisible; invoked only by the dev/ops re-drive path, never the public API.
 * Returns the fresh row, or undefined if the row was not `failed`.
 */
export function resetFailedApplication(db: Db, id: string): ApplicationRow | undefined {
  const info = db
    .prepare(
      `UPDATE applications
         SET scoring_status = 'provisional', ai_scoring_attempts = 0, ai_last_attempt_at = NULL,
             updated_at = @now
       WHERE id = @id AND scoring_status = 'failed'`,
    )
    .run({ id, now: nowIso() });
  return info.changes > 0 ? findApplicationById(db, id) : undefined;
}

/** All `failed` application ids (ops re-drive with no id → re-drive every failed row). */
export function findFailedApplicationIds(db: Db): string[] {
  return (
    db.prepare(`SELECT id FROM applications WHERE scoring_status = 'failed'`).all() as {
      id: string;
    }[]
  ).map((r) => r.id);
}

// ───────────────────────────── aggregates (3.A.2 dashboard/pipeline) ─────────────────────────────

/** Total applications across all roles (dashboard `totalApplications`). */
/** `ownerScope` limits to applications on roles that owner created (undefined = all). */
export function countAllApplications(db: Db, ownerScope?: string): number {
  const where = ownerScope
    ? `WHERE role_id IN (SELECT id FROM roles WHERE created_by = @ownerScope)`
    : '';
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM applications ${where}`).get({ ownerScope }) as {
      n: number;
    }
  ).n;
}

/** Applications whose FIT score is ≥ `threshold` (dashboard `matchedApplications`). `ownerScope` limits to one TIR. */
export function countMatchedApplications(db: Db, threshold: number, ownerScope?: string): number {
  const ownerClause = ownerScope
    ? `AND role_id IN (SELECT id FROM roles WHERE created_by = @ownerScope)`
    : '';
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM applications WHERE fit_score >= @threshold ${ownerClause}`,
      )
      .get({ threshold, ownerScope }) as { n: number }
  ).n;
}

/**
 * A role's applications grouped by their current `stage` — one array per stage present, each row a
 * full `ApplicationRow`. Backs the PipelineBoard columns. Ordered fit-desc within a stage (the same
 * "best first" order HR sees in the ranked list; profile-incomplete rows sink last). Stages absent
 * from the result simply have no applications (the service fills empty columns for the v1 stage set).
 */
export function listApplicationsByStageForRole(
  db: Db,
  roleId: string,
): Map<string, ApplicationRow[]> {
  const incompleteExpr = `COALESCE(json_extract(fit_breakdown_json, '$.profileIncomplete'), 0)`;
  const rows = db
    .prepare(
      `SELECT * FROM applications
       WHERE role_id = @roleId
       ORDER BY stage, ${incompleteExpr} ASC, fit_score DESC, created_at ASC, id ASC`,
    )
    .all({ roleId }) as ApplicationRow[];
  const byStage = new Map<string, ApplicationRow[]>();
  for (const row of rows) {
    const list = byStage.get(row.stage) ?? [];
    list.push(row);
    byStage.set(row.stage, list);
  }
  return byStage;
}
