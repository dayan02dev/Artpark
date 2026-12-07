/**
 * One-time-code primitives for candidate email login. A code is a short-lived, single-use 6-digit
 * number. Only its HASH is stored (`otp_codes.code_hash`); the plaintext lives solely in the dev
 * outbox body so the dev/demo can read it. sha256 (not scrypt) is deliberate — the code is
 * high-entropy-per-attempt only via the short TTL + attempt cap, not the hash cost, and a fast hash
 * keeps the flow (and tests) snappy.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/** Code lifetime before it expires. */
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
/** Max verify attempts against a single code before it's rejected outright. */
export const OTP_MAX_ATTEMPTS = 5;
/** Number of digits in a code. */
export const OTP_LENGTH = 6;

/** Generate a cryptographically-random zero-padded numeric code, e.g. "048213". */
export function generateOtp(): string {
  const max = 10 ** OTP_LENGTH;
  return String(randomInt(0, max)).padStart(OTP_LENGTH, '0');
}

/** sha256 hex of a code — what we persist. */
export function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

/** Timing-safe check of a plaintext code against a stored sha256 hex hash. */
export function verifyOtp(code: string, storedHash: string): boolean {
  const actual = Buffer.from(hashOtp(code), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
