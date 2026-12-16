/**
 * ARTPARK single login — server-side verification of an identity access token. Every portal shares ONE
 * identity: the Supabase Auth project behind the ARTPARK identity API. The browser signs in there
 * (email OTP the first time, then a password it sets) and posts the Supabase access token to
 * `POST /auth/session`. We NEVER trust that token on its face: Supabase itself answers who it belongs
 * to (`GET /auth/v1/user`), so an expired, revoked, or forged token is rejected at the source.
 */
import { z } from 'zod';
import { config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { logError } from '../logger.js';

/** A verified identity: the Supabase user id (`auth.users.id`) and its confirmed email. */
export interface IdentityUser {
  id: string;
  email: string;
}

/** The `GET /auth/v1/user` fields we rely on; an unconfirmed email has no `email_confirmed_at`. */
const confirmedUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  email_confirmed_at: z.string().min(1),
});

/** Deadline for the Supabase round-trip — a hung provider surfaces as a 503, not a stuck sign-in. */
const IDENTITY_TIMEOUT_MS = 5000;

/**
 * Resolve a Supabase access token to its identity. Returns `null` when Supabase rejects the token
 * (401/403) or the account has no confirmed email (portal principals are matched by email, so an
 * unconfirmed one must never sign anybody in) — the caller answers 401. Throws a 503 when single login
 * isn't configured, or when Supabase is unreachable or answers anything else: an outage must never
 * read as "your sign-in is invalid".
 */
export async function fetchIdentityUser(accessToken: string): Promise<IdentityUser | null> {
  const supabase = config.SUPABASE;
  if (!supabase.enabled) throw ApiError.serviceUnavailable('Single sign-in is not configured');

  let body: unknown;
  try {
    const res = await fetch(`${supabase.url}/auth/v1/user`, {
      headers: { apikey: supabase.anonKey, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return null;
    // Status only — never log the body or the token.
    if (!res.ok) throw new Error(`GET /auth/v1/user answered ${res.status}`);
    body = await res.json();
  } catch (err) {
    logError('Identity provider request failed', err);
    throw ApiError.serviceUnavailable('Identity provider unavailable');
  }

  const user = confirmedUserSchema.safeParse(body);
  return user.success ? { id: user.data.id, email: user.data.email } : null;
}

/**
 * Check an email + password against the identity (Supabase password grant). Returns the identity on
 * success, `null` when Supabase rejects the credentials (or the email is unconfirmed). 429 when
 * Supabase rate-limits; 503 when single login is off or Supabase is unreachable.
 */
export async function signInWithIdentityPassword(
  email: string,
  password: string,
): Promise<IdentityUser | null> {
  const supabase = config.SUPABASE;
  if (!supabase.enabled) throw ApiError.serviceUnavailable('Single sign-in is not configured');

  let body: unknown;
  try {
    const res = await fetch(`${supabase.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabase.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (res.status === 400 || res.status === 401 || res.status === 422) return null;
    if (res.status === 429) throw ApiError.tooManyRequests();
    if (!res.ok) throw new Error(`POST /auth/v1/token answered ${res.status}`);
    body = await res.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    logError('Identity provider request failed', err);
    throw ApiError.serviceUnavailable('Identity provider unavailable');
  }

  const user = z.object({ user: confirmedUserSchema }).safeParse(body);
  return user.success ? { id: user.data.user.id, email: user.data.user.email } : null;
}

/**
 * Email a 6-digit sign-in code to an EXISTING identity (`create_user: false` — staff are issued by
 * the backend, never self-created). 429 when Supabase rate-limits; any other failure is logged and
 * swallowed so the caller's neutral response never reveals whether the email exists.
 */
export async function sendIdentityOtp(email: string): Promise<void> {
  const supabase = config.SUPABASE;
  if (!supabase.enabled) throw ApiError.serviceUnavailable('Single sign-in is not configured');
  try {
    const res = await fetch(`${supabase.url}/auth/v1/otp`, {
      method: 'POST',
      headers: { apikey: supabase.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, create_user: false }),
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (res.status === 429) throw ApiError.tooManyRequests();
    if (!res.ok) throw new Error(`POST /auth/v1/otp answered ${res.status}`);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    logError('Identity OTP request failed', err);
  }
}

const portalsSchema = z.object({ roles: z.array(z.string()) });

/**
 * The apply staff portals (leadership, reviewer, admin, jury, founder) a staff email can also open,
 * from the identity API's key-protected `POST /auth/provision/portals`. `[]` when provisioning isn't
 * configured or the identity API fails — the hiring portal then just offers no switch.
 */
export async function fetchApplyPortals(email: string): Promise<string[]> {
  const provision = config.IDENTITY_PROVISION;
  if (!provision.enabled) return [];
  try {
    const res = await fetch(`${provision.url}/auth/provision/portals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Provision-Key': provision.key },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`POST /auth/provision/portals answered ${res.status}`);
    return portalsSchema.parse(await res.json()).roles;
  } catch (err) {
    logError('Apply portals lookup failed', err);
    return [];
  }
}

/** The identity issued (or found) for a staff email by `POST /auth/provision`. */
export interface ProvisionedIdentity {
  id: string;
  created: boolean;
  /** True only when a NEW identity was created holding the supplied password. */
  passwordCopied: boolean;
}

const provisionSchema = z.object({
  id: z.string().min(1),
  created: z.boolean(),
  password_copied: z.boolean(),
});

/**
 * Issue the single-login identity for an HR staff email through the identity API's key-protected
 * `POST /auth/provision`. An existing identity is returned untouched (never re-passworded). Returns
 * `null` when provisioning isn't configured or the identity API fails — callers treat that as "not
 * issued yet" and carry on.
 */
export async function provisionIdentity(
  email: string,
  password?: string,
): Promise<ProvisionedIdentity | null> {
  const provision = config.IDENTITY_PROVISION;
  if (!provision.enabled) return null;
  try {
    const res = await fetch(`${provision.url}/auth/provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Provision-Key': provision.key },
      body: JSON.stringify(password === undefined ? { email } : { email, password }),
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`POST /auth/provision answered ${res.status}`);
    const parsed = provisionSchema.parse(await res.json());
    return { id: parsed.id, created: parsed.created, passwordCopied: parsed.password_copied };
  } catch (err) {
    logError('Identity provisioning failed', err);
    return null;
  }
}
