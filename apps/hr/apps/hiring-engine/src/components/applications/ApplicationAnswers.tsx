/**
 * The candidate's answers to the role's application questions — snapshotted at apply time with the
 * exact question text they saw — plus any cover note. Renders nothing when the application has neither.
 * Shared by the CandidateModal and the ApplicationCard's "View full profile" panel.
 */
import type { Application } from '@artpark/shared-types';

export function ApplicationAnswers({
  application,
  className = '',
}: {
  application: Pick<Application, 'customAnswers' | 'whyMessage'>;
  className?: string;
}) {
  const answers = application.customAnswers ?? [];
  if (answers.length === 0 && !application.whyMessage) return null;
  const items = [
    ...answers.map((a) => ({
      key: a.questionId,
      label: a.label,
      text: Array.isArray(a.answer) ? a.answer.join(', ') : a.answer,
    })),
    ...(application.whyMessage
      ? [{ key: 'why', label: 'Why this role', text: application.whyMessage }]
      : []),
  ];
  return (
    <div className={className} data-testid="application-answers">
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--text-muted)' }}
      >
        APPLICATION ANSWERS
      </div>
      <dl className="space-y-3">
        {items.map((it) => (
          <div key={it.key}>
            <dt className="text-[12.5px] font-semibold" style={{ color: 'var(--text)' }}>
              {it.label}
            </dt>
            <dd
              className="text-[13px] leading-[1.6] whitespace-pre-line mt-0.5"
              style={{ color: 'var(--text-muted)' }}
            >
              {it.text}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
