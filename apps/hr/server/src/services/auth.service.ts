/**
 * Auth orchestration — candidate email-OTP, HR staff login, refresh, and the `AuthSession` builder.
 * This layer contains NO SQL (that lives in repositories/) and NO HTTP concerns (routes handle
 * status/validation). It composes repos + the mock mailer + jwt + audit, and returns plain results
 * or throws an `ApiError` the route/error-middleware renders.
 *
 * Security posture:
 *   • No account enumeration — OTP request always succeeds for a well-formed email; login failures
 *     are a single generic 401 regardless of whether the email exists.
 *   • Only OTP codes/passwords HASHES are stored; the OTP plaintext lives only in the dev outbox.
 *   • Login is gated to CAN-map-enabled personas (v1: hr + candidate).
 */
import type { AuthSession as ContractAuthSession } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { isPersonaEnabled, capabilitiesFor } from '../auth/can.js';
import { issueToken } from '../auth/jwt.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { generateOtp, hashOtp, verifyOtp, OTP_TTL_MS, OTP_MAX_ATTEMPTS } from '../auth/otp.js';
import type { Persona, Principal } from '../auth/principal.js';
import { nowIso } from '../db/ids.js';
import {
  insertOtp,
  latestActiveOtp,
  incrementAttempts,
  consumeOtp,
} from '../repositories/otp.repo.js';
import { findUserByEmail } from '../repositories/users.repo.js';
import { findCandidateByEmail, createCandidateShell } from '../repositories/candidates.repo.js';
import { sendMail } from '../integrations/mailer.js';
import { config } from '../config.js';
import { verifyGoogleIdToken } from '../auth/google.js';

/** Normalize an email for storage/lookup (case-insensitive, trimmed). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The contract `AuthSession` shape returned by every issue/refresh path. */
export type AuthSession = ContractAuthSession;

/** Sign a token and assemble the contract AuthSession for a persona + subject id. */
export function buildAuthSession(persona: Persona, sub: string): AuthSession {
  const { token, expiresAt } = issueToken({ sub, persona });
  const capabilities = [...capabilitiesFor(persona)];
  const principal =
    persona === 'candidate'
      ? { persona, candidateId: sub, capabilities }
      : { persona, userId: sub, capabilities };
  return { token, expiresAt, principal };
}

// ─────────────────────────── candidate OTP ───────────────────────────

/**
 * Request an OTP for a candidate email: generate a code, store its hash with a TTL, and "email" it
 * (to the dev outbox). Always returns success for a well-formed email (no enumeration). The
 * plaintext code is ONLY in the outbox body. Writes an audit row.
 */
export function requestCandidateOtp(
  db: Db,
  rawEmail: string,
  isProduction: boolean,
): { sent: true; devHint?: string } {
  const email = normalizeEmail(rawEmail);
  const code = generateOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

  insertOtp(db, { email, codeHash: hashOtp(code), expiresAt });
  sendMail(db, {
    to: email,
    subject: 'Your ARTPARK sign-in code',
    body: `Your one-time sign-in code is ${code}. It expires in 10 minutes.`,
    kind: 'otp',
  });
  writeAudit(db, {
    actorId: null,
    persona: 'candidate',
    action: 'otp.requested',
    entityType: 'email',
    entityId: email,
  });

  return isProduction
    ? { sent: true }
    : { sent: true, devHint: 'Dev only: code available at GET /ops/dev/latest-otp?email=.' };
}

/**
 * Verify an OTP and issue a candidate session. Resolves (or creates) the candidate record for the
 * email so the session carries a `candidateId`. Throws 401 on any failure (no enumeration). Writes
 * audit rows (otp.verified, and candidate.created when a shell is minted).
 */
