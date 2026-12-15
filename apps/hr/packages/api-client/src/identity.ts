/**
 * The ARTPARK identity client — single login (contract 1.24.0). Every ARTPARK portal shares ONE
 * identity: the Supabase Auth project behind the AP_os identity API (`/auth/*`). A portal signs the
 * user in there — an emailed 6-digit code the first time, then a password they set; "forgot password"
 * is the code path again — and exchanges the Supabase access token for its own session at
 * `POST /auth/session` on the ARTPARK API (`createClient`). The Supabase tokens are only needed for
 * that hand-off: keep them in memory, never persist them.
 *
 * Same conventions as `createClient`: every call returns an `ApiResult` (errors are returned, never
 * thrown), a transport failure is `NETWORK_ERROR` with status 0, and the global fetch is looked up per
 * call. The identity API reports failures in three shapes, all normalised to `{ code, message }`:
 *   • `{ error: { code, message } }` — its own envelope (`otp_invalid`, `weak_password`, …), kept as-is;
 *   • `{ detail: "…" }`              — a FastAPI HTTPException (e.g. a 429 rate limit);
 *   • `{ detail: [{ msg, … }] }`     — FastAPI request validation (422).
 * The `detail` shapes get the ARTPARK API's code for their status (`RATE_LIMITED`, …).
 */
import { DEFAULT_IDENTITY_API_URL } from './constants.js';
import { isApiError } from './errors.js';
import { err, networkErr, ok, type ApiErrorBody, type ApiResult } from './result.js';

/**
 * The self-sign-up portal asking for a code. Only careers applicants create their own account; hiring
 * staff are issued by the backend and request codes through the HR server (`POST /auth/hr/otp/request`).
 */
export type IdentityApp = 'careers';

/** A verified identity: the Supabase session tokens and the account they belong to. */
export interface IdentityTokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
}

export interface CreateIdentityClientOptions {
  /** Identity API origin. Defaults to `http://localhost:8000` (the local AP_os API). */
  baseUrl?: string;
  /** Injectable fetch (defaults to the global fetch, resolved on every call). */
  fetch?: typeof globalThis.fetch;
}

export interface IdentityClient {
  /** Email a 6-digit sign-in code — first sign-in and "forgot password" alike. */
  requestOtp(email: string, app: IdentityApp): Promise<ApiResult<void>>;
  verifyOtp(email: string, token: string): Promise<ApiResult<IdentityTokens>>;
  signInWithPassword(email: string, password: string): Promise<ApiResult<IdentityTokens>>;
  /** Whether the account has set a password yet (`GET /auth/me` → `password_set`). */
  getPasswordSet(accessToken: string): Promise<ApiResult<boolean>>;
  /**
   * Set or replace the signed-in account's password. Supabase then revokes EVERY session of the
   * account — `accessToken` included — so sign in with the new password for a usable token.
   */
  setPassword(accessToken: string, password: string): Promise<ApiResult<void>>;
}

export type PasswordRuleId = 'length' | 'upper' | 'lower' | 'number' | 'symbol';

export interface PasswordRule {
  id: PasswordRuleId;
  label: string;
  test: (password: string) => boolean;
}

export interface PasswordRuleCheck {
  id: PasswordRuleId;
  label: string;
  passed: boolean;
}

