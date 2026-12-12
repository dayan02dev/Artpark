import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/apiClient';
import { useAuth } from '../auth/AuthContext';
import { fetchLatestOtpCode } from '../lib/devOutbox';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { SiteChrome } from '../components/SiteChrome';

/* The ARTPARK website redesign's sign-in page (artpark-pages/sign-in/index.html) inside the website
   frame (SiteChrome), wired to the candidate email-OTP contract (server tasks 1.A.1):
   POST /auth/candidate/otp/request → the code lands in the server's dev outbox (GET /ops/outbox) → POST /auth/candidate/otp/verify → session. Two steps: email, then
   code. Candidates have no password, so the design's password field becomes the code step.

   The dev hint below is a dev/demo convenience: it reads the plaintext code from the DEV-ONLY
   /ops/dev/latest-otp route (404 in production, where the hint simply does not render).
   /ops/outbox itself redacts OTP bodies, so the code never leaks through the outbox listing. */

type Step = 'email' | 'code';

export function SignIn(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn } = useAuth();

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devHint, setDevHint] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);

  // Where to go after a successful sign-in (defaults to the profile wizard, per v8 flow). A returning
  // candidate whose profile is already live is bounced from the wizard to their matched Browse.
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/profile';

  async function requestCode(e: { preventDefault(): void }): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await api.POST('/auth/candidate/otp/request', { body: { email } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message || 'Could not send a code. Check the email and try again.');
      return;
    }
    setDevHint(res.data.devHint ?? null);
    // Dev/demo convenience: read the code the server just "emailed" from its dev outbox so the flow
    // is demoable without a real inbox. In production /ops/outbox 404s and this stays null.
    setDevCode(await fetchLatestOtpCode(email));
    setStep('code');
  }

  async function verifyCode(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await api.POST('/auth/candidate/otp/verify', { body: { email, code } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message || 'That code is not valid. Try again.');
      return;
    }
    signIn(res.data);
    navigate(redirectTo, { replace: true });
  }

  // Exchange a Google ID token for a session (POST /auth/google). Falls through to a readable error;
  // OTP stays available if Google isn't configured or the exchange fails.
  async function signInWithGoogle(idToken: string): Promise<void> {
    setError(null);
    setBusy(true);
    const res = await api.POST('/auth/google', { body: { idToken } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message || 'Google sign-in failed. Try email instead.');
      return;
    }
    signIn(res.data);
    navigate(redirectTo, { replace: true });
  }

  return (
    <SiteChrome>
      <section style={{ padding: 'clamp(40px,7vw,88px) 0 clamp(56px,9vw,112px)' }}>
        <div style={{ maxWidth: 1180, margin: '0 auto', padding: '0 24px' }}>
          <div style={{ maxWidth: 760, margin: '0 auto' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: '8px 20px',
                paddingBottom: 18,
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span className="eyebrow">ARTPARK</span>
              <span className="eyebrow">
                {step === 'email' ? 'Sign in · Email + 6-digit code' : 'Sign in · Enter your code'}
              </span>
            </div>
            <h1
              style={{
                fontSize: 'clamp(36px,6.4vw,80px)',
                lineHeight: 1.05,
                marginTop: 40,
                textAlign: 'center',
                textWrap: 'balance',
              }}
            >
              One Sign-on for <span className="tt">startups, innovators and reviewers</span>
            </h1>
            <p
              id="signin-code-help"
              style={{
                margin: '22px auto 0',
                maxWidth: 680,
                fontSize: 'clamp(16px,2vw,18px)',
                lineHeight: 1.7,
                color: 'var(--ink-soft)',
                textAlign: 'center',
              }}
            >
              {step === 'email'
                ? 'Enter your email and we’ll send you a 6-digit code to pick up where you left off.'
                : `We sent a 6-digit code to ${email}. Enter it below to continue.`}
            </p>

            <form
              style={{ marginTop: 36, display: 'flex', flexDirection: 'column', gap: 28 }}
              onSubmit={(e) => {
                void (step === 'email' ? requestCode(e) : verifyCode(e));
              }}
            >
              {step === 'email' ? (
                <input
                  id="signin-email"
                  className="si-in"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-label="Email"
                  placeholder="Email"
                  autoComplete="email"
                />
              ) : (
                <input
                  id="signin-code"
                  className="si-in"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  aria-label="6-digit code"
                  placeholder="6-digit code"
                  autoComplete="one-time-code"
                  autoFocus
                  aria-describedby="signin-code-help"
                  style={code ? { letterSpacing: '0.4em' } : undefined}
                />
              )}
              <div style={{ textAlign: 'center' }}>
                <button
                  type="submit"
                  className="btn btn-dark"
                  disabled={busy || (step === 'code' && code.length !== 6)}
                  style={{ minHeight: 50, padding: '12px 24px', fontSize: 16, justifyContent: 'center', cursor: 'pointer' }}
                >
                  {step === 'email'
                    ? busy
                      ? 'Sending code…'
                      : 'Email me a code'
                    : busy
                      ? 'Verifying…'
                      : 'Sign in'}{' '}
                  <span className="arrow">→</span>
                </button>
                {error && (
                  <p role="alert" style={{ margin: '14px 0 0', fontSize: 14, color: '#c8343a' }}>
                    {error}
                  </p>
                )}
              </div>
            </form>

            {step === 'email' ? (
              // "Sign in with Google" renders only when VITE_GOOGLE_CLIENT_ID is configured.
              <div style={{ marginTop: 32 }}>
                <GoogleSignInButton
                  disabled={busy}
                  onCredential={(idToken) => {
                    void signInWithGoogle(idToken);
                  }}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, marginTop: 48 }}>
                <button type="button" className="si-ul" style={LINK_BUTTON} disabled={busy} onClick={(e) => void requestCode(e)}>
                  Resend the code ↗
                </button>
                <button
                  type="button"
                  className="si-ul"
                  style={LINK_BUTTON}
                  onClick={() => {
                    setStep('email');
                    setCode('');
                    setError(null);
                  }}
                >
                  Use a different email ↗
                </button>
                {(devHint || devCode) && (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-soft)', textAlign: 'center' }}>
                    {devHint ?? 'Dev only: the code was written to the dev outbox.'}
                    {devCode && <b> Code: {devCode}</b>}
                  </p>
                )}
              </div>
            )}

            <div style={{ borderTop: '1px dashed var(--line-strong)', marginTop: 28, paddingTop: 24 }}>
              <p style={{ margin: 0, fontSize: 16, textAlign: 'center' }}>
                New to ARTPARK? Sign in with your email and your profile starts right after.
              </p>
              <p className="eyebrow" style={{ margin: '28px 0 0', textAlign: 'center' }}>
                By continuing you agree to our terms and data policy
              </p>
            </div>
          </div>
        </div>
      </section>
    </SiteChrome>
  );
}

// The design's underlined text links (.si-ul) used as buttons.
const LINK_BUTTON = { background: 'none', borderTop: 0, borderLeft: 0, borderRight: 0, cursor: 'pointer', font: 'inherit', fontSize: 12, fontWeight: 400 } as const;