export function verifyCandidateOtp(db: Db, rawEmail: string, code: string): AuthSession {
  const email = normalizeEmail(rawEmail);
  const otp = latestActiveOtp(db, email, nowIso());
  const invalid = ApiError.unauthorized('Invalid or expired code');

  if (!otp || otp.attempts >= OTP_MAX_ATTEMPTS) throw invalid;

  if (!verifyOtp(code, otp.code_hash)) {
    incrementAttempts(db, otp.id);
    throw invalid;
  }

  // Correct code — consume it (single-use) and establish the candidate.
  consumeOtp(db, otp.id);

  let candidate = findCandidateByEmail(db, email);
  if (!candidate) {
    candidate = createCandidateShell(db, { email });
    writeAudit(db, {
      actorId: candidate.id,
      persona: 'candidate',
      action: 'candidate.created',
      entityType: 'candidate',
      entityId: candidate.id,
    });
  }

  writeAudit(db, {
    actorId: candidate.id,
    persona: 'candidate',
    action: 'otp.verified',
    entityType: 'candidate',
    entityId: candidate.id,
  });
  return buildAuthSession('candidate', candidate.id);
}

// ─────────────────────────── Google sign-in ───────────────────────────

/**
 * The persona a verified Google email maps to. Staff (hr) when the email is on the configured
 * allowlist OR under the configured staff domain; candidate otherwise. This is the ONLY place the
 * staff-vs-candidate decision is made for Google sign-in, so it can never drift. A staff email that
 * has no `users` row still resolves to `hr` here, but sign-in then fails (no user record to bind) —
 * staff must be provisioned as users first; a Google login can't self-mint an HR account.
 */
export function googlePersonaFor(email: string): 'hr' | 'candidate' {
  const e = normalizeEmail(email);
  if (config.GOOGLE.staffEmails.includes(e)) return 'hr';
  const domain = config.GOOGLE.staffDomain;
  if (domain && e.endsWith(`@${domain}`)) return 'hr';
  return 'candidate';
}

/**
 * Sign in with a Google ID token. Verifies the token server-side, maps the verified email to a
 * persona (staff allowlist → hr, else candidate), resolves the subject, and issues our normal JWT
 * session. Throws 401 on an invalid/unverified token. For a staff email with no `users` row, throws
 * 401 too (a Google login can't create staff — they must be provisioned first). For a candidate,
 * resolves-or-creates the candidate shell exactly like OTP-verify. Writes audit rows.
 */
export async function googleSignIn(db: Db, idToken: string): Promise<AuthSession> {
  if (!config.GOOGLE.enabled) {
    throw ApiError.serviceUnavailable('Google sign-in is not configured');
  }
  const identity = await verifyGoogleIdToken(idToken);
  if (!identity) throw ApiError.unauthorized('Invalid Google credential');

  const email = normalizeEmail(identity.email);
  const persona = googlePersonaFor(email);

  if (persona === 'hr') {
    // Staff must already exist as a user row; Google login binds to it but never creates it.
    const user = findUserByEmail(db, email);
    if (!user || !isPersonaEnabled(user.persona)) {
      writeAudit(db, {
        actorId: user?.id ?? null,
        persona: user?.persona ?? null,
        action: 'google.login_failed',
        entityType: 'email',
        entityId: email,
        payload: { reason: user ? 'persona_not_enabled' : 'no_staff_user' },
      });
      throw ApiError.unauthorized('Invalid Google credential');
    }
    writeAudit(db, {
      actorId: user.id,
      persona: user.persona,
      action: 'google.login',
      entityType: 'user',
      entityId: user.id,
    });
    return buildAuthSession(user.persona, user.id);
  }

  // Candidate: resolve or mint the candidate shell (same as OTP-verify).
  let candidate = findCandidateByEmail(db, email);
  if (!candidate) {
    candidate = createCandidateShell(db, { email });
    writeAudit(db, {
      actorId: candidate.id,
      persona: 'candidate',
      action: 'candidate.created',
      entityType: 'candidate',
      entityId: candidate.id,
    });
  }
  writeAudit(db, {
    actorId: candidate.id,
    persona: 'candidate',
    action: 'google.login',
    entityType: 'candidate',
    entityId: candidate.id,
  });
  return buildAuthSession('candidate', candidate.id);
}

