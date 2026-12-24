/**
 * QuestionsEditor — the hiring team's "Application questions" for a role: questions every candidate
 * answers when they click Apply on the careers page. Each question is descriptive (short answer /
 * paragraph) or an options question (yes/no, pick one, pick any), and required by default — a
 * required question blocks the application until answered (enforced server-side too).
 *
 * The drafts map 1:1 onto the contract's CustomQuestionInput; the server assigns ids to new questions
 * and preserves existing ids, so edits keep the link to answers already given.
 */
import type {
  CustomQuestion,
  CustomQuestionInput,
  CustomQuestionType,
} from '@artpark/shared-types';
import { I_Plus, I_Trash } from '../../ui/index.js';

/** A question being edited. `key` is a stable local React key; `id` is the server id (once saved). */
export interface QuestionDraft {
  key: string;
  id?: string;
  label: string;
  type: CustomQuestionType;
  required: boolean;
  options: string[];
}

/** Contract limits (CustomQuestionInput): 15 questions, 10 options, 300/150 chars. */
export const MAX_QUESTIONS = 15;
const MAX_OPTIONS = 10;

export const QUESTION_TYPE_OPTIONS: readonly (readonly [CustomQuestionType, string])[] = [
  ['long_text', 'Descriptive — paragraph answer'],
  ['short_text', 'Descriptive — short answer'],
  ['single_choice', 'Options — pick one'],
  ['multi_select', 'Options — pick any'],
  ['yes_no', 'Yes / No'],
];

const isChoice = (t: CustomQuestionType) => t === 'single_choice' || t === 'multi_select';

let seq = 0;
const newKey = () => `q-${Date.now().toString(36)}-${++seq}`;

export function newQuestionDraft(): QuestionDraft {
  return { key: newKey(), label: '', type: 'long_text', required: true, options: [] };
}

export function questionsToDrafts(questions: CustomQuestion[] | undefined): QuestionDraft[] {
  return (questions ?? []).map((q) => ({
    key: newKey(),
    id: q.id,
    label: q.label,
    type: q.type,
    required: q.required,
    options: q.options ?? [],
  }));
}

export function draftsToQuestions(drafts: QuestionDraft[]): CustomQuestionInput[] {
  return drafts.map((d) => ({
    ...(d.id ? { id: d.id } : {}),
    label: d.label.trim(),
    type: d.type,
    required: d.required,
    ...(isChoice(d.type)
      ? { options: d.options.map((o) => o.trim()).filter((o) => o.length > 0) }
      : {}),
  }));
}

/** The first problem with the questions, as a user-facing sentence (null = valid). */
export function validateQuestions(drafts: QuestionDraft[]): string | null {
  for (const [i, d] of drafts.entries()) {
    const n = i + 1;
    if (!d.label.trim()) return `Question ${n} needs the question text.`;
    if (isChoice(d.type) && d.options.filter((o) => o.trim()).length < 2) {
      return `Question ${n} needs at least two options.`;
    }
  }
  return null;
}

