import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { checkPasswordRules, isPasswordValid, type ApiErr } from '@artpark/api-client';
import { api, identity } from '../lib/apiClient';
import { useAuth } from '../auth/AuthContext';
import { SiteChrome } from '../components/SiteChrome';

/* The ARTPARK website redesign's sign-in page (artpark-pages/sign-in/index.html) inside the website
   frame (SiteChrome), wired to ARTPARK single login (contract 1.27.0): the candidate signs in against
   the shared identity API (`identity` in lib/apiClient), then the Supabase access token is exchanged
   at POST /auth/session for the careers session.

     signin        email + password. "First time here?" and "Forgot password?" email a 6-digit code.
     code          enter the code (resend after a 30s cooldown).
     set-password  mandatory when the account has no password yet, and always after "forgot".
                   Setting it revokes every Supabase session of the account, so we sign in again
                   with the new password and exchange THAT token.

   The Supabase tokens live only in this component's state — never persisted. */

type Step =
  | { name: 'signin' }
  | { name: 'code'; forgot: boolean }
  | { name: 'set-password'; forgot: boolean; accessToken: string };

const RESEND_COOLDOWN_S = 30;
const WRONG_PASSWORD = 'Wrong email or password. First time here? Use the 6-digit code option.';
const WRONG_CODE = 'That code is wrong or has expired. Check it, or send a new one.';

/** What to tell the candidate when an identity or session call fails. */
function failureText(failure: ApiErr): string {
  if (failure.status === 429) return 'Too many attempts. Please wait a few minutes and try again.';
  if (failure.status === 0) {
    return "We couldn't reach the sign-in service. Check your connection and try again.";
  }
  return failure.error.message;
}

