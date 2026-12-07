/**
 * users (staff) repository. Parameterized SQL only (invariant #10).
 */
import type { Db } from '../db/index.js';
import type { Persona } from '../auth/principal.js';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  persona: Persona;
  password_hash: string | null;
  org: string | null;
  title: string | null;
  avatar_initials: string | null;
  avatar_color: string | null;
  tir_entity: string | null; // a TIR's project/entity label (migration 016); null for non-TIR users
  tir_overview: string | null; // a TIR company's one-line overview (migration 017); null otherwise
  created_at: string;
  updated_at: string;
}

/** Find a staff user by email (case-sensitive; emails are normalized to lowercase by the service). */
export function findUserByEmail(db: Db, email: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as UserRow | undefined;
}

/** Find a staff user by id. Backs org resolution for the hide-from filter (2.A.3 suggested matches). */
export function findUserById(db: Db, id: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow | undefined;
}

/** All staff users of a given persona (FIN.5: resolve finance recipients for approval notifications). */
export function findUsersByPersona(db: Db, persona: Persona): UserRow[] {
  return db.prepare(`SELECT * FROM users WHERE persona = ? ORDER BY id`).all(persona) as UserRow[];
}
