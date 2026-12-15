/**
 * users (staff) repository. Parameterized SQL only (invariant #10).
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';
import type { Persona } from '../auth/principal.js';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  persona: Persona;
  // HR-issued staff password. Honoured on hiring sign-in until the member's ARTPARK identity holds a
  // working password (then cleared — see auth.service staffPasswordSignIn).
  password_hash: string | null;
  org: string | null;
  title: string | null;
  avatar_initials: string | null;
  avatar_color: string | null;
  tir_entity: string | null; // a TIR's project/entity label (migration 016); null for non-TIR users
  tir_overview: string | null; // a TIR company's one-line overview (migration 017); null otherwise
  auth_user_id: string | null; // the linked ARTPARK identity (migration 020); null until first sign-in
  created_at: string;
  updated_at: string;
}

/** Find a staff user by email (case-sensitive; emails are normalized to lowercase by the service). */
export function findUserByEmail(db: Db, email: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as UserRow | undefined;
}

/** Find the staff user linked to an ARTPARK identity (Supabase `auth.users.id`). */
export function findUserByAuthUserId(db: Db, authUserId: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE auth_user_id = ?`).get(authUserId) as
    UserRow | undefined;
}

/** Link a staff user to an ARTPARK identity (replacing any previous link). */
export function setUserAuthUserId(db: Db, id: string, authUserId: string): void {
  db.prepare(`UPDATE users SET auth_user_id = ?, updated_at = ? WHERE id = ?`).run(
    authUserId,
    nowIso(),
    id,
  );
}

/** Drop the HR-issued password once the member's ARTPARK identity password is the one in use. */
export function clearUserPasswordHash(db: Db, id: string): void {
  db.prepare(
    `UPDATE users SET password_hash = NULL, updated_at = ? WHERE id = ? AND password_hash IS NOT NULL`,
  ).run(nowIso(), id);
}

/** Find a staff user by id. Backs org resolution for the hide-from filter (2.A.3 suggested matches). */
export function findUserById(db: Db, id: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow | undefined;
}

/**
 * Batch-resolve display names for a set of user ids → Map<id, name> (no N+1 for the admin role list's
 * "posted by" labels). Unknown ids are simply absent from the map.
 */
export function findUserNamesByIds(db: Db, ids: readonly string[]): Map<string, string> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const ph = unique.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, name FROM users WHERE id IN (${ph})`)
    .all(...unique) as Array<{ id: string; name: string }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** All staff users of a given persona (FIN.5: resolve finance recipients for approval notifications). */
export function findUsersByPersona(db: Db, persona: Persona): UserRow[] {
  return db.prepare(`SELECT * FROM users WHERE persona = ? ORDER BY id`).all(persona) as UserRow[];
}
