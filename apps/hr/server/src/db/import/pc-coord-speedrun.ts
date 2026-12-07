/**
 * Import + deterministic re-score of the Project Coordinator & Administration cohort. Mirrors
 * speedrun.ts (the P&C Lead recovery path) for the new role:
 *   (0) ensure the `r_project_coord` role exists (idempotent upsert of the seed fixture — this import
 *       is self-contained and does not depend on a full re-seed);
 *   (1) import the Google-Form responses CSV (idempotent by email; UPDATES, never duplicates) —
 *       PC-specific column mapping. The CSV is produced from the source .xlsx by
 *       `scripts/xlsx-to-csv.py` (dependency-free); set PC_CSV to point at it;
 *   (2) score every application under the v3 DETERMINISTIC layer synchronously (status 'provisional';
 *       `pc-coord-ai-layer` finalizes the AI layer to 'complete').
 *
 * Run:  PC_CSV=/path/to/responses.csv tsx --env-file-if-exists=../.env src/db/import/pc-coord-speedrun.ts
 *   or  PC_CSV=... PC_RESUMES=/path/to/resumes tsx ... pc-coord-speedrun.ts
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { nowIso } from '../ids.js';
import { runPcImport } from './import-pc-applicants.js';
import { PROJECT_COORD_ROLE } from '../seed-data/project-coordinator-role.js';
import { scoreCandidateV3 } from '../../services/fit/fit.service.v3.js';
import type { ScorableProfileV3, ScorableRoleV3 } from '../../services/fit/fit.service.v3.js';
import type { Db } from '../index.js';
import type { Role } from '@artpark/shared-types';

const CSV =
  process.env['PC_CSV'] ??
  '../docs/imports/Project Coordinator & Administration (Responses).import.csv';
const RESUMES = process.env['PC_RESUMES'] ?? '../docs/imports/resuma';
const ROLE_ID = PROJECT_COORD_ROLE.id;

/** Upsert the Project Coordinator role fixture (idempotent — leaves an existing row's fields current). */
function ensureRole(db: Db, now: string): void {
  const r = PROJECT_COORD_ROLE;
  db.prepare(
    `INSERT INTO roles
       (id, title, team, location, work_mode, job_type, experience, job_family, sub_family,
        status, jd_json, required_skills_json, nice_to_have_skills_json, salary_band_json,
        website, created_at, updated_at)
     VALUES
       (@id, @title, @team, @location, @work_mode, @job_type, @experience, @job_family, @sub_family,
        'live', @jd, @req, @nice, @band, 1, @now, @now)
     ON CONFLICT(id) DO UPDATE SET
       title=@title, team=@team, location=@location, work_mode=@work_mode, job_type=@job_type,
       experience=@experience, job_family=@job_family, sub_family=@sub_family, status='live',
       jd_json=@jd, required_skills_json=@req, nice_to_have_skills_json=@nice, salary_band_json=@band,
       website=1, updated_at=@now`,
  ).run({
    id: r.id,
    title: r.title,
    team: r.team,
    location: r.location,
    work_mode: r.workMode,
    job_type: r.jobType,
    experience: r.experience,
    job_family: r.jobFamily,
    sub_family: r.subFamily,
    jd: JSON.stringify(r.jd),
    req: JSON.stringify(r.requiredSkills),
    nice: JSON.stringify(r.niceToHaveSkills),
    band: JSON.stringify(r.band),
    now,
  });
}

function roleToScorableV3(row: {
  job_family: string;
  sub_family: string | null;
  work_mode: string;
  experience: string;
  salary_band_json: string | null;
  required_skills_json: string | null;
  nice_to_have_skills_json: string | null;
}): ScorableRoleV3 {
  return {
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
}

function main(): void {
  if (!existsSync(CSV)) {
    console.error(
      `[pc-import] responses CSV not found: ${CSV}\n` +
        `  Produce it from the .xlsx first: python3 scripts/xlsx-to-csv.py ` +
        `"docs/imports/Project Coordinator & Administration (Responses).xlsx" > "${CSV}"\n` +
        `  or set PC_CSV=/path/to/responses.csv`,
    );
    process.exit(1);
  }
  const db = getDb();
  runMigrations(db);
  const now = nowIso();

  // (0) ensure the role.
  ensureRole(db, now);
  console.log(`[role] ensured ${ROLE_ID} (${PROJECT_COORD_ROLE.title}) live`);

  // (1) import.
  const summary = runPcImport(db, {
    csvPath: resolve(CSV),
    roleId: ROLE_ID,
    ...(existsSync(resolve(RESUMES)) ? { resumesDir: resolve(RESUMES) } : {}),
  });
  console.log(
    `[import] created=${summary.created} updated=${summary.updated} apps=${summary.applicationsCreated} ` +
      `missingResumes=${summary.missingResumes} skipped=${summary.skippedNonImport} total=${summary.total}`,
  );
  if (summary.issues.length) {
    console.log(`[import] data-quality notes (${summary.issues.length}):`);
    for (const it of summary.issues.slice(0, 40))
      console.log(`  • ${it.name || it.email}: ${it.notes.join('; ')}`);
    if (summary.issues.length > 40) console.log(`  …and ${summary.issues.length - 40} more`);
  }

  // (2) deterministic v3 score.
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

  const dist = db
    .prepare(
      `SELECT fit_score, COUNT(*) n FROM applications WHERE role_id=? GROUP BY fit_score ORDER BY fit_score DESC`,
    )
    .all(ROLE_ID) as { fit_score: number; n: number }[];
  console.log('[dist] deterministic /55:', dist.map((d) => `${d.fit_score}×${d.n}`).join(' '));
  console.log(
    '\nDone — the Project Coordinator role is ranked (provisional). Run the AI layer next.',
  );
}

main();
