/**
 * Password hashing for staff accounts. scrypt with a per-password random salt, stored as
 * `salt:hash` (both hex). This is the single source of the scheme — the seed imports `hashPassword`
 * from here so seeded hashes always verify. Real credential management (rotation, policy) is future
 * work; the scheme here is production-shaped (scrypt, timing-safe compare).
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const KEYLEN = 64;
const SALT_BYTES = 16;

/** Hash a password → `salt:hash` (hex). */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  const hash = scryptSync(password, salt, KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

/**
 * Verify a password against a stored `salt:hash`. Timing-safe. Returns false (never throws) for a
 * malformed/empty stored value, so a user with no password hash can't be logged in.
 */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;

  const expected = Buffer.from(expectedHex, 'hex');
  // A malformed hex hash yields a wrong-length buffer; bail rather than throw in timingSafeEqual.
  if (expected.length !== KEYLEN) return false;

  const actual = scryptSync(password, salt, KEYLEN);
  return timingSafeEqual(actual, expected);
}
