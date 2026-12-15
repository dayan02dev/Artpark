import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  clearSession,
  loadSession,
  saveSession,
  type AuthSession,
  type Principal,
} from './session';

interface AuthContextValue {
  session: AuthSession | null;
  principal: Principal | null;
  isSignedIn: boolean;
  /** Persist a freshly-issued session (POST /auth/session) and flip the app to signed-in. */
  signIn: (session: AuthSession) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Owns the candidate session. The token itself lives in localStorage (session.ts) so the api-client
 * can read it synchronously per request; this context mirrors it as React state and keeps the two in
 * sync across tabs (storage event) and after a 401 (the apiClient dispatches `artpark:session`).
 */
export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());

  useEffect(() => {
    const sync = (): void => setSession(loadSession());
    window.addEventListener('storage', sync);
    window.addEventListener('artpark:session', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('artpark:session', sync);
    };
  }, []);

  const signIn = useCallback((next: AuthSession) => {
    saveSession(next);
    setSession(next);
  }, []);

  const signOut = useCallback(() => {
    clearSession();
    setSession(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      principal: session?.principal ?? null,
      isSignedIn: Boolean(session?.token),
      signIn,
      signOut,
    }),
    [session, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
