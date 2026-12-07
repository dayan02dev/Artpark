import { useEffect, useRef, useState } from 'react';

/**
 * "Sign in with Google" button (Google Identity Services). Renders Google's official button, which on
 * account selection hands us a signed ID token (`credential`); we pass it to `onCredential`, which
 * exchanges it at POST /auth/google for a session. The GSI script is loaded lazily here (no index.html
 * edit), so nothing Google-related loads unless this button mounts.
 *
 * Fallback-safe: when VITE_GOOGLE_CLIENT_ID is unset the button renders NOTHING (returns null), so
 * OTP sign-in is the sole path — exactly the behaviour when Google isn't configured. No client id,
 * no Google UI, no network to Google.
 */
const GSI_SRC = 'https://accounts.google.com/gsi/client';

interface GoogleSignInButtonProps {
  /** Called with the Google ID token when the user picks an account. */
  onCredential: (idToken: string) => void;
  /** Disable interaction while an exchange is in flight. */
  disabled?: boolean;
}

/** Load the GSI script once per page; resolves when `window.google.accounts.id` is available. */
function loadGsi(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('GSI failed to load')));
      return;
    }
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('GSI failed to load'));
    document.head.appendChild(script);
  });
}

export function GoogleSignInButton({
  onCredential,
  disabled,
}: GoogleSignInButtonProps): JSX.Element | null {
  const clientId = import.meta.env['VITE_GOOGLE_CLIENT_ID'] as string | undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  // Keep the latest callback without re-initializing GSI on every render.
  const cbRef = useRef(onCredential);
  cbRef.current = onCredential;

  useEffect(() => {
    if (!clientId || !containerRef.current) return;
    let cancelled = false;
    void loadGsi()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp: { credential?: string }) => {
            if (resp.credential) cbRef.current(resp.credential);
          },
        });
        window.google.accounts.id.renderButton(containerRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          width: 360,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  // No client id configured → render nothing (OTP remains the only path).
  if (!clientId) return null;
  if (failed) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1" style={{ background: 'var(--border-strong)' }} />
        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          or
        </span>
        <span className="h-px flex-1" style={{ background: 'var(--border-strong)' }} />
      </div>
      <div className="flex justify-center">
        <div
          ref={containerRef}
          aria-label="Sign in with Google"
          style={disabled ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
        />
      </div>
    </div>
  );
}
