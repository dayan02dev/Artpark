/**
 * Auth orchestration — the single-login session exchange, refresh, and the `AuthSession` builder.
 * This layer contains NO SQL (that lives in repositories/) and NO HTTP concerns (routes handle
 * status/validation; `auth/identity.ts` verifies the identity token with Supabase). It composes
 * repos + jwt + audit, and returns plain results or throws an `ApiError` the route/error-middleware
 * renders.
 *
 * Single login: every ARTPARK portal shares ONE identity (the Supabase Auth project behind the ARTPARK
 * identity API), which owns the credentials (email OTP, passwords). A verified identity resolves to a
 * principal purely by the portal signed into: careers → a candidate, hiring → a staff `users` row.
 * Rows are matched by their linked `auth_user_id`, else by the verified email (which links them), so a
 * later email change at the identity provider keeps the same row.
 *
 * Hiring staff are issued by the backend (create-admin-login / create-tir-login), with an HR password.
 * That password keeps working: on a staff sign-in the identity password is tried first, then the HR
 * hash, and a matching HR password gets the member's identity issued (`provisionIdentity`) with that
 * same password copied in. Once the identity password is what signs them in, the HR hash is dropped.
 */
import type { AuthSession as ContractAuthSession, SessionExchange } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { isPersonaEnabled, capabilitiesFor } from '../auth/can.js';
import { issueToken } from '../auth/jwt.js';
import {
  provisionIdentity,
  sendIdentityOtp,
  signInWithIdentityPassword,
  type IdentityUser,
} from '../auth/identity.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import type { Persona, Principal } from '../auth/principal.js';
import { logError } from '../logger.js';
import {
  clearUserPasswordHash,
  findUserByAuthUserId,
  findUserByEmail,
  setUserAuthUserId,
  type UserRow,
} from '../repositories/users.repo.js';
import {
  createCandidateShell,
  findCandidateByAuthUserId,
  findCandidateByEmail,
  setCandidateAuthUserId,
} from '../repositories/candidates.repo.js';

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

// ─────────────────────────── single-login exchange ───────────────────────────

/**
 * Staff personas the hiring portal admits, further gated by the CAN map (`isPersonaEnabled`): a
 * retired persona (finance, 1.18.0) or a v1.1 one (interviewer/marketing) is refused.
 */
const HIRING_PORTAL_PERSONAS: readonly Persona[] = ['hr', 'finance', 'hiring_manager'];

const NO_HIRING_ACCESS =
  "This account doesn't have access to the hiring portal. Ask ARTPARK HR to add you.";

/**
 * Exchange a verified identity (see `fetchIdentityUser`) for a portal session.
 *   • careers → the candidate linked to the identity, else the one with its verified email (linked
 *     now), else a fresh candidate shell linked to it.
 *   • hiring → the staff user resolved the same way. No staff row, or a persona the hiring portal
 *     doesn't admit → 403 `NO_PORTAL_ACCESS` (audited); a hiring sign-in never creates staff.
 * Writes audit rows for every link, creation, sign-in, and denial.
 */
export function exchangeIdentitySession(
  db: Db,
  identity: IdentityUser,
  portal: SessionExchange['portal'],
  options: { auditDenial?: boolean } = {},
): AuthSession {
  const email = identity.email.trim().toLowerCase();
  return portal === 'careers'
    ? candidateSession(db, identity.id, email)
    : buildAuthSession(...resolveStaff(db, identity.id, email, options.auditDenial ?? true));
}

function candidateSession(db: Db, authUserId: string, email: string): AuthSession {
  let candidateId = findCandidateByAuthUserId(db, authUserId)?.id;
  if (!candidateId) {
    const byEmail = findCandidateByEmail(db, email);
    if (byEmail) {
      setCandidateAuthUserId(db, byEmail.id, authUserId);
      auditLink(db, byEmail.id, 'candidate', byEmail.auth_user_id, authUserId);
      candidateId = byEmail.id;
    } else {
      candidateId = createCandidateShell(db, { email, authUserId }).id;
      writeAudit(db, {
        actorId: candidateId,
        persona: 'candidate',
        action: 'candidate.created',
        entityType: 'candidate',
        entityId: candidateId,
      });
    }
  }
  auditLogin(db, candidateId, 'candidate');
  return buildAuthSession('candidate', candidateId);
}

function isHiringStaff(user: UserRow): boolean {
  return HIRING_PORTAL_PERSONAS.includes(user.persona) && isPersonaEnabled(user.persona);
}

/**
 * The hiring persona a verified identity would sign in as, for the central apply portals' role
 * switcher; 403 when it has no hiring access. Read-only: no identity link, no audit.
 */
export function hiringAccessPersona(db: Db, identity: IdentityUser): Persona {
  const user =
    findUserByAuthUserId(db, identity.id) ??
    findUserByEmail(db, identity.email.trim().toLowerCase());
  if (!user || !isHiringStaff(user)) throw ApiError.forbidden(NO_HIRING_ACCESS, 'NO_PORTAL_ACCESS');
  return user.persona;
}

/**
 * The hiring-portal staff row for a verified identity (linking it by email); 403 when none. The
 * central sign-in page probes every sign-in for hiring access, so it skips the denial audit
 * (`auditDenial: false`) — those refusals are routine, not failed hiring sign-ins.
 */
