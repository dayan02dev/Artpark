/**
 * SignIn — a PLAIN staff sign-in for the Hiring Engine: one email+password form. There is no persona
 * picker — everyone signs in through `POST /auth/hr/login`, the server resolves the persona from the
 * user record, and App.tsx routes each account to its portal (a TIR to the TIR portal, HR to the HR
 * portal). The account, not a choice on this screen, decides what they see.
 */
import { useState } from 'react';
import { useAuth } from '../auth/authContext.js';
import { I_ArrowR } from '../ui/index.js';

export function SignIn() {
  const { signIn } = useAuth();
  // Plain login: one email+password form. The persona (TIR vs HR) comes from the SERVER'S response
  // and App.tsx routes each account to its portal — no persona picker on this screen.
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    void signIn(email, password).then((result) => {
      setSubmitting(false);
      if (!result.ok) setError(result.message);
    });
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center py-10"
      style={{ background: 'var(--bg-app)' }}
    >
      <div className="w-full max-w-[520px] mx-auto px-6">
        <div className="flex items-center justify-center mb-6">
          <img
            src="https://images.squarespace-cdn.com/content/v1/656da8a33674465c6ee4de76/34780872-16e8-4322-ad17-3a1c84a0668a/ARTPARK+with+IISc+Logo+%281%29.png?format=500w"
            alt="ARTPARK"
            style={{ height: '42px' }}
          />
        </div>
        <div className="bg-white border rounded-2xl p-7" style={{ borderColor: 'var(--border)' }}>
          <div
            className="text-[11px] font-bold tracking-[0.2em] mb-2"
            style={{ color: 'var(--art-blue)' }}
          >
            ARTPARK HIRING PORTAL
          </div>
          <h1 className="font-display text-[26px] mb-1.5" style={{ color: 'var(--art-black)' }}>
            Sign in.
          </h1>
          <p className="text-[13.5px] mb-5" style={{ color: 'var(--text-muted)' }}>
            Sign in with your work account.
          </p>

          <form className="space-y-3" onSubmit={onSubmit}>
            <div>
              <label
                className="text-[12px] font-semibold block mb-1"
                style={{ color: 'var(--text-muted)' }}
                htmlFor="signin-email"
              >
                Work email
              </label>
              <input
                id="signin-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                className="w-full px-3.5 py-2 text-[13.5px] border rounded-md focus:outline-none focus:border-gray-400"
                style={{ borderColor: 'var(--border)' }}
              />
            </div>
            <div>
              <label
                className="text-[12px] font-semibold block mb-1"
                style={{ color: 'var(--text-muted)' }}
                htmlFor="signin-password"
              >
                Password
              </label>
              <input
                id="signin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className="w-full px-3.5 py-2 text-[13.5px] border rounded-md focus:outline-none focus:border-gray-400"
                style={{ borderColor: 'var(--border)' }}
              />
            </div>
            {error && (
              <div
                role="alert"
                className="text-[12.5px] px-3 py-2 rounded-md border"
                style={{
                  borderColor: 'var(--tone-red-border)',
                  background: 'var(--tone-red-bg)',
                  color: 'var(--tone-red-text)',
                }}
              >
                {error}
              </div>
            )}
            <button type="submit" disabled={submitting} className="btn btn-primary w-full mt-2">
              {submitting ? 'Signing in…' : 'Sign in'} <I_ArrowR size={14} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
