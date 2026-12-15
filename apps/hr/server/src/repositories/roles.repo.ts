/**
 * roles repository. Parameterized SQL only (invariant #10). `applicationsCount`/`matchesCount` are
 * DERIVED on read (COUNT over applications) rather than stored, to avoid drift — the applications
 * table is empty until task 2.A.2, so these read 0 for now. Enum columns already store the
 * contract's canonical code values (the migration CHECKs pin them), so no v8↔code mapping here.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';
// The matched-count threshold reads the ACTIVE scoring config (fit-v3 since the scoring-finalization
// flip). Importing the frozen config JSON is a data read (not a service dependency), so it doesn't
// cross the repo layering boundary.
import { FIT_CONFIG_V3 } from '../services/fit/fit.config.v3.js';

/** The `roles` table row, verbatim. */
export interface RoleRow {
  id: string;
  title: string;
  team: string | null;
  location: string | null;
  work_mode: string;
  job_type: string;
  experience: string;
  job_family: string;
  sub_family: string | null;
  status: string;
  allocation: string | null;
  jd_json: string | null;
  custom_questions_json: string | null;
  required_skills_json: string | null;
  nice_to_have_skills_json: string | null;
  salary_band_json: string | null;
  approved_material_hash: string | null;
  website: number;
  created_by: string | null; // users.id of the owning TIR / hiring manager (migration 015)
  tir_entity: string | null; // project/entity display label for the role (migration 015)
  tir_overview: string | null; // owning TIR company's one-line overview (migration 017)
  is_demo: number; // 1 = a demo/sample role: shown on careers but not applyable (migration 018)
  created_at: string;
  updated_at: string;
}

/** A role row plus its derived application/match counts. */
export interface RoleRowWithCounts extends RoleRow {
  applications_count: number;
  matches_count: number;
}

/** Fields settable on create/update (all optional except what create requires at the service). */
export interface RoleWriteFields {
  title?: string;
  team?: string | null;
  location?: string | null;
  work_mode?: string;
  job_type?: string;
  experience?: string;
  job_family?: string;
  sub_family?: string | null;
  jd_json?: string | null;
  custom_questions_json?: string | null;
  required_skills_json?: string | null;
  nice_to_have_skills_json?: string | null;
  salary_band_json?: string | null;
  created_by?: string | null;
  tir_entity?: string | null;
  tir_overview?: string | null;
}

const MATCHED_THRESHOLD = FIT_CONFIG_V3.matchedThreshold;

/** SELECT with derived counts. `?` binds the matched threshold. */
const WITH_COUNTS = `
  SELECT r.*,
    (SELECT COUNT(*) FROM applications a WHERE a.role_id = r.id) AS applications_count,
    (SELECT COUNT(*) FROM applications a WHERE a.role_id = r.id AND a.fit_score >= @threshold) AS matches_count
  FROM roles r`;

/** Insert a new role (defaults to draft). Returns the created row with counts. */
export function insertRole(
  db: Db,
  fields: Required<
    Pick<RoleWriteFields, 'title' | 'work_mode' | 'job_type' | 'experience' | 'job_family'>
  > &
    RoleWriteFields,
): RoleRowWithCounts {
  const id = newId('r');
  const now = nowIso();
  db.prepare(
    `INSERT INTO roles
       (id, title, team, location, work_mode, job_type, experience, job_family, sub_family,
        status, allocation, jd_json, custom_questions_json, required_skills_json, nice_to_have_skills_json,
        salary_band_json, created_by, tir_entity, tir_overview, website, created_at, updated_at)
     VALUES
       (@id, @title, @team, @location, @work_mode, @job_type, @experience, @job_family, @sub_family,
        'draft', NULL, @jd_json, @custom_questions_json, @required_skills_json, @nice_to_have_skills_json,
        @salary_band_json, @created_by, @tir_entity, @tir_overview, 0, @now, @now)`,
  ).run({
    id,
    title: fields.title,
    team: fields.team ?? null,
    location: fields.location ?? null,
    work_mode: fields.work_mode,
    job_type: fields.job_type,
    experience: fields.experience,
    job_family: fields.job_family,
    sub_family: fields.sub_family ?? null,
    jd_json: fields.jd_json ?? null,
    custom_questions_json: fields.custom_questions_json ?? null,
    required_skills_json: fields.required_skills_json ?? null,
    nice_to_have_skills_json: fields.nice_to_have_skills_json ?? null,
    salary_band_json: fields.salary_band_json ?? null,
    created_by: fields.created_by ?? null,
    tir_entity: fields.tir_entity ?? null,
    tir_overview: fields.tir_overview ?? null,
    now,
  });
  return findRoleById(db, id)!;
}

