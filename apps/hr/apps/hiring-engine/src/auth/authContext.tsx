/**
 * HR auth context for the Hiring Engine (v1).
 *
 * Real auth (task 1.A.1): `signIn(email, password)` calls `POST /auth/hr/login` and stores the
 * returned `AuthSession` (JWT + Principal). The client's capabilities come STRAIGHT FROM the
 * server's Principal — the UI only mirrors the CAN map, it never invents permissions (invariant #8).
 * The bearer token is pushed into the api-client so every subsequent request is authenticated.
 *
 * v1 enables only the `hr` persona server-side; a non-HR login is rejected there with 401/403.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Persona, Principal } from '@artpark/shared-types';
import { apiClient, setAuthToken } from '../lib/apiClient.js';

/** Coarse capabilities — the vocabulary of the server-side CAN map (`server/src/auth/principal.ts`). */
export type Capability =
  // role authoring (CS3)
  | 'create_role'
  | 'view_roles'
  | 'edit_role'
  | 'transition_role'
  | 'submit_role'
  | 'publish_website'
  | 'view_pool'
  | 'decide_application'
  | 'comment_candidate'
  | 'manage_pipeline'
  | 'market_role'
  | 'view_fit_config'
  // finance (FIN.1; edit_role_package retired in CS3.6 with the JD editor)
  | 'review_role'
  | 'approve_role';

export interface AuthUser {
  persona: Persona;
  /** users.id for the HR staff principal. */
  userId?: string;
  name: string;
  role: string;
  avatarInitials: string;
  avatarColor: string;
  /** Capabilities as returned by the server Principal (mirrored, never invented). */
  capabilities: readonly string[];
}

const ART_BLUE = '#3213b7';
const ART_VIOLET = '#6B5CFF';

/** True when the persona is the hiring manager (drives the HM portal + its violet accent). */
export function isHiringManager(user: AuthUser | null): boolean {
  return user?.persona === 'hiring_manager';
}

/** Derive a display name + initials from an email local-part (the auth response carries no name). */
function displayFromEmail(email: string): { name: string; initials: string } {
  const local = email.split('@')[0] ?? 'hr';
  const parts = local.split(/[._-]+/).filter(Boolean);
  const name = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ') || 'HR User';
  const initials = (
    parts.length >= 2 ? `${parts[0]![0]!}${parts[1]![0]!}` : local.slice(0, 2)
  ).toUpperCase();
  return { name, initials };
}

/** The staff role label + avatar accent for a persona. */
function personaChrome(persona: Persona): { role: string; color: string } {
  switch (persona) {
    case 'hiring_manager':
      return { role: 'TIR Hiring Manager, ARTPARK', color: ART_VIOLET };
    default:
      return { role: 'HR & People, ARTPARK', color: ART_BLUE };
  }
}

/** Build the client `AuthUser` from a server `Principal` + the email used to sign in. */
function userFromPrincipal(principal: Principal, email: string): AuthUser {
  const { name, initials } = displayFromEmail(email);
  const chrome = personaChrome(principal.persona);
  return {
    persona: principal.persona,
    ...(principal.userId ? { userId: principal.userId } : {}),
    name,
    role: chrome.role,
    avatarInitials: initials,
    avatarColor: chrome.color,
    capabilities: principal.capabilities ?? [],
  };
}

/** A ready-made HR user for tests/stories (mirrors the seed HR principal's capabilities). */
export const HR_USER: AuthUser = {
  persona: 'hr',
  userId: 'u_hr',
  name: 'Sumangal Paul',
  role: 'HR & People, ARTPARK',
  avatarInitials: 'SP',
  avatarColor: ART_BLUE,
  capabilities: [
    // CS3: HR no longer authors (no create_role) — it views/edits/publishes + owns the pool.
    'view_roles',
    'edit_role',
    'transition_role',
    'submit_role',
    'publish_website',
    'view_pool',
    'decide_application',
    'manage_pipeline',
    'market_role',
    'comment_candidate',
    'view_fit_config',
  ],
};

