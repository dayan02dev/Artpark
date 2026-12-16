/**
 * The app-wide API client instance — a typed `@artpark/api-client` over the contract.
 *
 * The base URL is ABSOLUTE (`http://localhost:4000/api/v1` by default, override via
 * `VITE_API_BASE_URL`). Absolute is deliberate: MSW intercepts both in the browser (dev) and in
 * jsdom tests, and node's `fetch` cannot resolve a relative URL (no origin) in tests. While the
 * roles + dashboard endpoints are unmerged (tasks 1.A.2 / 3.A.2), MSW answers these requests — see
 * `src/mocks/`. When the real server lands, point `VITE_API_BASE_URL` at it (or the Vite proxy).
 */
import {
  DEFAULT_IDENTITY_API_URL,
  createClient,
  createIdentityClient,
  type ApiClient,
  type IdentityClient,
} from '@artpark/api-client';

/** The absolute API base URL. Kept in sync with the MSW handler base in `src/mocks/handlers.ts`. */
export const API_BASE_URL: string =
  (import.meta.env?.['VITE_API_BASE_URL'] as string | undefined) ?? 'http://localhost:4000/api/v1';

/**
 * The shared ARTPARK identity API (single login — the AP_os API over Supabase Auth). Staff sign in
 * there; SignIn then exchanges the Supabase access token at `POST /auth/session` for the hiring
 * session. Override via `VITE_IDENTITY_API_URL` (prod `https://api.artpark.in`).
 */
export const IDENTITY_API_URL: string =
  (import.meta.env?.['VITE_IDENTITY_API_URL'] as string | undefined) ?? DEFAULT_IDENTITY_API_URL;

export const identityClient: IdentityClient = createIdentityClient({ baseUrl: IDENTITY_API_URL });

/**
 * The public careers site (talent engine) origin — where candidates view/apply to a published role.
 * The server returns role public links as RELATIVE paths (e.g. `/roles/<id>`); `careersUrl()` turns
 * those into a full, shareable link against this origin. Override via `VITE_CAREERS_BASE_URL`.
 */
export const CAREERS_BASE_URL: string = (
  (import.meta.env?.['VITE_CAREERS_BASE_URL'] as string | undefined) ??
  'https://www.artpark.in/careers'
).replace(/\/+$/, '');

/**
 * The ARTPARK apply site (AP_os) — its staff portals (leadership, reviewer, admin, founder) are where
 * the role switcher sends a member who also holds an apply role. Override via `VITE_APPLY_URL`.
 */
export const APPLY_BASE_URL: string = (
  (import.meta.env?.['VITE_APPLY_URL'] as string | undefined) ?? 'https://apply.artpark.in'
).replace(/\/+$/, '');

/** The careers host without the scheme, for compact labels (e.g. "www.artpark.in/careers"). */
export const CAREERS_HOST: string = CAREERS_BASE_URL.replace(/^https?:\/\//i, '');

/** Turn a relative public path (e.g. `/roles/<id>`) into a full careers-site URL. */
export function careersUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path; // already absolute
  return `${CAREERS_BASE_URL}/${path.replace(/^\/+/, '')}`;
}

let currentToken: string | null = null;

/** Set by the auth layer so the client attaches `Authorization: Bearer <token>`. */
export function setAuthToken(token: string | null): void {
  currentToken = token;
}

/**
 * The current bearer token, for the few places that need a raw authenticated fetch outside the typed
 * client — e.g. fetching binary résumé/file bytes as a blob (the typed client is JSON-only). Returns
 * null when signed out.
 */
export function getAuthToken(): string | null {
  return currentToken;
}

export const apiClient: ApiClient = createClient({
  baseUrl: API_BASE_URL,
  getToken: () => currentToken,
  // Resolve `globalThis.fetch` lazily on every call rather than binding it at construction time.
  // This module is imported before the test setup installs MSW's fetch interceptor; binding early
  // would freeze the pre-MSW fetch and every mocked request would "fetch failed". A thin forwarder
  // keeps the browser behaviour identical while letting tests swap in MSW's patched fetch.
  fetch: (...args: Parameters<typeof globalThis.fetch>) => globalThis.fetch(...args),
});
