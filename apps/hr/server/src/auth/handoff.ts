/**
 * One-time hand-off codes: how the central ARTPARK sign-in page (apply.artpark.in) passes a signed-in
 * hiring-staff member to the hiring portal without putting a credential in the URL. The sign-in page
 * gets a code for an already-issued hiring session (`POST /auth/handoff*`) and sends the browser to
 * `hiring.artpark.in/#handoff=<code>`; the portal trades the code for the session
 * (`POST /auth/handoff/redeem`). A code is random (256 bits), single-use and lives 60 seconds.
 *
 * The store is in-process memory: the HR API runs as ONE process (as the rate limiter and scoring sweep
 * already assume), and a restart only invalidates codes that were seconds from expiry anyway.
 */
import { randomBytes } from 'node:crypto';
import type { AuthSession } from '@artpark/shared-types';

const HANDOFF_TTL_MS = 60_000;

interface PendingHandoff {
  session: AuthSession;
  email: string;
  expiresAt: number;
}

const pending = new Map<string, PendingHandoff>();

/** Park a hiring session under a fresh one-time code. */
export function issueHandoff(
  session: AuthSession,
  email: string,
): { code: string; expiresAt: string } {
  const now = Date.now();
  for (const [code, entry] of pending) if (entry.expiresAt <= now) pending.delete(code);
  const code = randomBytes(32).toString('base64url');
  const expiresAt = now + HANDOFF_TTL_MS;
  pending.set(code, { session, email, expiresAt });
  return { code, expiresAt: new Date(expiresAt).toISOString() };
}

/** Take the session parked under `code` (consuming it); `null` when unknown, used or expired. */
export function redeemHandoff(code: string): { session: AuthSession; email: string } | null {
  const entry = pending.get(code);
  if (!entry) return null;
  pending.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return { session: entry.session, email: entry.email };
}

/** Test-only: drop every pending code. */
export function __resetHandoffs(): void {
  pending.clear();
}
