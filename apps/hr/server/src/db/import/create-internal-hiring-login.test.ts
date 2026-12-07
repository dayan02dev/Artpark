/**
 * create-internal-hiring-login: Sumangal's ARTPARK internal hiring account (TIR-equivalent).
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { createInternalHiringLogin } from './create-internal-hiring-login.js';
import { verifyPassword } from '../../auth/password.js';

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

describe('create-internal-hiring-login', () => {
  it('creates a hiring_manager (TIR-equivalent) ARTPARK-internal account', () => {
    const db = ctx();
    const r = createInternalHiringLogin(db, { password: 'secret-123' });
    expect(r.created).toBe(true);
    expect(r.email).toBe('sumangal@artpark.in');

    const u = db
      .prepare(`SELECT persona, tir_entity, password_hash FROM users WHERE email = ?`)
      .get('sumangal@artpark.in') as
      { persona: string; tir_entity: string; password_hash: string } | undefined;
    expect(u).toBeDefined();
    expect(u!.persona).toBe('hiring_manager'); // full TIR-equivalent capability set
    expect(u!.tir_entity).toBe('ARTPARK'); // roles it posts brand as ARTPARK internal
    expect(verifyPassword('secret-123', u!.password_hash)).toBe(true);
  });

  it('is idempotent — a re-run updates the existing account (never duplicates)', () => {
    const db = ctx();
    createInternalHiringLogin(db, { password: 'p1' });
    const second = createInternalHiringLogin(db, { password: 'p2' });
    expect(second.created).toBe(false);
    const count = db
      .prepare(`SELECT COUNT(*) c FROM users WHERE email = 'sumangal@artpark.in'`)
      .get() as { c: number };
    expect(count.c).toBe(1);
    const u = db
      .prepare(`SELECT password_hash FROM users WHERE email = 'sumangal@artpark.in'`)
      .get() as { password_hash: string };
    expect(verifyPassword('p2', u.password_hash)).toBe(true); // password updated
  });
});