function resolveStaff(
  db: Db,
  authUserId: string,
  email: string,
  auditDenial = true,
): [Persona, string] {
  const linked = findUserByAuthUserId(db, authUserId);
  const user = linked ?? findUserByEmail(db, email);
  // Denied BEFORE any link is written, so a refused sign-in changes nothing but the audit log.
  if (!user || !isHiringStaff(user)) {
    if (auditDenial)
      writeAudit(db, {
        actorId: user?.id ?? null,
        persona: user?.persona ?? null,
        action: 'identity.login_denied',
        entityType: 'email',
        entityId: email,
        payload: { reason: user ? 'persona_not_permitted' : 'no_staff_user', authUserId },
      });
    throw ApiError.forbidden(NO_HIRING_ACCESS, 'NO_PORTAL_ACCESS');
  }
  if (!linked) {
    setUserAuthUserId(db, user.id, authUserId);
    auditLink(db, user.id, user.persona, user.auth_user_id, authUserId);
  }
  auditLogin(db, user.id, user.persona);
  return [user.persona, user.id];
}

// ─────────────────────────── hiring staff sign-in ───────────────────────────

/**
 * Verified on the no-HR-password paths so every failed staff sign-in pays one scrypt verification —
 * otherwise "unknown email" would answer faster than "wrong password" and leak which emails exist.
 */
const DUMMY_PASSWORD_HASH = hashPassword('artpark-timing-equalizer');

const BAD_CREDENTIALS = 'Invalid email or password';

/**
 * Hiring-portal email + password sign-in.
 *   1. The ARTPARK identity password (Supabase). Success → the linked staff row (403
 *      `NO_PORTAL_ACCESS` when the identity isn't hiring staff); the HR hash, if any, is dropped since
 *      the identity password is now the one in use.
 *   2. Else the HR-issued password (scrypt hash on the staff row) — existing staff keep signing in
 *      exactly as before. Their identity is issued with that password copied in (best effort: an
 *      identity-API outage still lets them in), and once it holds the password the HR hash is dropped.
 *   3. Else a single generic 401 (audited with the reason).
 * If Supabase is unreachable, step 1 is skipped so HR-password staff are not locked out by an outage.
 */
export async function staffPasswordSignIn(
  db: Db,
  rawEmail: string,
  password: string,
): Promise<AuthSession> {
  const email = rawEmail.trim().toLowerCase();

  let identity: IdentityUser | null = null;
  try {
    identity = await signInWithIdentityPassword(email, password);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 503) throw err;
    logError('Identity password check unavailable; trying the HR password', err);
  }
  if (identity) {
    const [persona, userId] = resolveStaff(db, identity.id, identity.email.trim().toLowerCase());
    clearUserPasswordHash(db, userId);
    return buildAuthSession(persona, userId);
  }

  const user = findUserByEmail(db, email);
  const hash = user && isHiringStaff(user) ? user.password_hash : null;
  if (!verifyPassword(password, hash ?? DUMMY_PASSWORD_HASH) || !hash || !user) {
    writeAudit(db, {
      actorId: user?.id ?? null,
      persona: user?.persona ?? null,
      action: 'staff.login_failed',
      entityType: 'email',
      entityId: email,
      payload: { reason: !user ? 'unknown_email' : !hash ? 'no_hr_password' : 'bad_password' },
    });
    throw ApiError.unauthorized(BAD_CREDENTIALS);
  }

  const issued = await provisionIdentity(email, password);
  if (issued) {
    if (user.auth_user_id !== issued.id) {
      setUserAuthUserId(db, user.id, issued.id);
      auditLink(db, user.id, user.persona, user.auth_user_id, issued.id);
    }
    if (issued.passwordCopied) clearUserPasswordHash(db, user.id);
  }
  writeAudit(db, {
    actorId: user.id,
    persona: user.persona,
    action: 'staff.login',
    entityType: 'user',
    entityId: user.id,
    payload: { via: 'hr_password', identityIssued: issued?.created ?? false },
  });
  return buildAuthSession(user.persona, user.id);
}

/**
 * Email a hiring-staff member a 6-digit sign-in code (first sign-in without a password, or a forgotten
 * one). Only backend-issued staff get one: their identity is issued first if it doesn't exist yet,
 * then the code is sent. Always "sent" for a well-formed email — no account enumeration.
 */
export async function requestStaffOtp(db: Db, rawEmail: string): Promise<{ sent: true }> {
  const email = rawEmail.trim().toLowerCase();
  const user = findUserByEmail(db, email);
  const staff = user !== undefined && isHiringStaff(user);
  if (user && staff) {
    const issued = await provisionIdentity(email);
    if (issued && user.auth_user_id !== issued.id) {
      setUserAuthUserId(db, user.id, issued.id);
      auditLink(db, user.id, user.persona, user.auth_user_id, issued.id);
    }
    await sendIdentityOtp(email);
  }
  writeAudit(db, {
    actorId: user?.id ?? null,
    persona: user?.persona ?? null,
    action: 'otp.requested',
    entityType: 'email',
    entityId: email,
    payload: { portal: 'hiring', staff },
  });
  return { sent: true };
}

/**
 * Audit a row matched by email getting linked to the signing-in identity: `identity.linked` on first
 * link, `identity.relinked` when it was linked to a DIFFERENT identity (e.g. the account was deleted
 * and re-created at the provider). The provider verified this email, so its owner wins.
 */
function auditLink(
  db: Db,
  subjectId: string,
  persona: Persona,
  previousAuthUserId: string | null,
  authUserId: string,
): void {
  writeAudit(db, {
    actorId: subjectId,
    persona,
    action: previousAuthUserId ? 'identity.relinked' : 'identity.linked',
    entityType: persona === 'candidate' ? 'candidate' : 'user',
    entityId: subjectId,
    payload: previousAuthUserId ? { authUserId, previousAuthUserId } : { authUserId },
  });
}

function auditLogin(db: Db, subjectId: string, persona: Persona): void {
  writeAudit(db, {
    actorId: subjectId,
    persona,
    action: 'identity.login',
    entityType: persona === 'candidate' ? 'candidate' : 'user',
    entityId: subjectId,
  });
}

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
