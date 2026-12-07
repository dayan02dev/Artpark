import { useEffect, useRef, useState } from 'react';

/**
 * "Sign in with Google" button (Google Identity Services) for the HR portal. Renders Google's official
 * button; on account selection Google hands us a signed ID token (`credential`) which we pass to
 * `onCredential` to exchange at POST /auth/google. The GSI script loads lazily here (no index.html
 * edit). Fallback-safe: when VITE_GOOGLE_CLIENT_ID is unset the button renders nothing, so
 * email+password stays the only staff path.
 */
const GSI_SRC = 'https://accounts.google.com/gsi/client';

interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => void;
  disabled?: boolean;
}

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
          width: 320,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (!clientId || failed) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1" style={{ background: 'var(--border-strong)' }} />
        <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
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
