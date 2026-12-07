/**
 * cleanup-synthetic-data: removes the demo/seed roles + their applications/candidates, while
 * PRESERVING the real imported (google_form_import) cohorts. Proves the keep/delete boundary.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { cleanupSyntheticData } from './cleanup-synthetic-data.js';

function seedRole(db: Db, id: string, createdBy: string | null = null): void {
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status, created_by, created_at, updated_at)
     VALUES (@id, @id, 'on_site', 'full_time', '3_6', 'Systems, Hardware & Advanced Engineering', 'live', @cb, 't', 't')`,
  ).run({ id, cb: createdBy });
}

function seedCandidate(db: Db, id: string, imported: boolean): void {
  const profile = imported
    ? { id, status: 'live', provenance: { source: 'google_form_import' } }
    : { id, status: 'live' };
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 1, @pj, '[]', '[]', 't', 't')`,
  ).run({ id, email: `${id}@example.com`, pj: JSON.stringify(profile) });
}

function seedApp(db: Db, id: string, candId: string, roleId: string): void {
  db.prepare(
    `INSERT INTO applications (id, role_id, candidate_id, status, stage, profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, created_at, updated_at)
     VALUES (@id, @roleId, @candId, 'new', 'applied', '{}', '{}', 50, 'fit-v1', 't', 't')`,
  ).run({ id, roleId, candId });
}

describe('cleanup-synthetic-data', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
    // Synthetic: demo role r01 with demo candidate c01.
    seedRole(db, 'r01');
    seedCandidate(db, 'c01', false);
    seedApp(db, 'app_demo', 'c01', 'r01');
    // Real: the PC-lead role with an imported applicant.
    seedRole(db, 'r_pc_lead');
    seedCandidate(db, 'c_import_1', true);
    seedApp(db, 'app_real', 'c_import_1', 'r_pc_lead');
    // A real role owned by a TIR, untouched.
    seedRole(db, 'r_tir_owned', 'u_tir_a');
  });
  afterEach(() => db.close());

  it('dry run reports counts without changing anything', () => {
    const r = cleanupSyntheticData(db, true);
    expect(r.rolesDeleted).toBe(1); // r01
    expect(r.applicationsDeleted).toBe(1); // app_demo
    expect(r.candidatesDeleted).toBe(1); // c01
    expect(r.keptImportedCandidates).toBe(1);
    // Nothing actually removed.
    expect((db.prepare(`SELECT COUNT(*) n FROM roles`).get() as { n: number }).n).toBe(3);
  });

  it('deletes the demo role/app/candidate; KEEPS the imported cohort + TIR role', () => {
    cleanupSyntheticData(db, false);

    const roleIds = (
      db.prepare(`SELECT id FROM roles ORDER BY id`).all() as Array<{ id: string }>
    ).map((r) => r.id);
    expect(roleIds).toEqual(['r_pc_lead', 'r_tir_owned']); // r01 gone, real ones kept.

    // The imported applicant + their application survive.
    expect(
      (
        db.prepare(`SELECT COUNT(*) n FROM candidates WHERE id = 'c_import_1'`).get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    expect(
      (
        db.prepare(`SELECT COUNT(*) n FROM applications WHERE id = 'app_real'`).get() as {
          n: number;
        }
      ).n,
    ).toBe(1);

    // The demo candidate + application are gone.
    expect(
      (db.prepare(`SELECT COUNT(*) n FROM candidates WHERE id = 'c01'`).get() as { n: number }).n,
    ).toBe(0);
    expect(
      (
        db.prepare(`SELECT COUNT(*) n FROM applications WHERE id = 'app_demo'`).get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
  });

  it('never deletes an import-provenanced candidate even if their id is in the demo list', () => {
    // Edge: a candidate whose id happens to be a demo id BUT is import-provenanced must be kept.
    seedCandidate(db, 'c05', true);
    seedApp(db, 'app_c05', 'c05', 'r_pc_lead');
    cleanupSyntheticData(db, false);
    expect(
      (db.prepare(`SELECT COUNT(*) n FROM candidates WHERE id = 'c05'`).get() as { n: number }).n,
    ).toBe(1);
  });
});
