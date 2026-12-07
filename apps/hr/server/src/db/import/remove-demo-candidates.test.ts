/**
 * remove-demo-candidates: deletes ONLY the original seed/demo candidates (c01…, c_edge*) that have no
 * application and no real import provenance. Keeps real applicants + self-signups (c_<uuid>).
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { removeDemoCandidates } from './remove-demo-candidates.js';
import { nowIso } from '../ids.js';

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}
function cand(db: Db, id: string, source: string | null): void {
  const profile = source ? { id, provenance: { source } } : { id };
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 1, @pj, '[]', '[]', @now, @now)`,
  ).run({ id, email: `${id}@x.com`, pj: JSON.stringify(profile), now: nowIso() });
}
function role(db: Db, id: string): void {
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status, created_at, updated_at)
     VALUES (@id,@id,'on_site','full_time','3_6','Systems, Hardware & Advanced Engineering','live','t','t')`,
  ).run({ id });
}
function app(db: Db, id: string, cand: string, roleId: string): void {
  db.prepare(
    `INSERT INTO applications (id, role_id, candidate_id, status, stage, profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, created_at, updated_at)
     VALUES (@id,@r,@c,'new','applied','{}','{}',50,'fit-v1','t','t')`,
  ).run({ id, r: roleId, c: cand });
}

describe('remove-demo-candidates', () => {
  it('deletes only the seed/demo candidates; keeps applicants + self-signups + imports', () => {
    const db = ctx();
    cand(db, 'c01', null); // seed demo (no app) → DELETE
    cand(db, 'c16', null); // seed demo (no app) → DELETE
    cand(db, 'c_edge_1', null); // edge seed (no app) → DELETE
    // A self-signed-up real person (uuid id), no application → KEEP (not demo).
    cand(db, 'c_3d983b50-bbf6-4ebd-adba-9b1455e5cc9f', null);
    // A real Google-Form import → KEEP.
    cand(db, 'c_imp', 'google_form_import');
    // A seed-STYLE id that somehow has an application → KEEP (guard: never delete an applicant).
    cand(db, 'c05', null);
    role(db, 'r1');
    app(db, 'a1', 'c05', 'r1');

    const r = removeDemoCandidates(db, false);
    expect(r.candidatesDeleted).toBe(3); // c01, c16, c_edge_1

    const ids = (
      db.prepare(`SELECT id FROM candidates ORDER BY id`).all() as Array<{ id: string }>
    ).map((x) => x.id);
    expect(ids).toEqual([
      'c05', // kept (has an application)
      'c_3d983b50-bbf6-4ebd-adba-9b1455e5cc9f', // kept (self-signup uuid)
      'c_imp', // kept (import)
    ]);
  });

  it('dry run reports counts without deleting', () => {
    const db = ctx();
    cand(db, 'c01', null);
    cand(db, 'c_imp', 'google_form_import');
    const r = removeDemoCandidates(db, true);
    expect(r.candidatesDeleted).toBe(1);
    expect((db.prepare(`SELECT COUNT(*) n FROM candidates`).get() as { n: number }).n).toBe(2);
  });
});
