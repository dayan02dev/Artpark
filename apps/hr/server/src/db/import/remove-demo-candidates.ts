/**
 * Remove the original DEMO / seed candidates from the pool (so they stop polluting the Candidate Pool
 * and the "Suggested matches" tab). These are the seed set shipped with the app: stable ids `c01`…`cNN`
 * and `c_edge*` (from server/src/db/seed-data/). They are NOT real people.
 *
 * SAFETY: this targets ONLY the seed ids, and additionally NEVER deletes a candidate who has an
 * application (a real applicant) or a provenance.source (a real import). So a self-signed-up candidate
 * (`c_<uuid>`) or a Google-Form applicant is always kept, even if their profile lacks provenance.
 * Their applications (demo candidates have none) go too. One transaction; DRY_RUN=1 previews.
 *
 * Run:  DATABASE_PATH=... npx tsx --env-file-if-exists=../.env src/db/import/remove-demo-candidates.ts
 *       (DRY_RUN=1 ... for a preview)
 */
import { openDb } from '../index.js';

export interface RemoveDemoResult {
  candidatesKept: number;
  candidatesDeleted: number;
  applicationsDeleted: number;
}

export function removeDemoCandidates(
  db: ReturnType<typeof openDb>,
  dryRun = false,
): RemoveDemoResult {
  // Seed/demo candidates only: ids like 'c01'…'c99' (a digit right after 'c') or 'c_edge…'. A real
  // self-signup is 'c_<uuid>' (a letter/hyphen after 'c_'), so it never matches. Extra guards below
  // (no application, no provenance) make this doubly safe against catching a real person.
  const deletable = db
    .prepare(
      `SELECT c.id FROM candidates c
        WHERE (c.id GLOB 'c[0-9]*' OR c.id LIKE 'c_edge%')
          AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.candidate_id = c.id)
          AND COALESCE(json_extract(c.profile_json, '$.provenance.source'), '') != 'google_form_import'`,
    )
    .all() as Array<{ id: string }>;
  const ids = deletable.map((c) => c.id);

  const total = (db.prepare(`SELECT COUNT(*) n FROM candidates`).get() as { n: number }).n;
  const appsToDelete = ids.length
    ? (
        db
          .prepare(
            `SELECT COUNT(*) n FROM applications WHERE candidate_id IN (${ids.map(() => '?').join(',')})`,
          )
          .get(...ids) as { n: number }
      ).n
    : 0;

  const result: RemoveDemoResult = {
    candidatesKept: total - ids.length,
    candidatesDeleted: ids.length,
    applicationsDeleted: appsToDelete,
  };
  if (dryRun) return result;

  // candidate_signals_cache + applications FK candidates WITHOUT cascade, so clear those child rows
  // first or the candidate DELETE trips a foreign-key constraint. (Guard each table's existence —
  // candidate_signals_cache only exists after migration 010.) narratives/ai-evidence cascade off roles,
  // not candidates, so they're not a concern here.
  const hasSignals =
    db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='candidate_signals_cache'`,
      )
      .get() !== undefined;
  const run = db.transaction(() => {
    for (const id of ids) {
      if (hasSignals) {
        db.prepare(`DELETE FROM candidate_signals_cache WHERE candidate_id = ?`).run(id);
      }
      db.prepare(`DELETE FROM applications WHERE candidate_id = ?`).run(id);
      db.prepare(`DELETE FROM candidates WHERE id = ?`).run(id);
    }
  });
  run();
  return result;
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  const dryRun = process.env['DRY_RUN'] === '1';
  const r = removeDemoCandidates(db, dryRun);
  console.log(
    `${dryRun ? '[DRY RUN] would ' : ''}${dryRun ? 'delete' : 'deleted'} ${r.candidatesDeleted} demo candidates ` +
      `(+${r.applicationsDeleted} applications); kept ${r.candidatesKept} real candidates.`,
  );
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('remove-demo-candidates.ts')) {
  main();
}