// ─────────────────────────── staff login (HR + finance) ───────────────────────────

/**
 * A fixed dummy hash verified on the unknown-email / no-hash paths so EVERY login attempt performs
 * one scrypt verification. Without it, "unknown email" would return before any scrypt work while
 * "wrong password" pays the (deliberately expensive) scrypt cost — a timing oracle that leaks
 * account existence, defeating the generic-message design. The password is irrelevant; only the
 * work matters.
 */
const DUMMY_PASSWORD_HASH = hashPassword('artpark-timing-equalizer');

/**
 * Staff personas that may authenticate via email + password. All are CAN-map-enabled staff. `finance`
 * (1.7.0) and `hiring_manager` (CS3) sign in through the SAME endpoint as HR — the persona is resolved
 * from the user record, not the URL — so every staff portal reuses the staff-login seam without a new
 * endpoint. `interviewer`/`marketing` are still rejected because they are CAN-map-disabled (the
 * `isPersonaEnabled` check below), so this allow-list plus the enabled-check together gate login.
 */
const PASSWORD_LOGIN_PERSONAS: readonly Persona[] = ['hr', 'finance', 'hiring_manager'];

/**
 * Authenticate a staff member (HR or finance) by email + password. A single generic 401 covers
 * unknown email, wrong password, missing hash, and a non-permitted/disabled persona (no
 * enumeration, no persona leak) — and every path does equivalent scrypt work (see
 * `DUMMY_PASSWORD_HASH`). The issued session's persona is whatever the user record says, so a
 * finance user gets a finance token (finance capabilities) and an HR user an HR token. Writes an
 * audit row on success and failure.
 */
export function staffLogin(db: Db, rawEmail: string, password: string): AuthSession {
  const email = normalizeEmail(rawEmail);
  const user = findUserByEmail(db, email);

  // A single generic 401 for every failure (no enumeration); the reason is audited, not returned.
  function fail(reason: string, actorId: string | null, persona: Persona | null): never {
    writeAudit(db, {
      actorId,
      persona,
      action: 'staff.login_failed',
      entityType: 'email',
      entityId: email,
      payload: { reason },
    });
    throw ApiError.unauthorized('Invalid email or password');
  }

  // Only a password-login staff persona that is CAN-map-enabled may sign in. Run a dummy verify on
  // the non-existent-user path so its timing matches the wrong-password path.
  if (!user) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    fail('unknown_email', null, null);
  }
  if (!PASSWORD_LOGIN_PERSONAS.includes(user.persona) || !isPersonaEnabled(user.persona)) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    fail('persona_not_permitted', user.id, user.persona);
  }
  // Verify against the dummy hash when the account has no password_hash, so a credential-less staff
  // row costs the same scrypt work as a wrong password (still fails — dummy never matches).
  const storedHash = user.password_hash ?? DUMMY_PASSWORD_HASH;
  if (!verifyPassword(password, storedHash)) fail('bad_password', user.id, user.persona);

  writeAudit(db, {
    actorId: user.id,
    persona: user.persona,
    action: 'staff.login',
    entityType: 'user',
    entityId: user.id,
  });
  return buildAuthSession(user.persona, user.id);
}

/**
 * Back-compat alias — the staff-login endpoint is still mounted at `POST /auth/hr/login` (contract
 * compatibility), and finance signs in through it too. New code should call `staffLogin`.
 */
export const hrLogin = staffLogin;

// ─────────────────────────── refresh ───────────────────────────

/** Re-issue a session for an already-authenticated principal. Writes an audit row. */
export function refreshSession(db: Db, principal: Principal): AuthSession {
  const sub = principal.candidateId ?? principal.userId;
  if (!sub) throw ApiError.unauthorized('Invalid principal');
  writeAudit(db, {
    actorId: sub,
    persona: principal.persona,
    action: 'token.refresh',
    entityType: 'principal',
    entityId: sub,
  });
  return buildAuthSession(principal.persona, sub);
}
