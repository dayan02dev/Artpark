/**
 * Remove SYNTHETIC (demo/seed) job data so the TIR portal starts fresh — while PRESERVING the real
 * imported applicant cohorts.
 *
 * DELETES: the 12 V8 demo roles (r01–r12), their applications, and the demo/seed candidates
 *          (c01–c16, c_qa_demo) that are NOT import-provenanced.
 * KEEPS:   r_pc_lead + r_project_coord (the real roles the Google-Form applicants applied to) and every
 *          candidate with provenance.source = 'google_form_import' + their applications.
 *
 * SAFE: a candidate is deleted ONLY if they are a known demo id AND not import-provenanced AND have no
 * remaining applications to a kept role. Everything runs in one transaction; a dry run (DRY_RUN=1)
 * reports what WOULD be removed without touching the DB.
 *
 * Run (local):  DATABASE_PATH=server/server/db/artpark.db \
 *                 npx tsx --env-file-if-exists=../.env src/db/import/cleanup-synthetic-data.ts
 *       dry run: DRY_RUN=1 ... cleanup-synthetic-data.ts
 */
import { openDb } from '../index.js';

const DEMO_ROLE_IDS = [
  'r01',
  'r02',
  'r03',
  'r04',
  'r05',
  'r06',
  'r07',
  'r08',
  'r09',
  'r10',
  'r11',
  'r12',
];
const DEMO_CANDIDATE_IDS = [
  'c01',
  'c02',
  'c03',
  'c04',
  'c05',
  'c06',
  'c07',
  'c08',
  'c09',
  'c10',
  'c11',
  'c12',
  'c13',
  'c14',
  'c15',
  'c16',
  'c_qa_demo',
];

export interface CleanupResult {
  rolesDeleted: number;
  applicationsDeleted: number;
  candidatesDeleted: number;
  keptImportedCandidates: number;
}

/** Run the cleanup. When `dryRun`, counts what would be removed but makes no changes. */
export function cleanupSyntheticData(db: ReturnType<typeof openDb>, dryRun = false): CleanupResult {
  const placeholders = (ids: string[]) => ids.map(() => '?').join(',');

  const countApps = db
    .prepare(
      `SELECT COUNT(*) AS n FROM applications WHERE role_id IN (${placeholders(DEMO_ROLE_IDS)})`,
    )
    .get(...DEMO_ROLE_IDS) as { n: number };
  const countRoles = db
    .prepare(`SELECT COUNT(*) AS n FROM roles WHERE id IN (${placeholders(DEMO_ROLE_IDS)})`)
    .get(...DEMO_ROLE_IDS) as { n: number };

  // Demo candidates we may delete: a known demo id, NOT import-provenanced, and with no application
  // left to a role we are keeping (belt-and-braces — demo candidates only applied to demo roles).
  const deletableCandidates = db
    .prepare(
      `SELECT id FROM candidates
        WHERE id IN (${placeholders(DEMO_CANDIDATE_IDS)})
          AND COALESCE(json_extract(profile_json, '$.provenance.source'), '') != 'google_form_import'
          AND NOT EXISTS (
            SELECT 1 FROM applications a
             WHERE a.candidate_id = candidates.id
               AND a.role_id NOT IN (${placeholders(DEMO_ROLE_IDS)})
          )`,
    )
    .all(...DEMO_CANDIDATE_IDS, ...DEMO_ROLE_IDS) as Array<{ id: string }>;

  const keptImported = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM candidates
          WHERE COALESCE(json_extract(profile_json, '$.provenance.source'), '') = 'google_form_import'`,
      )
      .get() as { n: number }
  ).n;

  const result: CleanupResult = {
    rolesDeleted: countRoles.n,
    applicationsDeleted: countApps.n,
    candidatesDeleted: deletableCandidates.length,
    keptImportedCandidates: keptImported,
  };

  if (dryRun) return result;

  const run = db.transaction(() => {
    db.prepare(`DELETE FROM applications WHERE role_id IN (${placeholders(DEMO_ROLE_IDS)})`).run(
      ...DEMO_ROLE_IDS,
    );
    for (const c of deletableCandidates) {
      // Any remaining applications for this demo candidate are to demo roles (already gone) — remove
      // the row cleanly. Audit rows reference ids as free text (no FK), so they are untouched.
      db.prepare(`DELETE FROM applications WHERE candidate_id = ?`).run(c.id);
      db.prepare(`DELETE FROM candidates WHERE id = ?`).run(c.id);
    }
    db.prepare(`DELETE FROM roles WHERE id IN (${placeholders(DEMO_ROLE_IDS)})`).run(
      ...DEMO_ROLE_IDS,
    );
  });
  run();
  return result;
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  const dryRun = process.env['DRY_RUN'] === '1';
  const r = cleanupSyntheticData(db, dryRun);
  console.log(
    `${dryRun ? '[DRY RUN] would delete' : 'deleted'}: ${r.rolesDeleted} demo roles, ` +
      `${r.applicationsDeleted} applications, ${r.candidatesDeleted} demo candidates. ` +
      `Kept ${r.keptImportedCandidates} imported (google_form_import) candidates.`,
  );
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('cleanup-synthetic-data.ts')) {
  main();
}