/**
 * A ready-made hiring-manager user for tests/stories. Mirrors the server CAN map: a TIR now runs a
 * FULL portal (same capabilities as HR), with data isolation enforced server-side. The REAL caps come
 * from the server's AuthSession at login; this fixture is kept in sync so stories/tests match.
 */
export const HM_USER: AuthUser = {
  persona: 'hiring_manager',
  userId: 'u_hm',
  name: 'Nirav Dedhia',
  role: 'TIR Hiring Manager, ARTPARK',
  avatarInitials: 'ND',
  avatarColor: ART_VIOLET,
  capabilities: [
    'create_role',
    'view_roles',
    'edit_role',
    'submit_role',
    'transition_role',
    'publish_website',
    'view_pool',
    'decide_application',
    'manage_pipeline',
    'market_role',
    'view_fit_config',
    'comment_candidate',
  ],
};

export type SignInResult = { ok: true } | { ok: false; message: string };

/**
 * Read the `email` claim from a Google ID token WITHOUT verifying it — purely to label the avatar/name
 * in the UI. Safety is not a concern here: the server independently verifies the same token at
 * POST /auth/google and derives the persona/capabilities we actually trust; this is display-only and
 * falls back to an empty string on any parse failure.
 */
function emailFromIdToken(idToken: string): string {
  try {
    const payload = idToken.split('.')[1];
    if (!payload) return '';
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      email?: string;
    };
    return json.email ?? '';
  } catch {
    return '';
  }
}

interface AuthState {
  user: AuthUser | null;
  token: string | null;
  /** Calls POST /auth/hr/login; returns a typed result (never throws). */
  signIn: (email: string, password: string) => Promise<SignInResult>;
  /** Exchanges a Google ID token at POST /auth/google; returns a typed result (never throws). */
  signInWithGoogle: (idToken: string) => Promise<SignInResult>;
  signOut: () => void;
  can: (capability: Capability) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({
  children,
  initialUser = null,
}: {
  children: ReactNode;
  /** Test/story seam: start already signed-in (skips the network login). */
  initialUser?: AuthUser | null;
}) {
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [token, setToken] = useState<string | null>(initialUser ? 'test-token' : null);

  // Keep the api-client's bearer in sync from the start (tests that seed `initialUser` get a token).
  if (initialUser) setAuthToken('test-token');

  const value = useMemo<AuthState>(
    () => ({
      user,
      token,
      signIn: async (email, password) => {
        const res = await apiClient.POST('/auth/hr/login', { body: { email, password } });
        if (!res.ok) {
          const message =
            res.status === 401
              ? 'Incorrect email or password.'
              : res.status === 429
                ? 'Too many attempts. Please wait and try again.'
                : (res.error.message ?? 'Sign-in failed. Please try again.');
          return { ok: false, message };
        }
        const nextUser = userFromPrincipal(res.data.principal, email);
        setAuthToken(res.data.token);
        setToken(res.data.token);
        setUser(nextUser);
        return { ok: true };
      },
      signInWithGoogle: async (idToken) => {
        const res = await apiClient.POST('/auth/google', { body: { idToken } });
        if (!res.ok) {
          const message =
            res.status === 401
              ? 'This Google account is not authorized for staff access.'
              : res.status === 429
                ? 'Too many attempts. Please wait and try again.'
                : res.status === 503
                  ? 'Google sign-in is not configured.'
                  : (res.error.message ?? 'Sign-in failed. Please try again.');
          return { ok: false, message };
        }
        const nextUser = userFromPrincipal(res.data.principal, emailFromIdToken(idToken));
        setAuthToken(res.data.token);
        setToken(res.data.token);
        setUser(nextUser);
        return { ok: true };
      },
      signOut: () => {
        setAuthToken(null);
        setToken(null);
        setUser(null);
      },
      can: (capability) => !!user?.capabilities.includes(capability),
    }),
    [user, token],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
