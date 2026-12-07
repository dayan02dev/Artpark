/**
 * otp_codes repository. Parameterized SQL only (invariant #10). Stores a HASH of the code; the
 * plaintext never touches this table.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

export interface OtpRow {
  id: string;
  email: string;
  code_hash: string;
  expires_at: string;
  consumed_at: string | null;
  attempts: number;
  created_at: string;
}

/** Insert a new OTP code row. Returns the new id. */
export function insertOtp(
  db: Db,
  params: { email: string; codeHash: string; expiresAt: string },
): string {
  const id = newId('otp');
  db.prepare(
    `INSERT INTO otp_codes (id, email, code_hash, expires_at, consumed_at, attempts, created_at)
     VALUES (@id, @email, @code_hash, @expires_at, NULL, 0, @created_at)`,
  ).run({
    id,
    email: params.email,
    code_hash: params.codeHash,
    expires_at: params.expiresAt,
    created_at: nowIso(),
  });
  return id;
}

/**
 * The newest not-yet-consumed, not-expired OTP for an email, or undefined. `id DESC` is a
 * deterministic tie-breaker when two codes share a millisecond `created_at`.
 *
 * The verify sequence (latestActiveOtp → verifyOtp → consumeOtp) is race-free within a single
 * process: better-sqlite3 is synchronous and Node is single-threaded, so the steps can't interleave
 * — a replay after consume correctly finds no active code. This does NOT hold across multiple
 * processes sharing the WAL file (out of v1 scope).
 */
export function latestActiveOtp(db: Db, email: string, nowIsoStr: string): OtpRow | undefined {
  return db
    .prepare(
      `SELECT * FROM otp_codes
        WHERE email = ? AND consumed_at IS NULL AND expires_at > ?
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
    )
    .get(email, nowIsoStr) as OtpRow | undefined;
}

/** Increment the attempt counter for a code. Returns the new attempt count. */
export function incrementAttempts(db: Db, id: string): number {
  db.prepare(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?`).run(id);
  const row = db.prepare(`SELECT attempts FROM otp_codes WHERE id = ?`).get(id) as
    { attempts: number } | undefined;
  return row?.attempts ?? 0;
}

/** Mark a code consumed (single-use). */
export function consumeOtp(db: Db, id: string): void {
  db.prepare(`UPDATE otp_codes SET consumed_at = ? WHERE id = ?`).run(nowIso(), id);
}
