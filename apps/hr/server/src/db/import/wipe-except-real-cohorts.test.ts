/**
 * wipe-except-real-cohorts: clean slate for the TIR launch — keeps ONLY r_pc_lead + r_project_coord
 * (+ their real applicants), deletes everything else (TIR roles, demo roles, test candidates).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { wipeExceptRealCohorts } from './wipe-except-real-cohorts.js';

function role(db: Db, id: string, createdBy: string | null = null): void {
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status, created_by, created_at, updated_at)
     VALUES (@id, @id, 'on_site', 'full_time', '3_6', 'Systems, Hardware & Advanced Engineering', 'live', @cb, 't', 't')`,
  ).run({ id, cb: createdBy });
}
function candidate(db: Db, id: string, status = 'live', imported = false): void {
  const p = imported
    ? { id, status, provenance: { source: 'google_form_import' } }
    : { id, status };
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, @status, 1, 1, @pj, '[]', '[]', 't', 't')`,
  ).run({ id, email: `${id}@x.com`, status, pj: JSON.stringify(p) });
}
function app(db: Db, id: string, cand: string, roleId: string): void {
  db.prepare(
    `INSERT INTO applications (id, role_id, candidate_id, status, stage, profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, created_at, updated_at)
     VALUES (@id, @r, @c, 'new', 'applied', '{}', '{}', 50, 'fit-v1', 't', 't')`,
  ).run({ id, r: roleId, c: cand });
}

describe('wipe-except-real-cohorts', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
    // KEEP: the two real cohorts + their imported applicants.
    role(db, 'r_pc_lead');
    role(db, 'r_project_coord');
    candidate(db, 'c_pc_import', 'live', true);
    app(db, 'a_pc', 'c_pc_import', 'r_pc_lead');
    candidate(db, 'c_coord_import', 'live', true);
    app(db, 'a_coord', 'c_coord_import', 'r_project_coord');
    // DELETE: a TIR role + its test applicant.
    role(db, 'r_tir', 'u_tir_a');
    candidate(db, 'c_test', 'live', false);
    app(db, 'a_test', 'c_test', 'r_tir');
    // DELETE: a demo ARTPARK role with a draft (non-live) test candidate.
    role(db, 'r01');
    candidate(db, 'c_demo', 'draft', false);
    app(db, 'a_demo', 'c_demo', 'r01');
  });
  afterEach(() => db.close());

  it('dry run reports counts without changing anything', () => {
    const r = wipeExceptRealCohorts(db, true);
    expect(r.rolesKept).toBe(2);
    expect(r.rolesDeleted).toBe(2); // r_tir, r01
    expect(r.applicationsKept).toBe(2);
    expect(r.applicationsDeleted).toBe(2);
    expect((db.prepare('SELECT COUNT(*) n FROM roles').get() as { n: number }).n).toBe(4);
  });

  it('keeps only the two real cohorts + their applicants; deletes everything else', () => {
    wipeExceptRealCohorts(db, false);

    const roleIds = (
      db.prepare('SELECT id FROM roles ORDER BY id').all() as Array<{ id: string }>
    ).map((x) => x.id);
    expect(roleIds).toEqual(['r_pc_lead', 'r_project_coord']);

    // The real imported applicants + their applications survive.
    expect((db.prepare('SELECT COUNT(*) n FROM applications').get() as { n: number }).n).toBe(2);
    expect(
      (
        db
          .prepare(`SELECT COUNT(*) n FROM candidates WHERE id IN ('c_pc_import','c_coord_import')`)
          .get() as { n: number }
      ).n,
    ).toBe(2);

    // The demo/test candidate (draft, applied only to a deleted role) is gone.
    expect(
      (db.prepare(`SELECT COUNT(*) n FROM candidates WHERE id = 'c_demo'`).get() as { n: number })
        .n,
    ).toBe(0);
  });

  it('keeps a real LIVE platform candidate even if they only applied to a deleted role', () => {
    // A self-signed-up live candidate who happened to apply to a TIR role: don't delete the person.
    candidate(db, 'c_live_self', 'live', false);
    app(db, 'a_self', 'c_live_self', 'r_tir');
    wipeExceptRealCohorts(db, false);
    expect(
      (
        db.prepare(`SELECT COUNT(*) n FROM candidates WHERE id = 'c_live_self'`).get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
  });
});
