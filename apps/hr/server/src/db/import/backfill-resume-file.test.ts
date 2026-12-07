/**
 * backfill-resume-file: links a stored résumé file to a profile whose resumeFile pointer was dropped.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { backfillResumeFile } from './backfill-resume-file.js';
import { nowIso } from '../ids.js';

function parseProfile(db: Db, id: string): { resumeFile?: { id: string; contentType: string } } {
  const row = db.prepare(`SELECT profile_json FROM candidates WHERE id=?`).get(id) as {
    profile_json: string;
  };
  return JSON.parse(row.profile_json) as { resumeFile?: { id: string; contentType: string } };
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}
function cand(db: Db, id: string, profile: Record<string, unknown>): void {
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id,@email,'live',1,1,@pj,'[]','[]',@now,@now)`,
  ).run({ id, email: `${id}@x.com`, pj: JSON.stringify(profile), now: nowIso() });
}

let tmp: string | null = null;
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

describe('backfill-resume-file', () => {
  it('links the stored file to a profile missing its resumeFile pointer', () => {
    const db = ctx();
    tmp = mkdtempSync(join(tmpdir(), 'resumes-'));
    // candidate with resumeUploaded but no resumeFile, and a file on disk.
    mkdirSync(join(tmp, 'resumes', 'c1'), { recursive: true });
    writeFileSync(join(tmp, 'resumes', 'c1', 'rf_abc.pdf'), '%PDF');
    cand(db, 'c1', { id: 'c1', resumeUploaded: true, firstName: 'Asha' });
    // candidate with resumeUploaded but NO file on disk → not fixable.
    cand(db, 'c2', { id: 'c2', resumeUploaded: true });
    // candidate who already has a resumeFile → untouched.
    cand(db, 'c3', { id: 'c3', resumeUploaded: true, resumeFile: { id: 'keep.pdf' } });

    const r = backfillResumeFile(db, tmp, false);
    expect(r.candidatesFixed).toBe(1);
    expect(r.candidatesNoFile).toBe(1);

    const p1 = parseProfile(db, 'c1');
    expect(p1.resumeFile).toMatchObject({ id: 'rf_abc.pdf', contentType: 'application/pdf' });

    // c3 untouched.
    const p3 = parseProfile(db, 'c3');
    expect(p3.resumeFile?.id).toBe('keep.pdf');
  });

  it('dry run does not write', () => {
    const db = ctx();
    tmp = mkdtempSync(join(tmpdir(), 'resumes-'));
    mkdirSync(join(tmp, 'resumes', 'c1'), { recursive: true });
    writeFileSync(join(tmp, 'resumes', 'c1', 'rf_abc.pdf'), '%PDF');
    cand(db, 'c1', { id: 'c1', resumeUploaded: true });
    const r = backfillResumeFile(db, tmp, true);
    expect(r.candidatesFixed).toBe(1);
    const p1 = parseProfile(db, 'c1');
    expect(p1.resumeFile).toBeUndefined();
  });
});