/** Find a role by id (with counts), or undefined. */
export function findRoleById(db: Db, id: string): RoleRowWithCounts | undefined {
  return db.prepare(`${WITH_COUNTS} WHERE r.id = @id`).get({ id, threshold: MATCHED_THRESHOLD }) as
    RoleRowWithCounts | undefined;
}

/**
 * List roles (with counts), optionally filtered by status, newest first, paginated.
 *
 * `ownerScope` enforces TIR data-isolation: when set (a TIR's user id), ONLY roles that TIR owns
 * (`created_by = ownerScope`) are returned. When undefined (HR), all roles are returned. This is the
 * single owner filter for the staff role list — every caller passes the actor's scope.
 */
export function listRoles(
  db: Db,
  opts: { status?: string; ownerScope?: string; limit: number; offset: number },
): { items: RoleRowWithCounts[]; total: number } {
  const clauses: string[] = [];
  if (opts.status) clauses.push(`r.status = @status`);
  if (opts.ownerScope) clauses.push(`r.created_by = @ownerScope`);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const items = db
    .prepare(
      `${WITH_COUNTS} ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT @limit OFFSET @offset`,
    )
    .all({
      threshold: MATCHED_THRESHOLD,
      status: opts.status,
      ownerScope: opts.ownerScope,
      limit: opts.limit,
      offset: opts.offset,
    }) as RoleRowWithCounts[];
  // COUNT with the same filters (the alias `r` is not needed without the counts subquery).
  const countClauses: string[] = [];
  if (opts.status) countClauses.push(`status = @status`);
  if (opts.ownerScope) countClauses.push(`created_by = @ownerScope`);
  const countWhere = countClauses.length ? `WHERE ${countClauses.join(' AND ')}` : '';
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM roles ${countWhere}`)
    .get({ status: opts.status, ownerScope: opts.ownerScope }) as { n: number };
  return { items, total: totalRow.n };
}

/** List public (live) roles, optional jobFamily/workMode filters, paginated. */
export function listLiveRoles(
  db: Db,
  opts: { jobFamily?: string; workMode?: string; limit: number; offset: number },
): { items: RoleRow[]; total: number } {
  const clauses = [`status = 'live'`];
  if (opts.jobFamily) clauses.push(`job_family = @jobFamily`);
  if (opts.workMode) clauses.push(`work_mode = @workMode`);
  const where = `WHERE ${clauses.join(' AND ')}`;
  const params = {
    jobFamily: opts.jobFamily,
    workMode: opts.workMode,
    limit: opts.limit,
    offset: opts.offset,
  };
  const items = db
    .prepare(
      `SELECT * FROM roles ${where} ORDER BY updated_at DESC, id DESC LIMIT @limit OFFSET @offset`,
    )
    .all(params) as RoleRow[];
  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM roles ${where}`).get(params) as {
    n: number;
  };
  return { items, total: totalRow.n };
}

/** Find a live role by id (public view), or undefined. */
export function findLiveRoleById(db: Db, id: string): RoleRow | undefined {
  return db.prepare(`SELECT * FROM roles WHERE id = ? AND status = 'live'`).get(id) as
    RoleRow | undefined;
}

