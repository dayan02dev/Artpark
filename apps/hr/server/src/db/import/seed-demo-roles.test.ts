/**
 * seed-demo-roles: 10 non-applyable demo roles on the careers site + a sample TIR login.
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { seedDemoRoles } from './seed-demo-roles.js';

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

describe('seed-demo-roles', () => {
  it('inserts 10 live, is_demo, HR-admin-owned roles + a sample TIR login', () => {
    const db = ctx();
    const r = seedDemoRoles(db, { sampleTirPassword: 'test-pass-123' });
    expect(r.rolesInserted).toBe(10);
    expect(r.sampleTir.password).toBe('test-pass-123');

    const rows = db
      .prepare(
        `SELECT status, is_demo, website, created_by, tir_entity FROM roles WHERE id LIKE 'r_demo_%'`,
      )
      .all() as Array<{
      status: string;
      is_demo: number;
      website: number;
      created_by: string | null;
      tir_entity: string | null;
    }>;
    expect(rows).toHaveLength(10);
    for (const row of rows) {
      expect(row.status).toBe('live'); // shows on the careers site
      expect(row.is_demo).toBe(1); // but not applyable
      expect(row.website).toBe(1);
      expect(row.created_by).toBeNull(); // HR-admin-owned → no TIR sees them
      expect(row.tir_entity).toBe('ARTPARK'); // branded as ARTPARK internal hiring
    }

    // The sample TIR is a hiring_manager and owns NO roles (starts blank like a real TIR).
    const tir = db
      .prepare(`SELECT persona FROM users WHERE email = 'demo.tir@artpark.in'`)
      .get() as { persona: string } | undefined;
    expect(tir?.persona).toBe('hiring_manager');
    const owned = db
      .prepare(`SELECT COUNT(*) c FROM roles WHERE created_by = 'u_demo_tir'`)
      .get() as { c: number };
    expect(owned.c).toBe(0);
  });

  it('is idempotent — a re-run replaces the demo set, never duplicates', () => {
    const db = ctx();
    seedDemoRoles(db, { sampleTirPassword: 'p1' });
    const second = seedDemoRoles(db, { sampleTirPassword: 'p2' });
    expect(second.rolesDeleted).toBe(10); // cleared the first set
    expect(second.rolesInserted).toBe(10);
    const count = db.prepare(`SELECT COUNT(*) c FROM roles WHERE id LIKE 'r_demo_%'`).get() as {
      c: number;
    };
    expect(count.c).toBe(10); // still exactly 10, not 20
  });
});