export function SignIn(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn } = useAuth();

  const [step, setStep] = useState<Step>({ name: 'signin' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [pending, setPending] = useState<'signin' | 'send' | 'verify' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Where to go after a successful sign-in (defaults to the profile wizard, per v8 flow). A returning
  // candidate whose profile is already live is bounced from the wizard to their matched Browse.
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/profile';
  const address = email.trim();
  const busy = pending !== null;

  // The resend cooldown ticks down once a second.
  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  /** Back to the password form, showing `message`. */
  function restart(message: string): void {
    setStep({ name: 'signin' });
    setPassword('');
    setCode('');
    setNewPassword('');
    setConfirmPassword('');
    setError(message);
  }

  /** Exchange a live identity token for the careers session, then continue. */
  async function exchange(accessToken: string): Promise<void> {
    const res = await api.POST('/auth/session', { body: { accessToken, portal: 'careers' } });
    if (!res.ok) {
      restart(failureText(res));
      return;
    }
    signIn(res.data);
    navigate(redirectTo, { replace: true });
  }

  async function onSignIn(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setPending('signin');
    const res = await identity.signInWithPassword(address, password);
    // A 422 is a password that cannot be valid at all (e.g. too short) — same answer as a wrong one.
    if (res.ok) await exchange(res.data.accessToken);
    else setError(res.status === 401 || res.status === 422 ? WRONG_PASSWORD : failureText(res));
    setPending(null);
  }

  /** Email a 6-digit code: a first sign-in, or a forgotten password (`forgot`). */
  async function sendCode(forgot: boolean): Promise<void> {
    if (!address) {
      setError('Enter your email address first.');
      return;
    }
    setError(null);
    setPending('send');
    const res = await identity.requestOtp(address, 'careers');
    setPending(null);
    if (!res.ok) {
      setError(failureText(res));
      return;
    }
    setCode('');
    setStep({ name: 'code', forgot });
    setResendIn(RESEND_COOLDOWN_S);
  }

  async function onVerify(e: FormEvent, forgot: boolean): Promise<void> {
    e.preventDefault();
    setError(null);
    setPending('verify');
    const res = await identity.verifyOtp(address, code);
    if (!res.ok) {
      setPending(null);
      setError(res.status === 401 ? WRONG_CODE : failureText(res));
      return;
    }
    const { accessToken } = res.data;
    // "Forgot" always sets a new password; a first sign-in must create one when the account has none.
    // A failed lookup counts as "none" — the identity API's own lookup fails closed the same way.
    const passwordSet = forgot ? null : await identity.getPasswordSet(accessToken);
    if (passwordSet?.ok && passwordSet.data) await exchange(accessToken);
    else setStep({ name: 'set-password', forgot, accessToken });
    setPending(null);
  }

  async function onSetPassword(e: FormEvent, accessToken: string): Promise<void> {
    e.preventDefault();
    setError(null);
    setPending('save');
    const saved = await identity.setPassword(accessToken, newPassword);
    if (!saved.ok) {
      setPending(null);
      setError(failureText(saved));
      return;
    }
    // Setting the password revoked `accessToken` (and every other session of the account), so sign
    // in with the new password for a live token.
    const fresh = await identity.signInWithPassword(address, newPassword);
    if (fresh.ok) await exchange(fresh.data.accessToken);
    else restart('Your new password is saved. Sign in with it below.');
    setPending(null);
  }

  const eyebrow =
    step.name === 'signin'
      ? 'Sign in · Email + password'
      : step.name === 'code'
        ? 'Sign in · Enter your code'
        : step.forgot
          ? 'Sign in · New password'
          : 'Sign in · Create a password';
  const lede =
    step.name === 'signin'
      ? 'Returning? Sign in with your email and password. First time here? We’ll email you a 6-digit code, then you’ll create a password.'
      : step.name === 'code'
        ? `We sent a 6-digit code to ${address}. Enter it below to continue.`
        : `${step.forgot ? 'Choose a new password' : 'One last step: create a password'} for ${address}. You'll use it to sign in from now on.`;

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
              <span className="eyebrow">{eyebrow}</span>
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
              {step.name !== 'set-password' ? (
                <>
                  One Sign-on for <span className="tt">startups, innovators and reviewers</span>
                </>
              ) : step.forgot ? (
                'Set a new password.'
              ) : (
                'Create your password.'
              )}
            </h1>
            <p
              id="signin-help"
              style={{
                margin: '22px auto 0',
                maxWidth: 680,
                fontSize: 'clamp(16px,2vw,18px)',
                lineHeight: 1.7,
                color: 'var(--ink-soft)',
                textAlign: 'center',
              }}
            >
              {lede}
            </p>

            {step.name === 'signin' && (
              <form
                style={FORM}
                onSubmit={(e) => {
                  void onSignIn(e);
                }}
              >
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
                <input
                  id="signin-password"
                  className="si-in"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-label="Password"
                  placeholder="Password"
                  autoComplete="current-password"
                />
                <div style={{ textAlign: 'center' }}>
                  <button type="submit" className="btn btn-dark" disabled={busy} style={PRIMARY}>
                    {pending === 'signin' ? 'Signing in…' : 'Sign in'}
                  </button>
                  <ErrorLine error={error} />
                </div>
                <div style={LINKS}>
                  <button
                    type="button"
                    className="si-ul"
                    style={LINK_BUTTON}
                    disabled={busy}
                    onClick={() => {
                      void sendCode(false);
                    }}
                  >
                    {pending === 'send'
                      ? 'Sending code…'
                      : 'First time here? Email me a 6-digit code'}
                  </button>
                  <button
                    type="button"
                    className="si-ul"
                    style={LINK_BUTTON}
                    disabled={busy}
                    onClick={() => {
                      void sendCode(true);
                    }}
                  >
                    Forgot password?
                  </button>
                </div>
              </form>
            )}

            {step.name === 'code' && (
              <form
                style={FORM}
                onSubmit={(e) => {
                  void onVerify(e, step.forgot);
                }}
              >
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
                  aria-describedby="signin-help"
                  style={code ? { letterSpacing: '0.4em' } : undefined}
                />
                <div style={{ textAlign: 'center' }}>
                  <button
                    type="submit"
                    className="btn btn-dark"
                    disabled={busy || code.length !== 6}
                    style={PRIMARY}
                  >
                    {pending === 'verify' ? 'Verifying…' : 'Verify & continue'}
                  </button>
                  <ErrorLine error={error} />
                </div>
                <div style={LINKS}>
                  <button
                    type="button"
                    className="si-ul"
                    style={LINK_BUTTON}
                    disabled={busy || resendIn > 0}
                    onClick={() => {
                      void sendCode(step.forgot);
                    }}
                  >
                    {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
                  </button>
                  <button
                    type="button"
                    className="si-ul"
                    style={LINK_BUTTON}
                    disabled={busy}
                    onClick={() => {
                      setStep({ name: 'signin' });
                      setCode('');
                      setError(null);
                    }}
                  >
                    Use a different email
                  </button>
                </div>
              </form>
            )}

            {step.name === 'set-password' && (
              <form
                style={FORM}
                onSubmit={(e) => {
                  void onSetPassword(e, step.accessToken);
                }}
              >
                <input
                  id="signin-new-password"
                  className="si-in"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  aria-label="New password"
                  placeholder="New password"
                  autoComplete="new-password"
                  autoFocus
                  aria-describedby="signin-password-rules"
                />
                <ul
                  id="signin-password-rules"
                  aria-label="Password requirements"
                  style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}
                >
                  {checkPasswordRules(newPassword).map((rule) => (
                    <li
                      key={rule.id}
                      style={{
                        fontSize: 14,
                        color: rule.passed ? 'var(--ink)' : 'var(--ink-soft)',
                        display: 'flex',
                        gap: 8,
                      }}
                    >
                      <span aria-hidden="true">{rule.passed ? '✓' : '•'}</span>
                      {rule.label}
                      <span className="sr-only">{rule.passed ? '(done)' : '(not yet)'}</span>
                    </li>
                  ))}
                </ul>
                <div>
                  <input
                    id="signin-confirm-password"
                    className="si-in"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    aria-label="Confirm new password"
                    placeholder="Confirm new password"
                    autoComplete="new-password"
                  />
                  {confirmPassword !== '' && confirmPassword !== newPassword && (
                    <p style={{ margin: '10px 0 0', fontSize: 14, color: '#c8343a' }}>
                      Passwords don&apos;t match.
                    </p>
                  )}
                </div>
                <div style={{ textAlign: 'center' }}>
                  <button
                    type="submit"
                    className="btn btn-dark"
                    disabled={
                      busy || !isPasswordValid(newPassword) || newPassword !== confirmPassword
                    }
                    style={PRIMARY}
                  >
                    {pending === 'save'
                      ? 'Saving…'
                      : step.forgot
                        ? 'Save new password'
                        : 'Create password'}
                  </button>
                  <ErrorLine error={error} />
                </div>
              </form>
            )}

            <div
              style={{ borderTop: '1px dashed var(--line-strong)', marginTop: 28, paddingTop: 24 }}
            >
              <p style={{ margin: 0, fontSize: 16, textAlign: 'center' }}>
                One ARTPARK account for careers and applications. New here? Your profile starts
                right after you create your password.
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

function ErrorLine({ error }: { error: string | null }): JSX.Element | null {
  if (!error) return null;
  return (
    <p role="alert" style={{ margin: '14px 0 0', fontSize: 14, color: '#c8343a' }}>
      {error}
    </p>
  );
}

const FORM = { marginTop: 36, display: 'flex', flexDirection: 'column', gap: 28 } as const;
const PRIMARY = {
  minHeight: 50,
  padding: '12px 24px',
  fontSize: 16,
  justifyContent: 'center',
  cursor: 'pointer',
} as const;
const LINKS = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: '14px 28px',
} as const;
// The design's underlined text links (.si-ul) used as buttons.
const LINK_BUTTON = {
  background: 'none',
  borderTop: 0,
  borderLeft: 0,
  borderRight: 0,
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 400,
} as const;
