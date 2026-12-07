/**
 * Wipe the system to a clean slate for the TIR launch, KEEPING ONLY the two real applicant cohorts
 * (visible to the HR admin only — no TIR owns them).
 *
 * KEEPS:   roles `r_pc_lead` (People & Culture Lead) + `r_project_coord` (Project Coordinator &
 *          Administration), their applications, and every candidate with a surviving application to a
 *          kept role (the real Google-Form applicants).
 * DELETES: every OTHER role + its applications (all TIR-owned roles, the demo ARTPARK roles, etc.), and
 *          every candidate left with no surviving application and no live platform profile (demo/test
 *          candidates). A real self-signed-up LIVE candidate with a platform profile is NOT deleted even
 *          with no application — they chose to be on the platform.
 *
 * The kept roles have `created_by = NULL`, so NO TIR can see them (data isolation) — only the HR admin.
 *
 * SAFE: one transaction; DRY_RUN=1 reports what WOULD change without touching the DB. Back up the DB
 * before running on production.
 *
 * Run:  DATABASE_PATH=... npx tsx --env-file-if-exists=../.env src/db/import/wipe-except-real-cohorts.ts
 *       (DRY_RUN=1 ... for a preview)
 */
import { openDb } from '../index.js';

const KEEP_ROLE_IDS = ['r_pc_lead', 'r_project_coord'];

export interface WipeResult {
  rolesKept: number;
  rolesDeleted: number;
  applicationsKept: number;
  applicationsDeleted: number;
  candidatesDeleted: number;
  candidatesKept: number;
}

export function wipeExceptRealCohorts(db: ReturnType<typeof openDb>, dryRun = false): WipeResult {
  const ph = KEEP_ROLE_IDS.map(() => '?').join(',');

  const rolesKept = (
    db.prepare(`SELECT COUNT(*) n FROM roles WHERE id IN (${ph})`).get(...KEEP_ROLE_IDS) as {
      n: number;
    }
  ).n;
  const rolesDeleted = (
    db.prepare(`SELECT COUNT(*) n FROM roles WHERE id NOT IN (${ph})`).get(...KEEP_ROLE_IDS) as {
      n: number;
    }
  ).n;
  const appsKept = (
    db
      .prepare(`SELECT COUNT(*) n FROM applications WHERE role_id IN (${ph})`)
      .get(...KEEP_ROLE_IDS) as { n: number }
  ).n;
  const appsDeleted = (
    db
      .prepare(`SELECT COUNT(*) n FROM applications WHERE role_id NOT IN (${ph})`)
      .get(...KEEP_ROLE_IDS) as { n: number }
  ).n;

  // A candidate is deletable when, AFTER removing the non-kept applications, they have NO surviving
  // application to a kept role AND are not a real live platform profile (status='live' with a real
  // profile). Import-provenanced applicants to a kept role survive (they keep an application); test
  // candidates (applied only to deleted roles, never went live) are removed.
  const deletableCandidates = db
    .prepare(
      `SELECT id FROM candidates c
        WHERE NOT EXISTS (
                SELECT 1 FROM applications a
                 WHERE a.candidate_id = c.id AND a.role_id IN (${ph})
              )
          AND c.status != 'live'`,
    )
    .all(...KEEP_ROLE_IDS) as Array<{ id: string }>;
  const candidatesKept =
    (db.prepare(`SELECT COUNT(*) n FROM candidates`).get() as { n: number }).n -
    deletableCandidates.length;

  const result: WipeResult = {
    rolesKept,
    rolesDeleted,
    applicationsKept: appsKept,
    applicationsDeleted: appsDeleted,
    candidatesDeleted: deletableCandidates.length,
    candidatesKept,
  };
  if (dryRun) return result;

  const run = db.transaction(() => {
    // Remove every application NOT on a kept role.
    db.prepare(`DELETE FROM applications WHERE role_id NOT IN (${ph})`).run(...KEEP_ROLE_IDS);
    // Remove the now-orphaned test candidates (any remaining applications they had were to deleted roles).
    for (const c of deletableCandidates) {
      db.prepare(`DELETE FROM applications WHERE candidate_id = ?`).run(c.id);
      db.prepare(`DELETE FROM candidates WHERE id = ?`).run(c.id);
    }
    // Clear child rows that FK to roles WITHOUT ON DELETE CASCADE, for the roles we're deleting, so the
    // role DELETE doesn't trip a foreign-key constraint. (narratives/ai-evidence/marketing cascade; the
    // approval-round ledger does NOT.) `role_approvals` is only present after migration 008.
    const hasRoleApprovals =
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='role_approvals'`)
        .get() !== undefined;
    if (hasRoleApprovals) {
      db.prepare(`DELETE FROM role_approvals WHERE role_id NOT IN (${ph})`).run(...KEEP_ROLE_IDS);
    }
    // Remove every role except the two kept ones (cascade clears narratives/ai-evidence/marketing).
    db.prepare(`DELETE FROM roles WHERE id NOT IN (${ph})`).run(...KEEP_ROLE_IDS);
  });
  run();
  return result;
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  const dryRun = process.env['DRY_RUN'] === '1';
  const r = wipeExceptRealCohorts(db, dryRun);
  console.log(
    `${dryRun ? '[DRY RUN] would ' : ''}keep ${r.rolesKept} roles / ${r.applicationsKept} applications; ` +
      `${dryRun ? 'delete' : 'deleted'} ${r.rolesDeleted} roles, ${r.applicationsDeleted} applications, ` +
      `${r.candidatesDeleted} candidates. Candidates kept: ${r.candidatesKept}.`,
  );
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('wipe-except-real-cohorts.ts')) {
  main();
}