/** Count of live roles (dashboard `jobsLive`). `ownerScope` limits to one TIR's roles (undefined = all). */
export function countLiveRoles(db: Db, ownerScope?: string): number {
  const where = ownerScope
    ? `WHERE status = 'live' AND created_by = @ownerScope`
    : `WHERE status = 'live'`;
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM roles ${where}`).get({ ownerScope }) as { n: number }
  ).n;
}

/** Apply a partial update to editable columns; bumps updated_at. Returns the updated row. */
export function updateRole(
  db: Db,
  id: string,
  fields: RoleWriteFields,
): RoleRowWithCounts | undefined {
  const cols: string[] = [];
  const params: Record<string, unknown> = { id, now: nowIso() };
  const set = (col: keyof RoleWriteFields) => {
    if (fields[col] !== undefined) {
      cols.push(`${col} = @${col}`);
      params[col] = fields[col];
    }
  };
  (
    [
      'title',
      'team',
      'location',
      'work_mode',
      'job_type',
      'experience',
      'job_family',
      'sub_family',
      'jd_json',
      'custom_questions_json',
      'required_skills_json',
      'nice_to_have_skills_json',
      'salary_band_json',
    ] as const
  ).forEach(set);
  if (cols.length > 0) {
    db.prepare(`UPDATE roles SET ${cols.join(', ')}, updated_at = @now WHERE id = @id`).run(params);
  }
  return findRoleById(db, id);
}

/** Set a role's lifecycle status. Returns the updated row. */
export function setRoleStatus(db: Db, id: string, status: string): RoleRowWithCounts | undefined {
  db.prepare(`UPDATE roles SET status = @status, updated_at = @now WHERE id = @id`).run({
    id,
    status,
    now: nowIso(),
  });
  return findRoleById(db, id);
}

/** Set status + website flag together (publish). Returns the updated row. */
export function setRoleStatusAndWebsite(
  db: Db,
  id: string,
  status: string,
  website: boolean,
): RoleRowWithCounts | undefined {
  db.prepare(
    `UPDATE roles SET status = @status, website = @website, updated_at = @now WHERE id = @id`,
  ).run({
    id,
    status,
    website: website ? 1 : 0,
    now: nowIso(),
  });
  return findRoleById(db, id);
}

/**
 * On finance APPROVAL: set status `approved`, write the AUTHORITATIVE salary band (what finance
 * approved — the effective edited??proposed band), and snapshot the material-fields hash (for the
 * re-approval guard). All three move together so the role is never approved without its authoritative
 * band + guard snapshot. Returns the updated row.
 */
export function setRoleApproved(
  db: Db,
  id: string,
  salaryBandJson: string | null,
  materialHash: string,
): RoleRowWithCounts | undefined {
  db.prepare(
    `UPDATE roles SET status = 'approved', salary_band_json = @salary_band_json,
       approved_material_hash = @material_hash, updated_at = @now WHERE id = @id`,
  ).run({ id, salary_band_json: salaryBandJson, material_hash: materialHash, now: nowIso() });
  return findRoleById(db, id);
}

/**
 * Set a role's status while CLEARING the approved-material-hash snapshot — used when a role leaves the
 * approved state (submit, return-to-draft, or a material-edit revert), so the guard's "has this changed
 * since approval?" baseline resets and a stale hash can't falsely mark a fresh round approved.
 */
export function setRoleStatusClearingApproval(
  db: Db,
  id: string,
  status: string,
): RoleRowWithCounts | undefined {
  db.prepare(
    `UPDATE roles SET status = @status, approved_material_hash = NULL, updated_at = @now WHERE id = @id`,
  ).run({ id, status, now: nowIso() });
  return findRoleById(db, id);
}

/**
 * PERMANENTLY delete a role and its dependent rows, in one transaction. narratives / ai_evidence /
 * role_marketing FK roles ON DELETE CASCADE, so they go automatically; `applications` and
 * `role_approvals` FK roles WITHOUT cascade, so they're cleared first or the role DELETE trips a
 * foreign-key constraint. `role_approvals` only exists after migration 008 (guarded). Candidates are
 * NOT touched — they're people who may have other applications. Returns true if a role was deleted.
 */
export function deleteRoleCascade(db: Db, id: string): boolean {
  const run = db.transaction((): boolean => {
    const exists = db.prepare(`SELECT 1 FROM roles WHERE id = ?`).get(id) !== undefined;
    if (!exists) return false;
    db.prepare(`DELETE FROM applications WHERE role_id = ?`).run(id);
    const hasRoleApprovals =
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='role_approvals'`)
        .get() !== undefined;
    if (hasRoleApprovals) {
      db.prepare(`DELETE FROM role_approvals WHERE role_id = ?`).run(id);
    }
    db.prepare(`DELETE FROM roles WHERE id = ?`).run(id);
    return true;
  });
  return run();
}

