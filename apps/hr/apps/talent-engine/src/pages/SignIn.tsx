import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { I_ArrowR, I_Check, I_Mail } from '../components/icons';
import { api } from '../lib/apiClient';
import { useAuth } from '../auth/AuthContext';
import { fetchLatestOtpCode } from '../lib/devOutbox';
import { GoogleSignInButton } from '../components/GoogleSignInButton';

/* Ported from the v8 prototype SignIn (ARTPARK_Talent_Engine_Demo_v8.html, lines 1226–1270). v8 was
   a mock (single "Continue with email" → profile). Here it is wired to the REAL candidate email-OTP
   contract (server tasks 1.A.1): POST /auth/candidate/otp/request → the code lands in the server's
   dev outbox (GET /ops/outbox) → POST /auth/candidate/otp/verify → session. Two steps: email, then
   code. The v8 eyebrow/heading/privacy copy and layout are preserved. The mock LinkedIn/Google
   buttons are dropped — they cannot perform real auth, and email-OTP is the v1 candidate mechanism.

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

  async function requestCode(e: FormEvent): Promise<void> {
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
    <div className="max-w-[480px] mx-auto px-8 py-20">
      <div
        className="text-[13px] font-semibold tracking-[0.2em] mb-3"
        style={{ color: 'var(--art-blue)' }}
      >
        WELCOME
      </div>
      <h1
        className="font-display text-[36px] leading-[1.1] mb-3"
        style={{ color: 'var(--art-black)' }}
      >
        Let&apos;s get you in.
      </h1>
      <p id="signin-code-help" className="text-[15px] mb-10" style={{ color: 'var(--text-muted)' }}>
        {step === 'email'
          ? "New here? You'll create your profile next. Returning? Welcome back."
          : `We sent a 6-digit code to ${email}. Enter it below to continue.`}
      </p>

      {error && (
        <div
          className="mb-5 px-4 py-3 text-[13px] rounded-md"
          role="alert"
          style={{
            background: 'var(--tone-red-bg, #fff0f0)',
            border: '1px solid var(--tone-red-border, #f8c2c4)',
            color: 'var(--red-text)',
          }}
        >
          {error}
        </div>
      )}

      {step === 'email' ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            void requestCode(e);
          }}
        >
          <div>
            <label
              htmlFor="signin-email"
              className="text-[13px] font-semibold block mb-2"
              style={{ color: 'var(--text)' }}
            >
              Email
            </label>
            <input
              id="signin-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className="w-full px-4 py-3 text-[14px] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
          </div>
          <button type="submit" disabled={busy} className="btn btn-primary w-full">
            {busy ? 'Sending code…' : 'Continue with email'} <I_ArrowR size={16} />
          </button>

          {/* "Sign in with Google" — the whole block (divider + button) renders only when
              VITE_GOOGLE_CLIENT_ID is configured; otherwise nothing appears and OTP is the sole path. */}
          <GoogleSignInButton
            disabled={busy}
            onCredential={(idToken) => {
              void signInWithGoogle(idToken);
            }}
          />
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            void verifyCode(e);
          }}
        >
          <div>
            <label
              htmlFor="signin-code"
              className="text-[13px] font-semibold block mb-2"
              style={{ color: 'var(--text)' }}
            >
              6-digit code
            </label>
            <input
              id="signin-code"
              type="text"
              inputMode="numeric"
              required
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              autoComplete="one-time-code"
              autoFocus
              aria-describedby="signin-code-help"
              className="w-full px-4 py-3 text-[18px] tracking-[0.4em] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
          </div>
          <button
            type="submit"
            disabled={busy || code.length !== 6}
            className="btn btn-primary w-full"
          >
            {busy ? 'Verifying…' : 'Verify & continue'} <I_Check size={16} />
          </button>
          <button
            type="button"
            className="btn btn-ghost w-full"
            onClick={() => {
              setStep('email');
              setCode('');
              setError(null);
            }}
          >
            Use a different email
          </button>

          {(devHint || devCode) && (
            <div
              className="mt-2 px-4 py-3 text-[12px] rounded-md flex items-start gap-2"
              style={{
                background: 'var(--tone-amber-bg)',
                border: '1px solid var(--tone-amber-border)',
                color: 'var(--tone-amber-text)',
              }}
            >
              <I_Mail size={14} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">Dev sign-in code</div>
                <div>{devHint ?? 'Dev only: the code was written to the dev outbox.'}</div>
                {devCode && (
                  <div className="mt-1">
                    Code: <span className="font-bold tracking-widest">{devCode}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </form>
      )}

      <p className="mt-8 text-[12px] text-center" style={{ color: 'var(--text-muted)' }}>
        By continuing, you agree to ARTPARK&apos;s Privacy Notice. We never publicly list candidate
        profiles — our platform is invite-only for verified founders and recruiters.
      </p>
    </div>
  );
}
