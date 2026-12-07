/**
 * ProfileWizard — the 6-step candidate profile wizard (tasks 2.B.1 steps 1–3, 2.B.2 steps 4–6 +
 * preview + go-live), ported from the v8 talent prototype. Each step autosaves its own fields to the
 * real `PATCH /candidates/me/steps/{step}` on Continue; step 4's mock résumé parse lands on a confirm
 * screen and is only persisted when the candidate confirms (invariant #4 — never auto-submitted).
 * "Make my profile live" calls the real go-live, then ProfileDone.
 *
 * A candidate reaches this at `/profile` after OTP sign-in. If they have no profile row yet we capture
 * DPDP consent + name first (POST /candidates), then run the steps. A candidate whose profile is
 * already live is sent to Browse (their matched feed) rather than re-running the wizard.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { CandidateProfile } from '@artpark/shared-types';
import { useAuth } from '../auth/AuthContext';
import { useMyProfile, useCreateDraft, usePatchStep, useGoLive } from '../lib/candidateQueries';
import { ProfileNav } from '../components/wizard/shell';
import { stepCompleteness, stepPatchFrom } from '../components/wizard/completeness';
import { ConsentGate } from '../components/wizard/ConsentGate';
import { Step1Personal } from '../components/wizard/steps/Step1Personal';
import { Step2Location } from '../components/wizard/steps/Step2Location';
import { Step3Roles } from '../components/wizard/steps/Step3Roles';
import { Step4Experience } from '../components/wizard/steps/Step4Experience';
import { Step5Career } from '../components/wizard/steps/Step5Career';
import { Step6About } from '../components/wizard/steps/Step6About';
import { ProfilePreview } from '../components/wizard/ProfilePreview';
import { ProfileDone } from '../components/wizard/ProfileDone';

/** The wizard's working copy of the profile — a superset (skills etc. ride along legally). */
export type WizardForm = CandidateProfile & Record<string, unknown>;

type Cursor = 1 | 2 | 3 | 4 | 5 | 6 | 'preview' | 'done';

export function ProfileWizard(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const { isSignedIn } = useAuth();
  // A role URL the candidate came from (clicked "Create your profile" on a job, point 3). When set, we
  // return them to THAT role to apply after go-live instead of the generic Browse feed. Only honour a
  // same-origin role path, never an arbitrary redirect.
  const fromRole = (() => {
    const f = (location.state as { from?: string } | null)?.from;
    return typeof f === 'string' && /^\/roles\/[^/]+$/.test(f) ? f : null;
  })();
  const profileQ = useMyProfile(isSignedIn);
  const createDraft = useCreateDraft();
  // A dedicated PATCH mutation for jump-autosave (separate from a step's own Continue save).
  const jumpSave = usePatchStep();

  const [cursor, setCursor] = useState<Cursor>(1);
  // Local working copy seeded from the server profile; each step merges its edits and autosaves.
  const [form, setForm] = useState<WizardForm | null>(null);
  // Steps the candidate has visited AND saved this session — the completeness signal for the optional
  // steps (4/6), which have no required fields (CS2.2: their tick must reflect saved, not first render).
  const [savedSteps, setSavedSteps] = useState<ReadonlySet<number>>(() => new Set());
  const markSaved = (step: number): void =>
    setSavedSteps((prev) => (prev.has(step) ? prev : new Set(prev).add(step)));

  const profile = profileQ.data;
  // Seed the working copy once the profile loads (or after consent creates the draft).
  const seeded = useMemo(() => (profile ? (profile as WizardForm) : null), [profile]);
  const working = form ?? seeded;

  if (!isSignedIn) {
    return (
      <Centered>
        <p className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
          Please{' '}
          <button
            className="font-semibold"
            style={{ color: 'var(--art-blue)' }}
            onClick={() => navigate('/signin', { state: { from: '/profile' } })}
          >
            sign in
          </button>{' '}
          to build your profile.
        </p>
      </Centered>
    );
  }

  if (profileQ.isLoading) {
    return (
      <Centered>
        <p className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
          Loading your profile…
        </p>
      </Centered>
    );
  }

  // A genuine load failure (not the 404 "no profile yet", which the hook maps to null) must NOT fall
  // through to the ConsentGate — that would drop the candidate into re-consent over an existing profile
  // (a11y H8 / data hazard). Surface an explicit error with a retry instead.
  if (profileQ.isError) {
    return (
      <Centered>
        <div className="font-display text-[22px] mb-2" style={{ color: 'var(--art-black)' }}>
          We couldn’t load your profile.
        </div>
        <p className="text-[14px] mb-6" style={{ color: 'var(--text-muted)' }}>
          Something went wrong reaching the server. Your saved profile is safe — try again.
        </p>
        <button onClick={() => void profileQ.refetch()} className="btn btn-primary">
          Try again
        </button>
      </Centered>
    );
  }

  // A candidate whose profile is already live has finished the wizard — send them to the role they came
  // to apply for (point 3), else to their matched feed.
  if (profile?.status === 'live' && cursor !== 'done') {
    navigate(fromRole ?? '/roles', { replace: true });
    return <span />;
  }

  // No consent captured yet → the entry gate (DPDP consent + name) which creates/completes the draft.
  const needsConsent = !profile || profile.consent !== true;
  if (needsConsent) {
    return (
      <ConsentGate
        saving={createDraft.isPending}
        error={createDraft.error?.message ?? null}
        onConsent={(identity) => {
          createDraft.mutate({ consent: true, ...identity }, { onSuccess: (p) => setForm(p) });
        }}
      />
    );
  }

  if (!working) {
    return (
      <Centered>
        <p className="text-[14px]" style={{ color: 'var(--text-soft)' }}>
          Preparing your profile…
        </p>
      </Centered>
    );
  }

  const patch = (next: WizardForm): void => setForm(next);

  // Free navigation (PRE.5): jumping to any step autosaves the CURRENT step first (same per-step PATCH,
  // so the strict server schema + go-live validation still hold — a jump never bypasses required-field
  // checks). If the current step is a numeric wizard step we flush its fields; from preview there's
  // nothing to flush. Nav is always allowed even if the save fails (the edits stay in the working copy).
  const jumpTo = (step: number): void => {
    const target = step as Cursor;
    if (typeof cursor === 'number' && working) {
      const fields = stepPatchFrom(cursor, working);
      if (Object.keys(fields).length > 0) {
        const from = cursor;
        jumpSave.mutate(
          { step: from, body: fields },
          {
            onSuccess: (p) => {
              setForm({ ...working, ...(p as WizardForm) });
              markSaved(from); // jumping away is a save — the step counts as visited-and-saved
            },
          },
        );
      }
    }
    setCursor(target);
  };

  // The effective saved-set = steps saved this session ∪ optional steps whose markers are already
  // PERSISTED (a returning candidate who saved step 4/6 before keeps that tick after reload). Step 4's
  // marker is `expPath`/`resumeUploaded` (set by its Continue/Skip); step 6's is any about-you field.
  const effectiveSaved = new Set(savedSteps);
  if (working) {
    if (working['expPath'] !== undefined || working['resumeUploaded'] !== undefined)
      effectiveSaved.add(4);
    if (working.tagline || working.looking || working.proud || working['projectLinks'])
      effectiveSaved.add(6);
  }
  const completeness = stepCompleteness(working, effectiveSaved);

  if (cursor === 'done') {
    return (
      <ProfileDone
        fromRole={fromRole}
        onReturnToRole={fromRole ? () => navigate(fromRole) : undefined}
        onBrowse={() => navigate('/roles')}
        onApplications={() => navigate('/applications')}
      />
    );
  }

  if (cursor === 'preview') {
    return (
      <WizardLayout current={6} completeness={completeness} onJump={jumpTo}>
        <ProfilePreview
          form={working}
          onEdit={(step) => setCursor((step ?? 6) as Cursor)}
          onLive={() => setCursor('done')}
        />
      </WizardLayout>
    );
  }

  const stepProps = {
    form: working,
    onChange: patch,
    onBack: cursor > 1 ? () => setCursor((cursor - 1) as Cursor) : undefined,
  };

  // A step's onNext fires only AFTER its own save succeeds (see useStepSave), so advancing = saved.
  const advance = (from: number, to: Cursor): void => {
    markSaved(from);
    setCursor(to);
  };

  return (
    <WizardLayout current={cursor} completeness={completeness} onJump={jumpTo}>
      {cursor === 1 && <Step1Personal {...stepProps} onNext={() => advance(1, 2)} />}
      {cursor === 2 && <Step2Location {...stepProps} onNext={() => advance(2, 3)} />}
      {cursor === 3 && <Step3Roles {...stepProps} onNext={() => advance(3, 4)} />}
      {cursor === 4 && <Step4Experience {...stepProps} onNext={() => advance(4, 5)} />}
      {cursor === 5 && <Step5Career {...stepProps} onNext={() => advance(5, 6)} />}
      {cursor === 6 && <Step6About {...stepProps} onNext={() => advance(6, 'preview')} />}
    </WizardLayout>
  );
}

