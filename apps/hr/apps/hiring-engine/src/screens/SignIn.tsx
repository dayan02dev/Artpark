/**
 * SignIn — staff sign-in for the Hiring Engine through ARTPARK single login (contract 1.27.0). There
 * is no persona picker: the server resolves the persona from the staff record, and App.tsx routes each
 * account to its portal (a TIR to the TIR portal, HR to the HR portal). Staff are issued by the
 * backend, so the HR server fronts both doors:
 *
 *   signin        work email + password → `POST /auth/hr/login` (the ARTPARK identity password, or the
 *                 HR-issued one, which keeps working). "First time here?" / "Forgot password?" →
 *                 `POST /auth/hr/otp/request` emails a code to issued staff only.
 *   code          verify the 6-digit code at the identity API (`identityClient`); with a password
 *                 already set, its token is exchanged at `POST /auth/session` (portal `hiring`).
 *   set-password  mandatory when the account has no password yet, and always after "forgot".
 *                 Setting it revokes every Supabase session of the account, so we then sign in with
 *                 the new password at `POST /auth/hr/login`.
 *
 * An account without staff access is refused (403) and the server's message shown here.
 *
 * Staff who sign in on the central ARTPARK sign-in page (apply.artpark.in) arrive here as
 * `/#handoff=<one-time code>`; the code is traded at `POST /auth/handoff/redeem` for their session.
 *
 * The Supabase tokens live only in this component's state — never persisted.
 */
