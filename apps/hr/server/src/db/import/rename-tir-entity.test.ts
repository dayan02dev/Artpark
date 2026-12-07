/**
 * rename-tir-entity: renames a TIR entity label on both users and roles (display-name change).
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { renameTirEntity } from './rename-tir-entity.js';
import { nowIso } from '../ids.js';

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

describe('rename-tir-entity', () => {
  it('renames the entity on the user + their roles, updates title + overview prefix', () => {
    const db = ctx();
    db.prepare(
      `INSERT INTO users (id, email, name, persona, tir_entity, tir_overview, title, created_at, updated_at)
       VALUES ('u1','t@x.com','T','hiring_manager','HEED Jetboards','HEED Jetboards — marine propulsion','TIR — HEED Jetboards',@now,@now)`,
    ).run({ now: nowIso() });
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status, created_by, tir_entity, tir_overview, created_at, updated_at)
       VALUES ('r1','CFD Engineer','on_site','full_time','3_6','Systems, Hardware & Advanced Engineering','live','u1','HEED Jetboards','HEED Jetboards — marine propulsion','t','t')`,
    ).run();
    // An UNRELATED TIR must not be touched.
    db.prepare(
      `INSERT INTO users (id, email, name, persona, tir_entity, created_at, updated_at)
       VALUES ('u2','o@x.com','O','hiring_manager','Natheon',@now,@now)`,
    ).run({ now: nowIso() });

    const r = renameTirEntity(db, 'HEED Jetboards', 'HEED', false);
    expect(r.usersUpdated).toBe(1);
    expect(r.rolesUpdated).toBe(1);

    const u = db
      .prepare(`SELECT tir_entity, title, tir_overview FROM users WHERE id='u1'`)
      .get() as {
      tir_entity: string;
      title: string;
      tir_overview: string;
    };
    expect(u.tir_entity).toBe('HEED');
    expect(u.title).toBe('TIR — HEED');
    expect(u.tir_overview).toBe('HEED — marine propulsion'); // leading "<old> — " rewritten

    const role = db.prepare(`SELECT tir_entity, tir_overview FROM roles WHERE id='r1'`).get() as {
      tir_entity: string;
      tir_overview: string;
    };
    expect(role.tir_entity).toBe('HEED');
    expect(role.tir_overview).toBe('HEED — marine propulsion');

    // Unrelated TIR untouched.
    expect(
      (db.prepare(`SELECT tir_entity FROM users WHERE id='u2'`).get() as { tir_entity: string })
        .tir_entity,
    ).toBe('Natheon');
  });

  it('dry run reports match counts without changing anything', () => {
    const db = ctx();
    db.prepare(
      `INSERT INTO users (id, email, name, persona, tir_entity, created_at, updated_at)
       VALUES ('u1','t@x.com','T','hiring_manager','HEED Jetboards',@now,@now)`,
    ).run({ now: nowIso() });
    const r = renameTirEntity(db, 'HEED Jetboards', 'HEED', true);
    expect(r.usersUpdated).toBe(1);
    expect(
      (db.prepare(`SELECT tir_entity FROM users WHERE id='u1'`).get() as { tir_entity: string })
        .tir_entity,
    ).toBe('HEED Jetboards'); // unchanged
  });
});