/** Supabase's password policy for the shared identity: all five rules must pass. */
export const PASSWORD_RULES: readonly PasswordRule[] = [
  { id: 'length', label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { id: 'upper', label: 'One uppercase letter (A–Z)', test: (pw) => /[A-Z]/.test(pw) },
  { id: 'lower', label: 'One lowercase letter (a–z)', test: (pw) => /[a-z]/.test(pw) },
  { id: 'number', label: 'One number (0–9)', test: (pw) => /[0-9]/.test(pw) },
  { id: 'symbol', label: 'One special character (!@#$…)', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
];

/** Evaluate every rule — drives a live checklist next to a new-password field. */
export function checkPasswordRules(password: string): PasswordRuleCheck[] {
  return PASSWORD_RULES.map(({ id, label, test }) => ({ id, label, passed: test(password) }));
}

export function isPasswordValid(password: string): boolean {
  return PASSWORD_RULES.every((rule) => rule.test(password));
}

/** ARTPARK API error codes for the identity API's FastAPI `detail` failures, by HTTP status. */
const STATUS_CODES: Readonly<Partial<Record<number, string>>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  422: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

/** A 2xx whose body is not the documented shape (e.g. a base URL pointing at the wrong host). */
const INVALID_RESPONSE: ApiErrorBody = {
  code: 'INVALID_RESPONSE',
  message: 'The sign-in service returned an unexpected response.',
};

/** Response bodies as received — every field unchecked until read with `typeof`. */
type Unchecked<T extends string> = { [K in T]?: unknown } | null | undefined;

function toErrorBody(status: number, body: unknown): ApiErrorBody {
  if (isApiError(body)) return { code: body.error.code, message: body.error.message };
  // FastAPI: `detail` is the HTTPException message, or a list of validation errors (`{ msg }`).
  const detail = (body as Unchecked<'detail'>)?.detail;
  const message = Array.isArray(detail) ? (detail[0] as Unchecked<'msg'>)?.msg : detail;
  if (typeof message === 'string') return { code: STATUS_CODES[status] ?? 'HTTP_ERROR', message };
  return { code: 'HTTP_ERROR', message: `Request failed with status ${status}` };
}

/** `{ access_token, refresh_token, user: { id, email } }` (verify-otp, sign-in-password). */
function toTokens(body: unknown): IdentityTokens | null {
  const tokens = body as Unchecked<'access_token' | 'refresh_token' | 'user'>;
  const accessToken = tokens?.access_token;
  const refreshToken = tokens?.refresh_token;
  const user = tokens?.user as Unchecked<'id' | 'email'>;
  const id = user?.id;
  const email = user?.email;
  if (
    typeof accessToken !== 'string' ||
    typeof refreshToken !== 'string' ||
    typeof id !== 'string' ||
    typeof email !== 'string'
  ) {
    return null;
  }
  return { accessToken, refreshToken, user: { id, email } };
}

/** `{ ok: true, message }` — the acknowledgement of request-otp and set-password. */
function toAck(body: unknown): void | null {
  return (body as Unchecked<'ok'>)?.ok === true ? undefined : null;
}

/** Create a client for the shared ARTPARK identity API. */
export function createIdentityClient(options: CreateIdentityClientOptions = {}): IdentityClient {
  const baseUrl = (options.baseUrl ?? DEFAULT_IDENTITY_API_URL).replace(/\/+$/, '');
  // Late-bind the global fetch: apps create this client at module import, before MSW patches
  // globalThis.fetch in tests, so capturing it eagerly would bypass the mock.
  const doFetch: typeof globalThis.fetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function send<T>(
    method: 'GET' | 'POST',
    path: string,
    { body, accessToken }: { body?: unknown; accessToken?: string },
    parse: (json: unknown) => T | null,
  ): Promise<ApiResult<T>> {
    const headers = new Headers({ Accept: 'application/json' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (accessToken !== undefined) headers.set('Authorization', `Bearer ${accessToken}`);
    let response: Response;
    let json: unknown;
    try {
      response = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      // Non-JSON bodies (proxy HTML, empty) read as undefined and fall through to HTTP_ERROR.
      json = await response.json().catch(() => undefined);
    } catch (e) {
      return networkErr(e instanceof Error ? e.message : 'Network request failed');
    }
    if (!response.ok) return err(response.status, toErrorBody(response.status, json));
    const data = parse(json);
    return data === null ? err(response.status, INVALID_RESPONSE) : ok(response.status, data);
  }

  return {
    requestOtp: (email, app) => send('POST', '/auth/request-otp', { body: { email, app } }, toAck),
    verifyOtp: (email, token) =>
      send('POST', '/auth/verify-otp', { body: { email, token } }, toTokens),
    signInWithPassword: (email, password) =>
      send('POST', '/auth/sign-in-password', { body: { email, password } }, toTokens),
    getPasswordSet: (accessToken) =>
      send('GET', '/auth/me', { accessToken }, (json) => {
        const passwordSet = (json as Unchecked<'password_set'>)?.password_set;
        return typeof passwordSet === 'boolean' ? passwordSet : null;
      }),
    setPassword: (accessToken, password) =>
      send('POST', '/auth/set-password', { body: { password }, accessToken }, toAck),
  };
}