import {
  useEffect,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { checkPasswordRules, isPasswordValid, type ApiErr } from '@artpark/api-client';
import { useAuth } from '../auth/authContext.js';
import { apiClient, identityClient } from '../lib/apiClient.js';
import { I_ArrowR, I_Check } from '../ui/index.js';

type Step =
  | { name: 'signin' }
  | { name: 'code'; forgot: boolean }
  | { name: 'set-password'; forgot: boolean; accessToken: string };

const RESEND_COOLDOWN_S = 30;
const WRONG_PASSWORD = 'Wrong email or password. First time here? Use the 6-digit code option.';
const WRONG_CODE = 'That code is wrong or has expired. Check it, or send a new one.';

/** What to tell the user when an identity or session call fails. */
function failureText(failure: ApiErr): string {
  if (failure.status === 429) return 'Too many attempts. Please wait a few minutes and try again.';
  if (failure.status === 0) {
    return "We couldn't reach the sign-in service. Check your connection and try again.";
  }
  return failure.error.message;
}

/** A label + input in the portal's form style; `aside` sits at the right of the label row. */
function SignInField({
  id,
  label,
  aside,
  ...input
}: { id: string; label: string; aside?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <label
          className="text-[12px] font-semibold"
          style={{ color: 'var(--text-muted)' }}
          htmlFor={id}
        >
          {label}
        </label>
        {aside}
      </div>
      <input
        id={id}
        className="w-full px-3.5 py-2 text-[13.5px] border rounded-md focus:outline-none focus:border-gray-400"
        style={{ borderColor: 'var(--border)' }}
        {...input}
      />
    </div>
  );
}

export function SignIn() {
  const { signIn } = useAuth();
  const [step, setStep] = useState<Step>({ name: 'signin' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [pending, setPending] = useState<'handoff' | 'signin' | 'send' | 'verify' | 'save' | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const address = email.trim();
  const busy = pending !== null;

  // Arrived from the central sign-in page: strip the one-time code from the URL first (so it never
  // lingers in history), then trade it for the session.
  useEffect(() => {
    const code = new URLSearchParams(window.location.hash.slice(1)).get('handoff');
    if (!code) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setPending('handoff');
    void apiClient.POST('/auth/handoff/redeem', { body: { code } }).then((res) => {
      setPending(null);
      if (res.ok) signIn(res.data.session, res.data.email);
      else setError(failureText(res));
    });
  }, [signIn]);

  // The resend cooldown ticks down once a second.
  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  /** Back to the password form, showing `message`. */
  const restart = (message: string) => {
    setStep({ name: 'signin' });
    setPassword('');
    setCode('');
    setNewPassword('');
    setConfirmPassword('');
    setError(message);
  };

  /** Exchange a live identity token for the hiring session; App.tsx then routes to the portal. */
  const exchange = async (accessToken: string) => {
    const res = await apiClient.POST('/auth/session', { body: { accessToken, portal: 'hiring' } });
    if (res.ok) signIn(res.data, address);
    else restart(failureText(res));
  };

  const onSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPending('signin');
    // The HR server checks the identity password, else the HR-issued one.
    const res = await apiClient.POST('/auth/hr/login', { body: { email: address, password } });
    if (res.ok) signIn(res.data, address);
    else setError(res.status === 401 || res.status === 400 ? WRONG_PASSWORD : failureText(res));
    setPending(null);
  };

  /** Email a 6-digit code: a first sign-in, or a forgotten password (`forgot`). */
  const sendCode = async (forgot: boolean) => {
    if (!address) {
      setError('Enter your work email first.');
      return;
    }
    setError(null);
    setPending('send');
    const res = await apiClient.POST('/auth/hr/otp/request', { body: { email: address } });
    setPending(null);
    if (!res.ok) {
      setError(failureText(res));
      return;
    }
    setCode('');
    setStep({ name: 'code', forgot });
    setResendIn(RESEND_COOLDOWN_S);
  };

  const onVerify = async (e: FormEvent, forgot: boolean) => {
    e.preventDefault();
    setError(null);
    setPending('verify');
    const res = await identityClient.verifyOtp(address, code);
    if (!res.ok) {
      setPending(null);
      setError(res.status === 401 ? WRONG_CODE : failureText(res));
      return;
    }
    const { accessToken } = res.data;
    // "Forgot" always sets a new password; a first sign-in must create one when the account has none.
    // A failed lookup counts as "none" — the identity API's own lookup fails closed the same way.
    const passwordSet = forgot ? null : await identityClient.getPasswordSet(accessToken);
    if (passwordSet?.ok && passwordSet.data) await exchange(accessToken);
    else setStep({ name: 'set-password', forgot, accessToken });
    setPending(null);
  };

  const onSetPassword = async (e: FormEvent, accessToken: string) => {
    e.preventDefault();
    setError(null);
    setPending('save');
    const saved = await identityClient.setPassword(accessToken, newPassword);
    if (!saved.ok) {
      setPending(null);
      setError(failureText(saved));
      return;
    }
    // Setting the password revoked `accessToken` (and every other session of the account), so sign
    // in with the new password.
    const fresh = await apiClient.POST('/auth/hr/login', {
      body: { email: address, password: newPassword },
    });
    if (fresh.ok) signIn(fresh.data, address);
    else restart('Your new password is saved. Sign in with it below.');
    setPending(null);
  };

  const heading =
    step.name === 'signin'
      ? 'Sign in.'
      : step.name === 'code'
        ? 'Check your email.'
        : step.forgot
          ? 'Set a new password.'
          : 'Create your password.';
  const lede =
    pending === 'handoff'
      ? 'Signing you in…'
      : step.name === 'signin'
        ? "Sign in with your work account. First time here? We'll email you a 6-digit code."
        : step.name === 'code'
          ? `We sent a 6-digit code to ${address}. Enter it below to continue.`
          : `${step.forgot ? 'Choose a new password' : 'One last step: create a password'} for ${address}. You'll use it to sign in from now on.`;

  return (
    <div
      className="min-h-screen flex items-center justify-center py-10"
      style={{ background: 'var(--bg-app)' }}
    >
      <div className="w-full max-w-[520px] mx-auto px-6">
        <div className="flex items-center justify-center mb-6">
          <img src="/artpark-iisc-logo.webp" alt="ARTPARK" style={{ height: '42px' }} />
        </div>
        <div className="bg-white border rounded-2xl p-7" style={{ borderColor: 'var(--border)' }}>
          <div
            className="text-[11px] font-bold tracking-[0.2em] mb-2"
            style={{ color: 'var(--art-blue)' }}
          >
            ARTPARK HIRING PORTAL
          </div>
          <h1 className="font-display text-[26px] mb-1.5" style={{ color: 'var(--art-black)' }}>
            {heading}
          </h1>
          <p id="signin-help" className="text-[13.5px] mb-5" style={{ color: 'var(--text-muted)' }}>
            {lede}
          </p>

          {error && (
            <div
              role="alert"
              className="text-[12.5px] px-3 py-2 rounded-md border mb-3"
              style={{
                borderColor: 'var(--tone-red-border)',
                background: 'var(--tone-red-bg)',
                color: 'var(--tone-red-text)',
              }}
            >
              {error}
            </div>
          )}

          {step.name === 'signin' && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                void onSignIn(e);
              }}
            >
              <SignInField
                id="signin-email"
                label="Work email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
              />
              <SignInField
                id="signin-password"
                label="Password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                aside={
                  <button
                    type="button"
                    disabled={busy}
                    className="text-[12px] font-semibold"
                    style={{ color: 'var(--art-blue)' }}
                    onClick={() => {
                      void sendCode(true);
                    }}
                  >
                    Forgot password?
                  </button>
                }
              />
              <button type="submit" disabled={busy} className="btn btn-primary w-full mt-2">
                {pending === 'signin' ? 'Signing in…' : 'Sign in'} <I_ArrowR size={14} />
              </button>
              <button
                type="button"
                disabled={busy}
                className="btn btn-ghost w-full"
                onClick={() => {
                  void sendCode(false);
                }}
              >
                {pending === 'send' ? 'Sending code…' : 'First time here? Email me a 6-digit code'}
              </button>
            </form>
          )}

          {step.name === 'code' && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                void onVerify(e, step.forgot);
              }}
            >
              <SignInField
                id="signin-code"
                label="6-digit code"
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                autoComplete="one-time-code"
                autoFocus
                aria-describedby="signin-help"
                className="w-full px-3.5 py-2 text-[16px] tracking-[0.4em] border rounded-md focus:outline-none focus:border-gray-400"
              />
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="btn btn-primary w-full mt-2"
              >
                {pending === 'verify' ? 'Verifying…' : 'Verify & continue'} <I_Check size={14} />
              </button>
              <button
                type="button"
                disabled={busy || resendIn > 0}
                className="btn btn-ghost w-full"
                onClick={() => {
                  void sendCode(step.forgot);
                }}
              >
                {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
              </button>
              <button
                type="button"
                disabled={busy}
                className="btn btn-ghost w-full"
                onClick={() => {
                  setStep({ name: 'signin' });
                  setCode('');
                  setError(null);
                }}
              >
                Use a different email
              </button>
            </form>
          )}

          {step.name === 'set-password' && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                void onSetPassword(e, step.accessToken);
              }}
            >
              <SignInField
                id="signin-new-password"
                label="New password"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                autoFocus
                aria-describedby="signin-password-rules"
              />
              <ul
                id="signin-password-rules"
                className="space-y-1"
                aria-label="Password requirements"
              >
                {checkPasswordRules(newPassword).map((rule) => (
                  <li
                    key={rule.id}
                    className="flex items-center gap-2 text-[12.5px]"
                    style={{ color: rule.passed ? 'var(--art-green)' : 'var(--text-muted)' }}
                  >
                    <span className="w-[14px] flex justify-center shrink-0" aria-hidden="true">
                      {rule.passed ? <I_Check size={13} /> : '•'}
                    </span>
                    {rule.label}
                    <span className="sr-only">{rule.passed ? '(done)' : '(not yet)'}</span>
                  </li>
                ))}
              </ul>
              <div>
                <SignInField
                  id="signin-confirm-password"
                  label="Confirm new password"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                />
                {confirmPassword !== '' && confirmPassword !== newPassword && (
                  <p className="mt-1 text-[12px]" style={{ color: 'var(--tone-red-text)' }}>
                    Passwords don&apos;t match.
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={busy || !isPasswordValid(newPassword) || newPassword !== confirmPassword}
                className="btn btn-primary w-full mt-2"
              >
                {pending === 'save'
                  ? 'Saving…'
                  : step.forgot
                    ? 'Save new password'
                    : 'Create password'}{' '}
                <I_ArrowR size={14} />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
