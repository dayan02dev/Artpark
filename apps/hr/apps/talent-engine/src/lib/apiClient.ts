import {
  DEFAULT_IDENTITY_API_URL,
  createClient,
  createIdentityClient,
  type ApiClient,
  type IdentityClient,
} from '@artpark/api-client';
import { clearSession, loadSession } from '../auth/session';

/**
 * The app-wide API client. The bearer token is read from the persisted session on every request
 * (getToken), so signing in is just "save the session" — no client rebuild needed. On a 401 for an
 * ALREADY-signed-in request we drop the stale session; the AuthContext observes storage and flips
 * back to signed-out.
 *
 * baseUrl comes from VITE_API_BASE_URL (see .env.example); unset falls back to the api-client's
 * default http://localhost:4000/api/v1.
 */
const baseUrl = import.meta.env['VITE_API_BASE_URL'] as string | undefined;

/**
 * The shared ARTPARK identity API (single login — the AP_os API over Supabase Auth). Candidates sign
 * in there; SignIn then exchanges the Supabase access token at POST /auth/session for the careers
 * session. Override via VITE_IDENTITY_API_URL (prod https://api.artpark.in).
 */
export const IDENTITY_API_URL: string =
  (import.meta.env['VITE_IDENTITY_API_URL'] as string | undefined) ?? DEFAULT_IDENTITY_API_URL;

export const identity: IdentityClient = createIdentityClient({ baseUrl: IDENTITY_API_URL });

/**
 * The TIR / HR hiring portal (a separate app). The careers pages link to it ("Hiring Login"). Defaults
 * to the hiring subdomain; override via VITE_HIRING_URL.
 */
export const HIRING_URL: string = (
  (import.meta.env['VITE_HIRING_URL'] as string | undefined) ?? 'https://hiring.artpark.in'
).replace(/\/+$/, '');

export const api: ApiClient = createClient({
  ...(baseUrl ? { baseUrl } : {}),
  getToken: () => loadSession()?.token,
  // Late-bind the global fetch on every call. The client is created at module import — before
  // MSW patches globalThis.fetch in tests — so capturing the reference eagerly would bypass the
  // mock. This wrapper always uses the currently-installed fetch (real in the browser, MSW in tests).
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  onUnauthorized: () => {
    // Only a 401 on a request that actually carried a session is a real expiry. A 401 from a rejected
    // sign-in exchange (no session yet) must NOT clear anything or re-render the app.
    if (!loadSession()) return;
    clearSession();
    // Notify same-tab listeners (the storage event only fires cross-tab).
    window.dispatchEvent(new Event('artpark:session'));
  },
});