/** One per-TIR rollup row for the admin dashboard "By TIR" table. */
export interface TirSummaryRow {
  ownerId: string;
  ownerName: string;
  tirEntity: string | null;
  totalRoles: number;
  liveRoles: number;
  totalApplications: number;
  matchedApplications: number;
}

/**
 * Per-TIR summary for the ADMIN dashboard: for every TIR who owns at least one role (created_by not
 * null), their role counts + applicant counts. One query, no N+1. `threshold` is the matched cutoff
 * (fit_score >= threshold). HR-only — the service gates it; this is unscoped by design (admin view).
 */
export function tirSummary(db: Db, threshold: number): TirSummaryRow[] {
  return db
    .prepare(
      `SELECT
         u.id   AS ownerId,
         u.name AS ownerName,
         u.tir_entity AS tirEntity,
         COUNT(DISTINCT r.id) AS totalRoles,
         COUNT(DISTINCT CASE WHEN r.status = 'live' THEN r.id END) AS liveRoles,
         COUNT(a.id) AS totalApplications,
         COUNT(CASE WHEN a.fit_score >= @threshold THEN 1 END) AS matchedApplications
       FROM users u
       JOIN roles r ON r.created_by = u.id
       LEFT JOIN applications a ON a.role_id = r.id
       WHERE u.persona = 'hiring_manager'
       GROUP BY u.id, u.name, u.tir_entity
       ORDER BY totalApplications DESC, totalRoles DESC, u.name ASC`,
    )
    .all({ threshold }) as TirSummaryRow[];
}

/** One (owner, stage) cell of the aggregate pipeline summary. */
export interface PipelineStageCountRow {
  ownerId: string;
  ownerName: string;
  tirEntity: string | null;
  stage: string;
  n: number;
}

/**
 * Current pipeline-stage counts per TIR + stage across all roles (admin Pipeline overview, 1.25.0).
 * One row per (owner, stage) that has at least one application. The service pivots these into
 * per-company StageCounts + global totals. Unscoped (admin) — the service gates it HR-only.
 */
export function pipelineStageCountsByOwner(db: Db): PipelineStageCountRow[] {
  return db
    .prepare(
      `SELECT
         u.id         AS ownerId,
         u.name       AS ownerName,
         u.tir_entity AS tirEntity,
         a.stage      AS stage,
         COUNT(a.id)  AS n
       FROM users u
       JOIN roles r ON r.created_by = u.id
       JOIN applications a ON a.role_id = r.id
       WHERE u.persona = 'hiring_manager'
       GROUP BY u.id, u.name, u.tir_entity, a.stage`,
    )
    .all() as PipelineStageCountRow[];
}

/**
 * The role to open when the admin clicks a company row: each owner's most-recently-created role.
 * Returns a map ownerId → roleId. Only owners who have a role appear.
 */
export function latestRoleIdByOwner(db: Db): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT r.created_by AS ownerId, r.id AS roleId
       FROM roles r
       JOIN users u ON u.id = r.created_by AND u.persona = 'hiring_manager'
       WHERE r.id = (
         SELECT r2.id FROM roles r2
         WHERE r2.created_by = r.created_by
         ORDER BY r2.created_at DESC, r2.id DESC
         LIMIT 1
       )`,
    )
    .all() as Array<{ ownerId: string; roleId: string }>;
  return new Map(rows.map((r) => [r.ownerId, r.roleId]));
}
