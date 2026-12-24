/**
 * ProfileApply (2.B.4) — "Apply with your profile" for a signed-in candidate with a LIVE profile. One
 * click → POST /applications → the server snapshots the profile + computes a REAL FIT breakdown. The
 * confirmation shows the genuine score (not a placeholder) and a link to MyApplications. On a 409
 * (already applied) it surfaces that clearly rather than as a hard error.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { I_ArrowR, I_Check } from './icons';
import { useCreateApplication } from '../lib/applicationQueries';
import { ApplicationQuestionsDialog } from './ApplicationQuestionsDialog';
import type { Application, CustomQuestion } from '@artpark/shared-types';

export function ProfileApply({
  roleId,
  roleTitle,
  questions = [],
}: {
  roleId: string;
  roleTitle: string;
  /** The role's application questions — when present, Apply opens them before submitting. */
  questions?: CustomQuestion[];
}): JSX.Element {
  const navigate = useNavigate();
  const createApplication = useCreateApplication();
  const [applied, setApplied] = useState<Application | null>(null);
  const [asking, setAsking] = useState(false);

  if (applied) {
    return (
      <div data-testid="apply-confirmed">
        <div
          className="w-11 h-11 rounded-full mb-4 flex items-center justify-center"
          style={{ background: 'rgba(47,111,98,0.12)', color: 'var(--art-green)' }}
        >
          <I_Check size={20} stroke={3} />
        </div>
        <h3 className="font-display text-[20px] mb-2" style={{ color: 'var(--art-black)' }}>
          Application submitted.
        </h3>
        <p className="text-[13px] leading-[1.6] mb-4" style={{ color: 'var(--text-muted)' }}>
          You&apos;ve applied to <strong style={{ color: 'var(--text)' }}>{roleTitle}</strong> with
          your full profile.
        </p>
        {/* FIT score intentionally NOT shown to the candidate (internal HR/TIR signal). */}
        <button onClick={() => navigate('/applications')} className="btn btn-primary w-full">
          View my applications <I_ArrowR size={15} />
        </button>
      </div>
    );
  }

  const alreadyApplied = createApplication.error?.message?.toLowerCase().includes('already');
  const hasQuestions = questions.length > 0;
  const onApplied = (a: Application) => {
    setAsking(false);
    setApplied(a);
  };

  return (
    <div>
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
        style={{ color: 'var(--art-blue)' }}
      >
        APPLY WITH YOUR PROFILE
      </div>
      <p className="text-[12px] mb-4 leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
        {hasQuestions
          ? `We'll attach your full profile. The hiring team also asks ${questions.length === 1 ? '1 question' : `${questions.length} questions`} before you submit.`
          : "One click — we'll attach your full profile and share it with the hiring team."}
      </p>

      {createApplication.isError && !asking && (
        <div
          className="mb-3 px-3 py-2.5 text-[12.5px] rounded-md"
          role="alert"
          style={{
            background: alreadyApplied ? 'var(--tone-amber-bg)' : 'var(--tone-red-bg, #fff0f0)',
            border: `1px solid ${alreadyApplied ? 'var(--tone-amber-border)' : 'var(--tone-red-border, #f8c2c4)'}`,
            color: alreadyApplied ? 'var(--tone-amber-text)' : 'var(--tone-red-text, #d23b40)',
          }}
        >
          {alreadyApplied
            ? "You've already applied to this role."
            : createApplication.error.message}
        </div>
      )}

      <button
        type="button"
        disabled={createApplication.isPending}
        onClick={() => {
          if (hasQuestions) {
            createApplication.reset();
            setAsking(true);
          } else {
            createApplication.mutate({ roleId }, { onSuccess: onApplied });
          }
        }}
        className="btn btn-primary w-full"
      >
        {createApplication.isPending ? 'Applying…' : 'Apply with your profile'}{' '}
        <I_ArrowR size={15} />
      </button>
      {alreadyApplied && (
        <button
          type="button"
          onClick={() => navigate('/applications')}
          className="btn btn-ghost w-full mt-2"
        >
          View my applications
        </button>
      )}

      {asking && (
        <ApplicationQuestionsDialog
          roleTitle={roleTitle}
          questions={questions}
          pending={createApplication.isPending}
          error={createApplication.isError ? createApplication.error.message : null}
          onCancel={() => setAsking(false)}
          onSubmit={(customAnswers) =>
            createApplication.mutate(
              { roleId, customAnswers },
              {
                onSuccess: onApplied,
                // "Already applied" belongs on the card (with its "View my applications" link).
                onError: (e) => {
                  if (e.message.toLowerCase().includes('already')) setAsking(false);
                },
              },
            )
          }
        />
      )}
    </div>
  );
}