export function QuestionsEditor({
  drafts,
  onChange,
  error,
}: {
  drafts: QuestionDraft[];
  onChange: (next: QuestionDraft[]) => void;
  error?: string | undefined;
}) {
  const update = (key: string, patch: Partial<QuestionDraft>) =>
    onChange(drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const remove = (key: string) => onChange(drafts.filter((d) => d.key !== key));
  const move = (index: number, delta: -1 | 1) => {
    const j = index + delta;
    if (j < 0 || j >= drafts.length) return;
    const next = [...drafts];
    [next[index], next[j]] = [next[j]!, next[index]!];
    onChange(next);
  };

  const inputCls =
    'w-full px-3 py-2 text-[14px] border rounded-md focus:outline-none focus:border-gray-400 bg-white';
  const borderStyle = { borderColor: 'var(--border)' } as const;

  return (
    <div id="f-questions" tabIndex={-1} className="space-y-4 outline-none">
      {drafts.length === 0 && (
        <p className="text-[12.5px]" style={{ color: 'var(--text-soft)' }}>
          No questions yet. Candidates apply with their profile alone.
        </p>
      )}

      {drafts.map((d, i) => (
        <div
          key={d.key}
          className="border rounded-lg p-4"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
          data-testid="question-draft"
        >
          <div className="flex items-center justify-between mb-2">
            <span
              className="text-[11px] font-bold tracking-[0.14em]"
              style={{ color: 'var(--text-muted)' }}
            >
              QUESTION {i + 1}
            </span>
            <span className="flex items-center gap-1">
              <button
                type="button"
                className="px-2 py-1 text-[12px] hover:bg-white rounded"
                style={{ color: 'var(--text-soft)' }}
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={`Move question ${i + 1} up`}
              >
                ↑
              </button>
              <button
                type="button"
                className="px-2 py-1 text-[12px] hover:bg-white rounded"
                style={{ color: 'var(--text-soft)' }}
                onClick={() => move(i, 1)}
                disabled={i === drafts.length - 1}
                aria-label={`Move question ${i + 1} down`}
              >
                ↓
              </button>
              <button
                type="button"
                className="p-2 hover:bg-white rounded"
                style={{ color: 'var(--text-soft)' }}
                onClick={() => remove(d.key)}
                aria-label={`Remove question ${i + 1}`}
                title="Remove question"
              >
                <I_Trash size={13} />
              </button>
            </span>
          </div>

          <input
            value={d.label}
            maxLength={300}
            onChange={(e) => update(d.key, { label: e.target.value })}
            placeholder="e.g. Why do you want to work on robotics at ARTPARK?"
            aria-label={`Question ${i + 1} text`}
            className={inputCls}
            style={borderStyle}
          />

          <div className="flex flex-wrap items-center gap-4 mt-3">
            <select
              value={d.type}
              onChange={(e) => {
                const type = e.target.value as CustomQuestionType;
                // Moving to an options type starts with two blank options to fill in.
                const options = isChoice(type) && d.options.length === 0 ? ['', ''] : d.options;
                update(d.key, { type, options });
              }}
              aria-label={`Question ${i + 1} answer type`}
              className="px-3 py-2 text-[13px] border rounded-md bg-white"
              style={borderStyle}
            >
              {QUESTION_TYPE_OPTIONS.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <label
              className="flex items-center gap-2 text-[13px] cursor-pointer"
              style={{ color: 'var(--text)' }}
            >
              <input
                type="checkbox"
                checked={d.required}
                onChange={(e) => update(d.key, { required: e.target.checked })}
              />
              Must answer to apply
            </label>
          </div>

          {isChoice(d.type) && (
            <div className="mt-3 space-y-2">
              {d.options.map((o, oi) => (
                <div key={oi} className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 border shrink-0"
                    style={{
                      borderColor: 'var(--border-strong)',
                      borderRadius: d.type === 'single_choice' ? 999 : 2,
                    }}
                  />
                  <input
                    value={o}
                    maxLength={150}
                    onChange={(e) =>
                      update(d.key, {
                        options: d.options.map((x, xi) => (xi === oi ? e.target.value : x)),
                      })
                    }
                    placeholder={`Option ${oi + 1}`}
                    aria-label={`Question ${i + 1} option ${oi + 1}`}
                    className={inputCls}
                    style={borderStyle}
                  />
                  <button
                    type="button"
                    className="p-2 hover:bg-white rounded"
                    style={{ color: 'var(--text-soft)' }}
                    onClick={() =>
                      update(d.key, { options: d.options.filter((_, xi) => xi !== oi) })
                    }
                    aria-label={`Remove option ${oi + 1} of question ${i + 1}`}
                  >
                    <I_Trash size={12} />
                  </button>
                </div>
              ))}
              {d.options.length < MAX_OPTIONS && (
                <button
                  type="button"
                  className="text-[12.5px] font-semibold flex items-center gap-1.5"
                  style={{ color: 'var(--art-blue)' }}
                  onClick={() => update(d.key, { options: [...d.options, ''] })}
                >
                  <I_Plus size={13} /> Add option
                </button>
              )}
            </div>
          )}
        </div>
      ))}

      {error && (
        <p role="alert" className="text-[12px]" style={{ color: 'var(--tone-red-text, #d23b40)' }}>
          {error}
        </p>
      )}

      {drafts.length < MAX_QUESTIONS && (
        <button
          type="button"
          onClick={() => onChange([...drafts, newQuestionDraft()])}
          className="text-[12.5px] font-semibold flex items-center gap-1.5"
          style={{ color: 'var(--art-blue)' }}
        >
          <I_Plus size={14} /> Add a question
        </button>
      )}
    </div>
  );
}
