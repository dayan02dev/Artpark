/**
 * ApplicationQuestionsDialog — the role's application questions, asked when the candidate clicks
 * "Apply with your profile" on a role that has them. Required questions ("must answer") block Submit
 * until answered; the server re-checks (422 REQUIRED_ANSWER_MISSING / INVALID_ANSWER) and its message
 * shows here. Answers go out as the contract's CustomAnswerInput[] (string, or string[] for pick-any).
 */
import { useEffect, useRef, useState } from 'react';
import type { CustomAnswerInput, CustomQuestion } from '@artpark/shared-types';
import { I_ArrowR } from './icons';

type Answers = Record<string, string | string[]>;

function isBlank(v: string | string[] | undefined): boolean {
  if (Array.isArray(v)) return v.length === 0;
  return !v || !v.trim();
}

/** The required questions still unanswered (drives the inline errors + the Submit guard). */
export function missingRequired(questions: CustomQuestion[], answers: Answers): CustomQuestion[] {
  return questions.filter((q) => q.required && isBlank(answers[q.id]));
}

export function toAnswerInputs(questions: CustomQuestion[], answers: Answers): CustomAnswerInput[] {
  return questions
    .filter((q) => !isBlank(answers[q.id]))
    .map((q) => {
      const v = answers[q.id]!;
      return { questionId: q.id, answer: Array.isArray(v) ? v : v.trim() };
    });
}

export function ApplicationQuestionsDialog({
  roleTitle,
  questions,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  roleTitle: string;
  questions: CustomQuestion[];
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (answers: CustomAnswerInput[]) => void;
}): JSX.Element {
  const [answers, setAnswers] = useState<Answers>({});
  const [triedSubmit, setTriedSubmit] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const missing = missingRequired(questions, answers);
  const missingIds = new Set(missing.map((q) => q.id));

  // Escape closes (unless submitting); read through a ref so the mount-only effect sees fresh props.
  const cancelRef = useRef({ onCancel, pending });
  cancelRef.current = { onCancel, pending };

  // On open: focus the first answer field, lock page scroll, listen for Escape.
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('input, textarea')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cancelRef.current.pending) cancelRef.current.onCancel();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const set = (id: string, v: string | string[]) => setAnswers((a) => ({ ...a, [id]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTriedSubmit(true);
    if (missing.length > 0) {
      dialogRef.current
        ?.querySelector<HTMLElement>(`[data-question="${missing[0]!.id}"]`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    onSubmit(toAnswerInputs(questions, answers));
  };

  const inputCls =
    'w-full px-3 py-2.5 text-[14px] border rounded-md focus:outline-none focus:border-gray-400 bg-white';
  const borderStyle = { borderColor: 'var(--border-strong)' } as const;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(36,36,36,0.45)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !pending) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="aq-title"
        className="bg-white w-full max-w-[620px] rounded-xl flex flex-col overflow-hidden"
        style={{ boxShadow: '0 20px 60px rgba(36,36,36,0.15)', maxHeight: 'calc(100dvh - 2rem)' }}
      >
        <form onSubmit={submit} noValidate className="flex flex-col min-h-0 flex-1">
          <div className="p-6 border-b shrink-0" style={{ borderColor: 'var(--border)' }}>
            <div
              className="text-[11px] font-bold tracking-[0.2em] mb-1.5"
              style={{ color: 'var(--art-blue)' }}
            >
              A FEW QUESTIONS FROM THE HIRING TEAM
            </div>
            <h2
              id="aq-title"
              className="font-display text-[20px] leading-tight"
              style={{ color: 'var(--art-black)' }}
            >
              {roleTitle}
            </h2>
            <p className="text-[12.5px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
              Your profile is attached automatically. Questions marked{' '}
              <span style={{ color: 'var(--art-coral)' }}>*</span> must be answered to apply.
            </p>
          </div>

          <div
            data-testid="questions-scroll"
            className="p-6 space-y-6 overflow-y-auto overscroll-contain min-h-0 flex-1"
          >
            {questions.map((q, i) => {
              const fieldId = `aq-${q.id}`;
              const invalid = triedSubmit && missingIds.has(q.id);
              const value = answers[q.id];
              const text = typeof value === 'string' ? value : '';
              return (
                <fieldset key={q.id} data-question={q.id} aria-invalid={invalid || undefined}>
                  <legend
                    className="text-[13.5px] font-semibold mb-2 leading-[1.45]"
                    style={{ color: 'var(--text)' }}
                  >
                    {i + 1}. {q.label}
                    {q.required ? (
                      <span style={{ color: 'var(--art-coral)' }}> *</span>
                    ) : (
                      <span
                        className="font-normal text-[12px]"
                        style={{ color: 'var(--text-soft)' }}
                      >
                        {' '}
                        (optional)
                      </span>
                    )}
                  </legend>

                  {q.type === 'short_text' && (
                    <input
                      id={fieldId}
                      aria-label={q.label}
                      value={text}
                      onChange={(e) => set(q.id, e.target.value)}
                      className={inputCls}
                      style={borderStyle}
                    />
                  )}
                  {q.type === 'long_text' && (
                    <textarea
                      id={fieldId}
                      aria-label={q.label}
                      rows={5}
                      value={text}
                      onChange={(e) => set(q.id, e.target.value)}
                      className={inputCls}
                      style={borderStyle}
                    />
                  )}
                  {(q.type === 'yes_no' || q.type === 'single_choice') && (
                    <div className="space-y-2">
                      {(q.type === 'yes_no' ? ['Yes', 'No'] : (q.options ?? [])).map((opt) => (
                        <label
                          key={opt}
                          className="flex items-center gap-2.5 text-[13.5px] cursor-pointer"
                          style={{ color: 'var(--text)' }}
                        >
                          <input
                            type="radio"
                            name={fieldId}
                            value={opt}
                            checked={value === opt}
                            onChange={() => set(q.id, opt)}
                          />
                          {opt}
                        </label>
                      ))}
                    </div>
                  )}
                  {q.type === 'multi_select' && (
                    <div className="space-y-2">
                      {(q.options ?? []).map((opt) => {
                        const picked = Array.isArray(value) ? value : [];
                        return (
                          <label
                            key={opt}
                            className="flex items-center gap-2.5 text-[13.5px] cursor-pointer"
                            style={{ color: 'var(--text)' }}
                          >
                            <input
                              type="checkbox"
                              checked={picked.includes(opt)}
                              onChange={(e) =>
                                set(
                                  q.id,
                                  e.target.checked
                                    ? [...picked, opt]
                                    : picked.filter((p) => p !== opt),
                                )
                              }
                            />
                            {opt}
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {invalid && (
                    <p
                      role="alert"
                      className="text-[12px] mt-1.5"
                      style={{ color: 'var(--tone-red-text, #d23b40)' }}
                    >
                      Please answer this question to apply.
                    </p>
                  )}
                </fieldset>
              );
            })}

            {error && (
              <div
                role="alert"
                className="px-3 py-2.5 text-[12.5px] rounded-md"
                style={{
                  background: 'var(--tone-red-bg, #fff0f0)',
                  border: '1px solid var(--tone-red-border, #f8c2c4)',
                  color: 'var(--tone-red-text, #d23b40)',
                }}
              >
                {error}
              </div>
            )}
          </div>

          <div
            className="p-6 pt-4 border-t flex items-center justify-end gap-2 shrink-0"
            style={{ borderColor: 'var(--border)' }}
          >
            <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={pending}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Submitting…' : 'Submit application'} <I_ArrowR size={15} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
