/**
 * RE-IMPORT + deterministic re-score of the People & Culture Lead cohort. This is the DOCUMENTED
 * recovery path (docs/RUNBOOK.md): if the cohort is ever lost (a --force-wipe seed, a fresh DB, a
 * restored-then-stale backup), re-run this from the raw CSV to rebuild every candidate + application,
 * ranked and visible in the HR portal, then run `reimport:ai` to finalize the AI layer.
 *
 * Run:  npm run reimport:pc-lead                       (then: npm run reimport:ai)
 *   or  IMPORT_CSV=/path/to/file.csv npm run reimport:pc-lead
 *   or  IMPORT_RESUMES=/path/to/resumes npm run reimport:pc-lead   (optional résumé folder)
 *
 * Idempotent by email — safe to re-run; it UPDATES existing candidates, never duplicates. Steps:
 * (a) clear ai_evidence_cache (rubric may have changed; the cache key isn't keyed on rubric text);
 * (b) import the CSV; (c) score every P&C Lead application under the v3 DETERMINISTIC layer synchronously
 * (status 'provisional' — `reimport:ai` finalizes the AI layer to 'complete').
 */
import { existsSync } from 'node:fs';
import { getDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { nowIso } from '../ids.js';
import { runImport } from './import-applicants.js';
import { scoreCandidateV3 } from '../../services/fit/fit.service.v3.js';
import type { ScorableProfileV3, ScorableRoleV3 } from '../../services/fit/fit.service.v3.js';
import type { Role } from '@artpark/shared-types';

// process.env is an index-signature type, so keys must be read with bracket access.
const CSV = process.env['IMPORT_CSV'] ?? '../docs/imports/People & Culture Lead.csv';
const RESUMES = process.env['IMPORT_RESUMES'] ?? null; // optional résumé folder (enriches profiles).
const ROLE_ID = 'r_pc_lead';

function roleToScorableV3(row: {
  job_family: string;
  sub_family: string | null;
  work_mode: string;
  experience: string;
  salary_band_json: string | null;
  required_skills_json: string | null;
  nice_to_have_skills_json: string | null;
}): ScorableRoleV3 {
  // Build with conditional spreads so an ABSENT column omits the key entirely (never sets it to
  // `undefined`) — required under exactOptionalPropertyTypes, matching the production `roleToScorable`.
  const scorable: ScorableRoleV3 = {
    jobFamily: row.job_family as Role['jobFamily'],
    workMode: row.work_mode as Role['workMode'],
    experience: row.experience as Role['experience'],
    ...(row.sub_family ? { subFamily: row.sub_family as NonNullable<Role['subFamily']> } : {}),
    ...(row.salary_band_json
      ? { salaryBand: JSON.parse(row.salary_band_json) as NonNullable<Role['salaryBand']> }
      : {}),
    ...(row.required_skills_json
      ? { requiredSkills: JSON.parse(row.required_skills_json) as string[] }
      : {}),
    ...(row.nice_to_have_skills_json
      ? { niceToHaveSkills: JSON.parse(row.nice_to_have_skills_json) as string[] }
      : {}),
  };
  return scorable;
}

function main(): void {
  // Fail fast with a clear message (not a raw ENOENT) when the raw CSV is missing — this is the whole
  // recovery path, and its input is gitignored/single-machine.
  if (!existsSync(CSV)) {
    console.error(
      `[reimport] CSV not found: ${CSV}\n` +
        `  The applicant CSV is gitignored (real PII) — restore it to docs/imports/ or pass ` +
        `IMPORT_CSV=/path/to/file.csv. See docs/RUNBOOK.md.`,
    );
    process.exit(1);
  }
  const db = getDb();
  runMigrations(db);

  // (a) Clear the AI-evidence cache — the v3 rubric may have changed and the cache key isn't keyed
  // on rubric text, so any pre-flip cached scores would be stale.
  const cleared = db.prepare('DELETE FROM ai_evidence_cache').run().changes;
  console.log(`[flip] cleared ${cleared} ai_evidence_cache rows`);

  // (b) Import (idempotent by email; UPDATES, never duplicates). Optional résumé folder enriches profiles.
  const summary = runImport(db, {
    csvPath: CSV,
    roleId: ROLE_ID,
    ...(RESUMES ? { resumesDir: RESUMES } : {}),
  });
  console.log(
    `[import] created=${summary.created} updated=${summary.updated} apps=${summary.applicationsCreated} ` +
      `unparseableCTC=${summary.unparseableCtc} skipped=${summary.skippedNonImport}`,
  );

  // (c) Score every P&C Lead application under the v3 DETERMINISTIC layer, synchronously. Status stays
  // 'provisional' so the UI shows the deterministic subtotal (/55) until the AI layer finalizes.
  const roleRow = db
    .prepare(
      `SELECT job_family, sub_family, work_mode, experience, salary_band_json,
              required_skills_json, nice_to_have_skills_json FROM roles WHERE id = ?`,
    )
    .get(ROLE_ID) as Parameters<typeof roleToScorableV3>[0];
  const scorableRole = roleToScorableV3(roleRow);

  const apps = db
    .prepare(`SELECT id, profile_snapshot_json FROM applications WHERE role_id = ?`)
    .all(ROLE_ID) as { id: string; profile_snapshot_json: string }[];

  const now = nowIso();
  const update = db.prepare(
    `UPDATE applications SET fit_breakdown_json=@fit, fit_score=@score, scoring_version='fit-v3',
       scoring_status='provisional', updated_at=@now WHERE id=@id`,
  );
  let scored = 0;
  const tx = db.transaction(() => {
    for (const app of apps) {
      const profile = JSON.parse(app.profile_snapshot_json) as ScorableProfileV3;
      const fit = scoreCandidateV3(profile, scorableRole);
      update.run({ id: app.id, fit: JSON.stringify(fit), score: fit.score, now });
      scored += 1;
    }
  });
  tx();
  console.log(
    `[score] deterministic v3 scored ${scored} applications (provisional; AI layer to follow)`,
  );

  // A quick distribution peek at the deterministic subtotals (/55).
  const dist = db
    .prepare(
      `SELECT fit_score, COUNT(*) n FROM applications WHERE role_id=? GROUP BY fit_score ORDER BY fit_score DESC`,
    )
    .all(ROLE_ID) as { fit_score: number; n: number }[];
  console.log('[dist] deterministic /55:', dist.map((d) => `${d.fit_score}×${d.n}`).join(' '));
  console.log(
    '\nDone — open the HR portal; the P&C Lead role has all applications ranked (provisional).',
  );
}

main();
