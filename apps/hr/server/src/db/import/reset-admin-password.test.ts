/**
 * reset-admin-password: resets an EXISTING hr account's password only; never creates or changes persona.
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { resetAdminPassword } from './reset-admin-password.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}
function seedUser(db: Db, email: string, persona: string): void {
  db.prepare(
    `INSERT INTO users (id, email, name, persona, password_hash, created_at, updated_at)
     VALUES (@id, @email, 'X', @persona, @pw, @now, @now)`,
  ).run({ id: 'u_' + email, email, persona, pw: hashPassword('old'), now: nowIso() });
}

describe('reset-admin-password', () => {
  it('resets an existing hr account to the given password (persona untouched)', () => {
    const db = ctx();
    seedUser(db, 'admin@artpark.in', 'hr');
    const r = resetAdminPassword(db, 'admin@artpark.in', { password: 'new-pass-1' });
    expect(r.reset).toBe(true);
    const u = db
      .prepare(`SELECT persona, password_hash FROM users WHERE email = 'admin@artpark.in'`)
      .get() as { persona: string; password_hash: string };
    expect(u.persona).toBe('hr'); // unchanged
    expect(verifyPassword('new-pass-1', u.password_hash)).toBe(true);
    expect(verifyPassword('old', u.password_hash)).toBe(false);
  });

  it('refuses a non-hr account (never touches a TIR/candidate)', () => {
    const db = ctx();
    seedUser(db, 'tir@artpark.in', 'hiring_manager');
    const r = resetAdminPassword(db, 'tir@artpark.in', { password: 'x' });
    expect(r.reset).toBe(false);
    const u = db
      .prepare(`SELECT password_hash FROM users WHERE email = 'tir@artpark.in'`)
      .get() as { password_hash: string };
    expect(verifyPassword('old', u.password_hash)).toBe(true); // untouched
  });

  it('refuses an unknown email', () => {
    const db = ctx();
    expect(resetAdminPassword(db, 'nobody@artpark.in').reset).toBe(false);
  });
});
