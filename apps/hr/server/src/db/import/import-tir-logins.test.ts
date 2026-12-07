/**
 * TIR-login importer tests (TIR workflow). Parses a roster CSV and upserts one hiring_manager user per
 * TIR with their project entity. Keyed by email (idempotent); rows with no email are skipped.
 */
import { describe, it, expect } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { parseTirRoster, importTirLogins } from './import-tir-logins.js';

const CSV = [
  'name,email,entity',
  'Katyayanee Sharma,katyayanee.sharma@artpark.in,Natheon',
  'Shivam Panwar,shivam.panwar@artpark.in,BlueForge',
  'Abhay,,Neotics', // no email → skipped
].join('\n');

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

describe('TIR login import', () => {
  it('parses the roster (name,email,entity), tolerating a blank-email row', () => {
    const rows = parseTirRoster(CSV);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      name: 'Katyayanee Sharma',
      email: 'katyayanee.sharma@artpark.in',
      entity: 'Natheon',
      overview: '', // no overview column in this fixture CSV → empty
    });
  });

  it('creates a hiring_manager login per TIR with an email, storing the entity; skips no-email rows', () => {
    const db = ctx();
    const r = importTirLogins(db, parseTirRoster(CSV));
    expect(r.created).toBe(2);
    expect(r.updated).toBe(0);
    expect(r.skipped).toEqual([{ name: 'Abhay', reason: 'no email on file' }]);

    const u = db
      .prepare(`SELECT persona, name, tir_entity FROM users WHERE email = ?`)
      .get('katyayanee.sharma@artpark.in') as
      { persona: string; name: string; tir_entity: string } | undefined;
    expect(u).toBeDefined();
    expect(u!.persona).toBe('hiring_manager');
    expect(u!.tir_entity).toBe('Natheon');
  });

  it('randomPasswords mode gives each TIR a unique password and returns the plaintext once', () => {
    const db = ctx();
    const r = importTirLogins(db, parseTirRoster(CSV), { randomPasswords: true });
    // One credential per created login (2 — the no-email row is skipped).
    expect(r.credentials).toHaveLength(2);
    const pws = r.credentials.map((c) => c.password);
    expect(new Set(pws).size).toBe(2); // all distinct
    expect(pws.every((p) => p.length >= 12)).toBe(true);
    // The stored hash is NOT the plaintext.
    const hash = db
      .prepare(`SELECT password_hash FROM users WHERE email = ?`)
      .get('katyayanee.sharma@artpark.in') as { password_hash: string };
    expect(hash.password_hash).not.toContain(pws[0]!);
  });

  it('a plain re-run (no randomPasswords) PRESERVES an existing TIR password', () => {
    const db = ctx();
    // First: seed with unique random passwords.
    importTirLogins(db, parseTirRoster(CSV), { randomPasswords: true });
    const before = (
      db
        .prepare(`SELECT password_hash FROM users WHERE email = ?`)
        .get('katyayanee.sharma@artpark.in') as {
        password_hash: string;
      }
    ).password_hash;
    // Then: a metadata-only re-run (e.g. backfilling overviews) must NOT touch the password.
    const edited = parseTirRoster(
      'name,email,entity,overview\nKatyayanee Sharma,katyayanee.sharma@artpark.in,Natheon,New overview line',
    );
    importTirLogins(db, edited); // no randomPasswords
    const after = db
      .prepare(`SELECT password_hash, tir_overview FROM users WHERE email = ?`)
      .get('katyayanee.sharma@artpark.in') as {
      password_hash: string;
      tir_overview: string;
    };
    expect(after.password_hash).toBe(before); // password UNCHANGED
    expect(after.tir_overview).toBe('New overview line'); // overview DID update
  });

  it('is idempotent — a re-run updates (name/entity), never duplicates (email is UNIQUE)', () => {
    const db = ctx();
    importTirLogins(db, parseTirRoster(CSV));
    // Re-run with an edited entity for the same email.
    const edited = parseTirRoster(
      'name,email,entity\nKatyayanee Sharma,katyayanee.sharma@artpark.in,Natheon Diagnostics',
    );
    const r2 = importTirLogins(db, edited);
    expect(r2.created).toBe(0);
    expect(r2.updated).toBe(1);

    const count = db
      .prepare(`SELECT COUNT(*) c FROM users WHERE email = ?`)
      .get('katyayanee.sharma@artpark.in') as { c: number };
    expect(count.c).toBe(1);
    const u = db
      .prepare(`SELECT tir_entity FROM users WHERE email = ?`)
      .get('katyayanee.sharma@artpark.in') as { tir_entity: string };
    expect(u.tir_entity).toBe('Natheon Diagnostics');
  });

  it('a role created by an imported TIR inherits the TIR entity (createRole copies it)', () => {
    const db = ctx();
    importTirLogins(db, parseTirRoster(CSV));
    const owner = db
      .prepare(`SELECT id FROM users WHERE email = ?`)
      .get('shivam.panwar@artpark.in') as { id: string };

    // createRole is where the copy happens; exercise it through the service.
    // (Imported lazily to keep this test focused on the import + the copy wiring.)
    return import('../../services/roles.service.js').then(({ createRole }) => {
      const role = createRole(
        db,
        { userId: owner.id, persona: 'hiring_manager', capabilities: ['create_role'] },
        {
          title: 'Hull-crawler Firmware Engineer',
          workMode: 'on_site',
          jobType: 'full_time',
          experience: '3_6',
          jobFamily: 'Systems, Hardware & Advanced Engineering',
          subFamily: 'Robotics Engineering',
          jd: { summary: 'Build firmware for the magnetic-crawler fleet.' },
        } as never,
      );
      const row = db
        .prepare(`SELECT created_by, tir_entity FROM roles WHERE id = ?`)
        .get(role.id) as { created_by: string; tir_entity: string };
      expect(row.created_by).toBe(owner.id);
      expect(row.tir_entity).toBe('BlueForge');
    });
  });
});
