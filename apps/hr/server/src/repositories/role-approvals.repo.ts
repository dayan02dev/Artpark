/**
 * role_approvals repository (FIN.2) — the per-ROUND finance-approval ledger. Parameterized SQL only
 * (invariant #10); NO domain logic here (that lives in roles.service). One row per approval round;
 * rounds are appended, and a pending round is decided in place (decision/comments/band/hash filled).
 *
 * Band columns are stored as REAL LPA numbers (nullable); the mapper reassembles `SalaryBand` objects.
 * A round is PENDING while `decision IS NULL` and DECIDED once finance sets it — the single source of
 * truth for "does this role await a finance decision?".
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

/** The `role_approvals` table row, verbatim. */
export interface RoleApprovalRow {
  id: string;
  role_id: string;
  round_number: number;
  submitted_by: string | null;
  submitted_at: string;
  proposed_band_min: number | null;
  proposed_band_max: number | null;
  submission_notes: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision: string | null;
  finance_comments: string | null;
  edited_band_min: number | null;
  edited_band_max: number | null;
  material_hash: string | null;
  created_at: string;
  updated_at: string;
}

/** Fields to open a new approval round (HR submission, or a system-opened material-edit revert). */
export interface OpenRoundFields {
  roleId: string;
  submittedBy: string | null;
  proposedBandMin: number | null;
  proposedBandMax: number | null;
  submissionNotes: string | null;
}

/** Fields to decide a pending round (finance). */
export interface DecideRoundFields {
  decidedBy: string;
  decision: 'approved' | 'changes_requested';
  financeComments: string | null;
  editedBandMin: number | null;
  editedBandMax: number | null;
  materialHash: string | null;
}

/**
 * True when a role has entered the approval flow — i.e. has at least one approval round. Backs the
 * finance-scoped review read: finance may read a role's detail ONLY once it's been submitted, never
 * the whole role catalogue.
 */
export function hasApprovalRounds(db: Db, roleId: string): boolean {
  const row = db.prepare('SELECT 1 FROM role_approvals WHERE role_id = ? LIMIT 1').get(roleId) as
    { 1: number } | undefined;
  return row !== undefined;
}

/** The next round number for a role (1-based; max existing + 1). */
export function nextRoundNumber(db: Db, roleId: string): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(round_number), 0) AS n FROM role_approvals WHERE role_id = ?')
    .get(roleId) as { n: number };
  return row.n + 1;
}

/** Insert a new (pending) approval round. Returns the created row. */
export function openRound(db: Db, fields: OpenRoundFields): RoleApprovalRow {
  const id = newId('appr');
  const now = nowIso();
  const round = nextRoundNumber(db, fields.roleId);
  db.prepare(
    `INSERT INTO role_approvals
       (id, role_id, round_number, submitted_by, submitted_at, proposed_band_min, proposed_band_max,
        submission_notes, created_at, updated_at)
     VALUES
       (@id, @role_id, @round_number, @submitted_by, @submitted_at, @proposed_band_min,
        @proposed_band_max, @submission_notes, @now, @now)`,
  ).run({
    id,
    role_id: fields.roleId,
    round_number: round,
    submitted_by: fields.submittedBy,
    submitted_at: now,
    proposed_band_min: fields.proposedBandMin,
    proposed_band_max: fields.proposedBandMax,
    submission_notes: fields.submissionNotes,
    now,
  });
  return findRoundById(db, id)!;
}

/** The current PENDING round for a role (decision IS NULL), or undefined. */
export function findPendingRound(db: Db, roleId: string): RoleApprovalRow | undefined {
  return db
    .prepare(
      `SELECT * FROM role_approvals WHERE role_id = ? AND decision IS NULL
       ORDER BY round_number DESC LIMIT 1`,
    )
    .get(roleId) as RoleApprovalRow | undefined;
}

/** Decide a pending round in place. Returns the updated row (undefined if the id is gone). */
export function decideRound(
  db: Db,
  id: string,
  fields: DecideRoundFields,
): RoleApprovalRow | undefined {
  const now = nowIso();
  db.prepare(
    `UPDATE role_approvals
       SET decided_by = @decided_by, decided_at = @now, decision = @decision,
           finance_comments = @finance_comments, edited_band_min = @edited_band_min,
           edited_band_max = @edited_band_max, material_hash = @material_hash, updated_at = @now
     WHERE id = @id`,
  ).run({
    id,
    decided_by: fields.decidedBy,
    decision: fields.decision,
    finance_comments: fields.financeComments,
    edited_band_min: fields.editedBandMin,
    edited_band_max: fields.editedBandMax,
    material_hash: fields.materialHash,
    now,
  });
  return findRoundById(db, id);
}

/** Find one round by id, or undefined. */
export function findRoundById(db: Db, id: string): RoleApprovalRow | undefined {
  return db.prepare('SELECT * FROM role_approvals WHERE id = ?').get(id) as
    RoleApprovalRow | undefined;
}

/** All rounds for a role, oldest first (the full ledger). */
export function listRoundsForRole(db: Db, roleId: string): RoleApprovalRow[] {
  return db
    .prepare('SELECT * FROM role_approvals WHERE role_id = ? ORDER BY round_number ASC')
    .all(roleId) as RoleApprovalRow[];
}

/** The latest round for a role (pending or decided), or undefined — backs `Role.latestApproval`. */
export function latestRoundForRole(db: Db, roleId: string): RoleApprovalRow | undefined {
  return db
    .prepare('SELECT * FROM role_approvals WHERE role_id = ? ORDER BY round_number DESC LIMIT 1')
    .get(roleId) as RoleApprovalRow | undefined;
}

/**
 * The latest round for EACH of many roles, keyed by role_id (one query for a page of roles), so the
 * role list can embed `latestApproval` without an N+1. Uses a correlated max-round subquery.
 */
export function latestRoundsForRoles(db: Db, roleIds: string[]): Map<string, RoleApprovalRow> {
  const out = new Map<string, RoleApprovalRow>();
  if (roleIds.length === 0) return out;
  const placeholders = roleIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT ra.* FROM role_approvals ra
       WHERE ra.role_id IN (${placeholders})
         AND ra.round_number = (
           SELECT MAX(round_number) FROM role_approvals x WHERE x.role_id = ra.role_id
         )`,
    )
    .all(...roleIds) as RoleApprovalRow[];
  for (const r of rows) out.set(r.role_id, r);
  return out;
}

/** All PENDING rounds (decision IS NULL), newest submission first — the finance queue. */
export function listPendingRounds(db: Db): RoleApprovalRow[] {
  return db
    .prepare(
      `SELECT * FROM role_approvals WHERE decision IS NULL ORDER BY submitted_at DESC, round_number DESC`,
    )
    .all() as RoleApprovalRow[];
}

/** Recently DECIDED rounds, newest decision first, limited — the finance dashboard history. */
export function listRecentDecidedRounds(db: Db, limit: number): RoleApprovalRow[] {
  return db
    .prepare(
      `SELECT * FROM role_approvals WHERE decision IS NOT NULL ORDER BY decided_at DESC LIMIT ?`,
    )
    .all(limit) as RoleApprovalRow[];
}
