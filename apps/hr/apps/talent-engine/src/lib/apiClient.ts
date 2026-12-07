import { createClient, type ApiClient } from '@artpark/api-client';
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
 * The TIR / HR hiring portal (a separate app). The careers header links to it ("TIR Login"). Defaults
 * to the clean careers subdomain; override via VITE_HIRING_URL.
 */
export const HIRING_URL: string = (
  (import.meta.env['VITE_HIRING_URL'] as string | undefined) ?? 'https://hiring.artparkcareers.in'
).replace(/\/+$/, '');

export const api: ApiClient = createClient({
  ...(baseUrl ? { baseUrl } : {}),
  getToken: () => loadSession()?.token,
  // Late-bind the global fetch on every call. The client is created at module import — before
  // MSW patches globalThis.fetch in tests — so capturing the reference eagerly would bypass the
  // mock. This wrapper always uses the currently-installed fetch (real in the browser, MSW in tests).
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  onUnauthorized: () => {
    // Only a 401 on a request that actually carried a session is a real expiry. The expected 401
    // from a wrong OTP during sign-in (no session yet) must NOT clear anything or re-render the app.
    if (!loadSession()) return;
    clearSession();
    // Notify same-tab listeners (the storage event only fires cross-tab).
    window.dispatchEvent(new Event('artpark:session'));
  },
});