/**
 * Two-column layout: the step nav rail + the step body. On a step change the step region is focused
 * (a11y C2) so a keyboard/SR user lands on the new step instead of being stranded at the bottom of the
 * old one; `aria-live="polite"` announces the change. The region is `tabIndex={-1}` (programmatically
 * focusable, not a tab stop).
 */
function WizardLayout({
  current,
  completeness,
  onJump,
  children,
}: {
  current: number;
  completeness: Record<number, boolean>;
  onJump: (step: number) => void;
  children: React.ReactNode;
}): JSX.Element {
  const regionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    regionRef.current?.focus();
  }, [current]);

  return (
    <div className="max-w-[1080px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-10 flex flex-col lg:flex-row gap-6 lg:gap-10">
      <ProfileNav current={current} completeness={completeness} onJump={onJump} />
      <div
        ref={regionRef}
        tabIndex={-1}
        role="region"
        aria-label={`Profile wizard — step ${current} of 6`}
        aria-live="polite"
        className="flex-1 min-w-0 max-w-[640px] outline-none"
      >
        {children}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="max-w-[720px] mx-auto px-4 sm:px-8 py-16 sm:py-24 text-center">{children}</div>
  );
}

/** The shared props every step component receives. */
export interface StepProps {
  form: WizardForm;
  onChange: (next: WizardForm) => void;
  onBack?: (() => void) | undefined;
  onNext: () => void;
}

/**
 * The per-step autosave hook every step uses on Continue: PATCH the step's fields, merge the returned
 * profile into the working copy, then advance. On failure it surfaces the error and does NOT advance.
 */
export function useStepSave(step: number) {
  const patchStep = usePatchStep();
  const save = (
    fields: Record<string, unknown>,
    working: WizardForm,
    onChange: (n: WizardForm) => void,
    advance: () => void,
  ): void => {
    patchStep.mutate(
      { step, body: fields },
      {
        onSuccess: (p) => {
          onChange({ ...working, ...(p as WizardForm) });
          advance();
        },
      },
    );
  };
  return { save, saving: patchStep.isPending, error: patchStep.error?.message ?? null };
}

export { useGoLive };
