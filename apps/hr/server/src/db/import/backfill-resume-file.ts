/**
 * Backfill the `resumeFile` pointer on candidate profiles whose résumé was uploaded + stored on disk
 * but never recorded on the profile (the step-4 client bug that dropped resumeFile). Without this
 * pointer, GET /candidates/:id/resume 404s and HR/TIR see "No résumé on record".
 *
 * For each candidate with resumeUploaded=true and NO resumeFile on profile: look in the résumé storage
 * dir (STORAGE/resumes/<candidateId>/). If a file exists, set profile.resumeFile to the MOST RECENT
 * one (by mtime), filling {id, filename, contentType, size, url}. Never overwrites an existing
 * resumeFile. Safe: parameterized, DRY_RUN=1 previews. Back up the DB first.
 *
 * Run:  DATABASE_PATH=... STORAGE_DIR=/home/ubuntu/artpark-data/storage \
 *         npx tsx --env-file-if-exists=../.env src/db/import/backfill-resume-file.ts
 *       (DRY_RUN=1 ... to preview)
 */
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { openDb } from '../index.js';
import { nowIso } from '../ids.js';

const CONTENT_TYPE: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface BackfillResult {
  candidatesFixed: number;
  candidatesNoFile: number;
}

export function backfillResumeFile(
  db: ReturnType<typeof openDb>,
  storageRoot: string,
  dryRun = false,
): BackfillResult {
  const resumesDir = join(storageRoot, 'resumes');
  const rows = db
    .prepare(
      `SELECT id, profile_json FROM candidates
        WHERE json_extract(profile_json, '$.resumeFile.id') IS NULL
          AND json_extract(profile_json, '$.resumeUploaded') = 1`,
    )
    .all() as Array<{ id: string; profile_json: string }>;

  const result: BackfillResult = { candidatesFixed: 0, candidatesNoFile: 0 };
  const now = nowIso();
  const update = db.prepare(
    `UPDATE candidates SET profile_json = @pj, updated_at = @now WHERE id = @id`,
  );

  const apply = db.transaction(() => {
    for (const row of rows) {
      const dir = join(resumesDir, row.id);
      if (!existsSync(dir)) {
        result.candidatesNoFile += 1;
        continue;
      }
      const files = readdirSync(dir).filter((f) => /\.(pdf|docx?|doc)$/i.test(f));
      if (files.length === 0) {
        result.candidatesNoFile += 1;
        continue;
      }
      // Most recent by mtime (a re-upload leaves older files behind).
      const latest = files
        .map((f) => ({ f, m: statSync(join(dir, f)).mtimeMs, s: statSync(join(dir, f)).size }))
        .sort((a, b) => b.m - a.m)[0]!;
      const ext = extname(latest.f).slice(1).toLowerCase();
      const profile = JSON.parse(row.profile_json) as Record<string, unknown>;
      const first = typeof profile['firstName'] === 'string' ? profile['firstName'] : '';
      profile['resumeFile'] = {
        id: latest.f, // the on-disk filename IS the id (see storage.service resolveStoredPath)
        filename: first ? `${first}_resume.${ext}` : latest.f,
        contentType: CONTENT_TYPE[ext] ?? 'application/octet-stream',
        size: latest.s,
        url: '/candidates/me/resume',
      };
      result.candidatesFixed += 1;
      if (!dryRun) update.run({ id: row.id, pj: JSON.stringify(profile), now });
    }
  });
  apply();
  return result;
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  const storageRoot = process.env['STORAGE_DIR'] ?? 'server/storage';
  const dryRun = process.env['DRY_RUN'] === '1';
  const r = backfillResumeFile(db, storageRoot, dryRun);
  console.log(
    `${dryRun ? '[DRY RUN] would fix ' : 'fixed '}${r.candidatesFixed} candidate résumé pointers; ` +
      `${r.candidatesNoFile} had resumeUploaded but no file on disk (nothing to link).`,
  );
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('backfill-resume-file.ts')) {
  main();
}
