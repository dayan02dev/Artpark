/**
 * Backfill résumé FILES for the imported cohort (contract 1.13.0). Résumé enrichment (enrich-resumes.ts)
 * parsed the résumés into profile fields but never stored the original PDF/DOCX. This script attaches
 * the actual files so HR can view + download them:
 *   1. Load the imported cohort {id, email, name}.
 *   2. Match résumé files in a folder to candidates (reuses match-resumes.ts — same logic as enrichment).
 *   3. For each match: copy the file into STORAGE_DIR/resumes/{candidateId}/<rf_id>.<ext> and set
 *      `profile.resumeFile` (bumping nothing else — this does NOT re-score or change profileVersion).
 *   4. Report matched / unmatched / already-had-a-file.
 *
 * Idempotent: a candidate who already has `resumeFile` is skipped (re-runs don't duplicate).
 * DRY RUN: BACKFILL_RESUMES_DRY_RUN=1 → match + report, write nothing.
 *
 *   RESUMES_DIR=/path/to/resumes npm run backfill:resume-files
 *   BACKFILL_RESUMES_DRY_RUN=1 RESUMES_DIR=... npm run backfill:resume-files
 */
import { readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { getDb } from '../index.js';
import { storeResumeBuffer, type ResumeExt } from '../../services/storage.service.js';
import { matchResumes, type CohortCandidate } from './match-resumes.js';

const IMPORT_SOURCE = 'google_form_import';
const DRY_RUN = process.env['BACKFILL_RESUMES_DRY_RUN'] === '1';
const RESUMES_DIR = resolve(
  process.env['RESUMES_DIR'] ?? resolve(process.cwd(), '../docs/imports/resumes'),
);

/**
 * Load the imported cohort as {id, email, name} for matching. Optionally SCOPED to one import role
 * (env `IMPORT_ROLE`) so a run only matches résumés to that role's cohort — essential when multiple
 * import cohorts share the DB and a résumé folder belongs to just one of them (otherwise a name-token
 * match could attach a file to a similarly-named candidate from a DIFFERENT cohort).
 */
function loadCohort(db: ReturnType<typeof getDb>): CohortCandidate[] {
  const roleScope = process.env['IMPORT_ROLE'];
  const rows = roleScope
    ? (db
        .prepare(
          `SELECT id, email, profile_json FROM candidates
           WHERE COALESCE(json_extract(profile_json, '$.provenance.source'), '') = ?
             AND COALESCE(json_extract(profile_json, '$.provenance.importRole'), '') = ?`,
        )
        .all(IMPORT_SOURCE, roleScope) as {
        id: string;
        email: string | null;
        profile_json: string;
      }[])
    : (db
        .prepare(
          `SELECT id, email, profile_json FROM candidates
           WHERE COALESCE(json_extract(profile_json, '$.provenance.source'), '') = ?`,
        )
        .all(IMPORT_SOURCE) as { id: string; email: string | null; profile_json: string }[]);
  return rows.map((r) => {
    const p = JSON.parse(r.profile_json) as { firstName?: string; lastName?: string };
    return {
      id: r.id,
      email: (r.email ?? '').toLowerCase(),
      name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(),
    };
  });
}

function extOf(fileName: string): ResumeExt | null {
  const e = extname(fileName).toLowerCase().slice(1);
  if (e === 'pdf' || e === 'doc' || e === 'docx') return e;
  return null;
}

async function main(): Promise<void> {
  const db = getDb();
  const cohort = loadCohort(db);
  const report = matchResumes(RESUMES_DIR, cohort);

  console.log(
    `[backfill-resumes] dir=${RESUMES_DIR}\n` +
      `  files=${report.fileCount} cohort=${report.candidateCount} ` +
      `matched=${report.matches.length} unmatched=${report.unmatchedFiles.length} ` +
      `noFile=${report.candidatesWithoutResume.length}${DRY_RUN ? '  (DRY RUN)' : ''}`,
  );

  let attached = 0;
  let skippedHadFile = 0;
  let skippedBadExt = 0;

  for (const m of report.matches) {
    const row = db
      .prepare(`SELECT profile_json FROM candidates WHERE id = ?`)
      .get(m.candidateId) as { profile_json: string } | undefined;
    if (!row) continue;
    const profile = JSON.parse(row.profile_json) as Record<string, unknown> & {
      resumeFile?: { id?: string };
    };
    if (profile.resumeFile?.id) {
      skippedHadFile++;
      continue; // idempotent — already attached
    }
    const ext = extOf(m.fileName);
    if (!ext) {
      skippedBadExt++;
      console.log(`  SKIP (unsupported ext): ${m.fileName}`);
      continue;
    }
    console.log(`  ${m.method.padEnd(12)} ${m.name}  ←  ${m.fileName}`);
    if (DRY_RUN) continue;

    const buffer = readFileSync(m.file);
    const descriptor = await storeResumeBuffer(m.candidateId, buffer, ext, basename(m.fileName));
    profile.resumeFile = descriptor;
    profile['resumeUploaded'] = true;
    db.prepare(`UPDATE candidates SET profile_json = ?, updated_at = ? WHERE id = ?`).run(
      JSON.stringify(profile),
      new Date().toISOString(),
      m.candidateId,
    );
    attached++;
  }

  console.log(
    `[backfill-resumes] done — attached=${attached} skipped(hadFile)=${skippedHadFile} ` +
      `skipped(badExt)=${skippedBadExt}${DRY_RUN ? '  (DRY RUN — nothing written)' : ''}`,
  );
  if (report.unmatchedFiles.length) {
    console.log('  UNMATCHED FILES:');
    for (const u of report.unmatchedFiles) console.log(`    - ${u.fileName} (${u.reason})`);
  }
  if (report.candidatesWithoutResume.length) {
    console.log(`  CANDIDATES WITH NO FILE (${report.candidatesWithoutResume.length}):`);
    for (const c of report.candidatesWithoutResume) console.log(`    - ${c.name} <${c.email}>`);
  }
}

main().catch((err: unknown) => {
  console.error('[backfill-resumes] FAILED:', err);
  process.exit(1);
});
