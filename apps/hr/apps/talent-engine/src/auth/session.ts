import type { AuthSession, Principal } from '@artpark/shared-types';

export type { AuthSession, Principal };

const STORAGE_KEY = 'artpark.talent.session';

/**
 * The candidate session (JWT + principal) persisted to localStorage so a page reload stays signed
 * in. The api-client reads the token from here on every request (see lib/apiClient.ts). This is the
 * single place the raw token lives; components use the AuthContext, never localStorage directly.
 */
export function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (typeof parsed?.token !== 'string' || !parsed?.principal) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
