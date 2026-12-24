/**
 * ApplyPanel (2.B.4 → CS3.5) — the JobDetail sticky-card apply surface. Applying ALWAYS uses the
 * signed-in candidate's live profile now (the anonymous name+email quick-apply is gone), so this
 * picks between three honest states and NEVER shows a dead Apply button:
 *   • signed in WITH a live profile      → ProfileApply ("Apply with your profile" → real FIT).
 *   • signed in WITHOUT a live profile   → a "Create your profile to apply" CTA into the wizard.
 *   • NOT signed in                      → a "Sign in to apply" CTA that carries this job's URL so
 *                                          the candidate lands back HERE after sign-in (not on Browse).
 * The server remains the source of truth (authenticated createApplication needs a live profile); a
 * stale UI just shows the wrong CTA, never a broken apply.
 */
import { useLocation, useNavigate } from 'react-router-dom';
import { I_ArrowR } from './icons';
import { useAuth } from '../auth/AuthContext';
import { useMyProfile } from '../lib/candidateQueries';
import { ProfileApply } from './ProfileApply';
import type { CustomQuestion } from '@artpark/shared-types';

export function ApplyPanel({
  roleId,
  roleTitle,
  isDemo = false,
  questions = [],
}: {
  roleId: string;
  roleTitle: string;
  isDemo?: boolean;
  /** The role's application questions, asked when the candidate applies. */
  questions?: CustomQuestion[];
}): JSX.Element {
  const { isSignedIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const profileQ = useMyProfile(isSignedIn);
  const isLive = profileQ.data?.status === 'live';

  // A demo role is for demonstration only — it never accepts applications. Show that instead of any
  // Apply CTA (the server also rejects an apply with 422 DEMO_ROLE as a safety net).
  if (isDemo) {
    return (
      <div data-testid="apply-demo">
        <div
          className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
          style={{ color: 'var(--text-soft)' }}
        >
          DEMO ROLE
        </div>
        <p className="text-[12px] mb-4 leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
          This is a sample role shown for demonstration. Applications are not being accepted.
        </p>
        <button type="button" disabled className="btn btn-primary w-full" aria-disabled="true">
          Not accepting applications
        </button>
      </div>
    );
  }

  // For a signed-in candidate we must know their profile status before choosing the CTA — otherwise
  // we'd flash "Create your profile" at someone who actually has a live one. Hold a neutral state
  // until the profile query settles.
  if (isSignedIn && profileQ.isLoading) {
    return (
      <div data-testid="apply-loading">
        <div
          className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
          style={{ color: 'var(--art-blue)' }}
        >
          APPLY WITH YOUR PROFILE
        </div>
        <p className="text-[12px] leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
          Checking your profile…
        </p>
      </div>
    );
  }

  // (a) A signed-in candidate with a live profile applies for real.
  if (isSignedIn && isLive) {
    return <ProfileApply roleId={roleId} roleTitle={roleTitle} questions={questions} />;
  }

  // (b) Signed in but no live profile → send them to build/finish it (not a dead button). `data` is
  // null when there's no profile row yet ("create"), or a draft that isn't live yet ("finish").
  if (isSignedIn) {
    const hasDraft = profileQ.data != null;
    return (
      <div data-testid="apply-needs-profile">
        <div
          className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
          style={{ color: 'var(--art-blue)' }}
        >
          APPLY WITH YOUR PROFILE
        </div>
        <p className="text-[12px] mb-4 leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
          {hasDraft
            ? 'Finish your profile and make it live to apply — it takes just a few minutes and lets the hiring team review you for this role.'
            : 'Create your profile to apply — it takes about 6 minutes and lets the hiring team review you for this role.'}
        </p>
        <button
          type="button"
          // Carry THIS role so the wizard can bring the candidate straight back here to apply once
          // their profile is live — instead of dropping them on the generic Browse feed (point 3).
          onClick={() => navigate('/profile', { state: { from: `/roles/${roleId}` } })}
          className="btn btn-primary w-full"
        >
          {hasDraft ? 'Finish your profile' : 'Create your profile'} <I_ArrowR size={15} />
        </button>
      </div>
    );
  }

  // (c) Not signed in → sign in, then come straight back to THIS job (carry the current URL as
  // `from`, which SignIn already honors for its post-verify redirect).
  const from = `${location.pathname}${location.search}`;
  return (
    <div data-testid="apply-signin">
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
        style={{ color: 'var(--art-blue)' }}
      >
        APPLY WITH YOUR PROFILE
      </div>
      <p className="text-[12px] mb-4 leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
        Sign in to apply with your ARTPARK profile — we&apos;ll share it with the hiring team and
        bring you right back here.
      </p>
      <button
        type="button"
        onClick={() => navigate('/signin', { state: { from } })}
        className="btn btn-primary w-full"
      >
        Sign in to apply <I_ArrowR size={15} />
      </button>
    </div>
  );
}
