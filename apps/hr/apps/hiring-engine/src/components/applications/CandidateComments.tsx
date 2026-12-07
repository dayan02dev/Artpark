/**
 * CandidateComments (contract 1.14.0 → 1.15.0) — the internal staff feedback thread on a candidate,
 * shown in the CandidateModal. INTERNAL only: nothing here is shown to the candidate or emailed.
 *
 * Interview scorecard (1.15.0): once HR SHORTLISTS a candidate, this becomes the interviewer's
 * feedback surface — a text note PLUS an optional 5-parameter 1–5 scorecard (role fit, skills,
 * communication, collaboration, motivation). Before shortlisting the section is LOCKED (a greyed hint,
 * no composer) — interview feedback only makes sense after the shortlist decision. The lock is a UI
 * affordance driven by the application status; the endpoint itself stays candidate-scoped.
 *
 * A posted note renders its author + relative time, its scorecard (when present) as five 1–5 dot rows,
 * and a trash button only when the caller authored it (`canDelete`). v8 brand: 2px radius, ARTBlue.
 */
import { useState } from 'react';
import type { CandidateComment, InterviewRatings } from '@artpark/shared-types';
import { I_Send, I_Trash } from '../../ui/index.js';
import { useCandidateComments, usePostComment, useDeleteComment } from '../../hooks/useComments.js';

/** The five scorecard parameters, in display order, with their labels. */
const RATING_PARAMS: readonly { key: keyof InterviewRatings; label: string }[] = [
  { key: 'roleFit', label: 'Role fit' },
  { key: 'skills', label: 'Skills & expertise' },
  { key: 'communication', label: 'Communication' },
  { key: 'collaboration', label: 'Collaboration' },
  { key: 'motivation', label: 'Motivation' },
];

interface CandidateCommentsProps {
  candidateId: string;
  /**
   * Whether the feedback surface is unlocked — true once the application is shortlisted or hired.
   * When false, the section shows a locked hint instead of the composer (interview feedback only
   * belongs after shortlisting). Undefined (no application in scope) is treated as unlocked so a
   * plain pool note still works.
   */
  unlocked?: boolean;
}

/** Short relative time, e.g. "just now", "3h ago", or a date for anything older than a week. */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function Heading() {
  return (
    <div
      className="text-[11px] font-bold tracking-[0.2em] mb-2"
      style={{ color: 'var(--text-muted)' }}
    >
      NOTES &amp; FEEDBACK
    </div>
  );
}

export function CandidateComments({ candidateId, unlocked = true }: CandidateCommentsProps) {
  const { data: comments, isLoading, isError } = useCandidateComments(candidateId);
  const post = usePostComment(candidateId);
  const remove = useDeleteComment(candidateId);
  const [draft, setDraft] = useState('');
  // Partial scorecard while the interviewer fills it in; a value of 0 means "not yet scored".
  const [scores, setScores] = useState<Record<keyof InterviewRatings, number>>({
    roleFit: 0,
    skills: 0,
    communication: 0,
    collaboration: 0,
    motivation: 0,
  });

  // Locked (not shortlisted): show the heading + a greyed hint, no composer. Prior notes stay hidden
  // too — the whole surface opens together on shortlist.
  if (!unlocked) {
    return (
      <div className="mb-6">
        <Heading />
        <div
          className="rounded-md border p-4 text-center text-[12.5px]"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--bg-soft)',
            color: 'var(--text-soft)',
          }}
        >
          🔒 Available after the candidate is shortlisted. Interview notes &amp; the 1–5 scorecard
          open up once you shortlist them.
        </div>
      </div>
    );
  }

  const trimmed = draft.trim();
  const canPost = trimmed.length > 0 && !post.isPending;
  // A scorecard is only sent if ALL five params are scored; a partial one is ignored (text-only note).
  const scoredValues = RATING_PARAMS.map((p) => scores[p.key]);
  const ratingsComplete = scoredValues.every((v) => v >= 1);

  const submit = () => {
    if (!canPost) return;
    const ratings = ratingsComplete ? (scores as InterviewRatings) : undefined;
    post.mutate(
      { body: trimmed, ...(ratings ? { ratings } : {}) },
      {
        onSuccess: () => {
          setDraft('');
          setScores({
            roleFit: 0,
            skills: 0,
            communication: 0,
            collaboration: 0,
            motivation: 0,
          });
        },
      },
    );
  };

  return (
    <div className="mb-6">
      <Heading />

      {/* composer */}
      <div className="flex flex-col gap-3 mb-4">
        {/* interview scorecard — optional; complete all five to attach it */}
        <div
          className="rounded-md border p-3"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
        >
          <div
            className="text-[10.5px] font-bold tracking-[0.14em] mb-2"
            style={{ color: 'var(--text-soft)' }}
          >
            INTERVIEW SCORECARD (1–5, OPTIONAL)
          </div>
          <div className="space-y-1.5">
            {RATING_PARAMS.map((p) => (
              <RatingRow
                key={p.key}
                label={p.label}
                value={scores[p.key]}
                onChange={(v) => setScores((s) => ({ ...s, [p.key]: v }))}
              />
            ))}
          </div>
        </div>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // ⌘/Ctrl+Enter posts (a plain Enter stays a newline, since these are multi-line notes).
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          rows={3}
          maxLength={4000}
          placeholder="Interview notes / feedback about this candidate… (visible to your team only)"
          className="w-full rounded-md border px-3 py-2 text-[13px] resize-y"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--text)' }}
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px]" style={{ color: 'var(--text-soft)' }}>
            Internal only — never shown to the candidate. ⌘/Ctrl+Enter to post.
          </span>
          <button
            type="button"
            onClick={submit}
            disabled={!canPost}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold text-white disabled:opacity-50"
            style={{ background: 'var(--art-blue)' }}
          >
            <I_Send size={13} /> {post.isPending ? 'Posting…' : 'Post feedback'}
          </button>
        </div>
        {post.isError && (
          <div className="text-[12px]" style={{ color: 'var(--art-coral, #FF5A5F)' }}>
            Couldn’t post that — try again.
          </div>
        )}
      </div>

      {/* list */}
      {isLoading ? (
        <div className="text-[12.5px] py-2" style={{ color: 'var(--text-soft)' }}>
          Loading feedback…
        </div>
      ) : isError ? (
        <div className="text-[12.5px] py-2" style={{ color: 'var(--art-coral, #FF5A5F)' }}>
          Couldn’t load feedback.
        </div>
      ) : !comments || comments.length === 0 ? (
        <div
          className="rounded-md border p-4 text-center text-[12.5px]"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--bg-soft)',
            color: 'var(--text-muted)',
          }}
        >
          No feedback yet. Add the first interview note or scorecard for this candidate.
        </div>
      ) : (
        <div className="space-y-4">
          {comments.map((c) => (
            <CommentRow
              key={c.id}
              comment={c}
              onDelete={() => remove.mutate({ commentId: c.id })}
              deleting={remove.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** One editable 1–5 row in the composer scorecard. Clicking a dot sets the score; click it again to clear. */
function RatingRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12px]" style={{ color: 'var(--text)' }}>
        {label}
      </span>
      <div className="flex items-center gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => {
          const on = value >= n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              aria-label={`${label}: ${n}`}
              onClick={() => onChange(value === n ? 0 : n)}
              className="w-6 h-6 rounded-full text-[11px] font-semibold flex items-center justify-center border transition"
              style={{
                borderColor: on ? 'var(--art-blue)' : 'var(--border-strong)',
                background: on ? 'var(--art-blue)' : 'white',
                color: on ? 'white' : 'var(--text-soft)',
              }}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A posted scorecard, read-only: five 1–5 rows with the recorded value highlighted. */
function ScorecardView({ ratings }: { ratings: InterviewRatings }) {
  return (
    <div
      className="mt-2 rounded-md border p-2.5"
      style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
    >
      <div className="space-y-1">
        {RATING_PARAMS.map((p) => {
          const score = ratings[p.key];
          return (
            <div key={p.key} className="flex items-center justify-between gap-3">
              <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                {p.label}
              </span>
              <div className="flex items-center gap-1" aria-label={`${p.label}: ${score} of 5`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <span
                    key={n}
                    className="w-4 h-4 rounded-full text-[9px] font-semibold flex items-center justify-center"
                    style={{
                      background: score >= n ? 'var(--art-blue)' : 'var(--border)',
                      color: score >= n ? 'white' : 'var(--text-soft)',
                    }}
                  >
                    {score === n ? n : ''}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CommentRow({
  comment,
  onDelete,
  deleting,
}: {
  comment: CandidateComment;
  onDelete: () => void;
  deleting: boolean;
}) {
  const initials = comment.authorInitials || comment.authorName.slice(0, 2).toUpperCase();
  return (
    <div className="flex items-start gap-3">
      <div
        className="w-8 h-8 rounded-full flex items-center justify-center text-white font-semibold text-[11px] shrink-0"
        style={{ background: comment.authorColor || 'var(--art-blue)' }}
      >
        {initials}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5">
          <span className="font-semibold text-[12.5px]" style={{ color: 'var(--text)' }}>
            {comment.authorName}
          </span>
          <span className="text-[11px]" style={{ color: 'var(--text-soft)' }}>
            {relativeTime(comment.createdAt)}
          </span>
          {comment.canDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              aria-label="Delete note"
              className="ml-auto p-1 rounded hover:bg-gray-100 disabled:opacity-50"
              style={{ color: 'var(--text-soft)' }}
            >
              <I_Trash size={13} />
            </button>
          )}
        </div>
        <div
          className="text-[13px] whitespace-pre-wrap break-words"
          style={{ color: 'var(--text)' }}
        >
          {comment.body}
        </div>
        {comment.ratings && <ScorecardView ratings={comment.ratings} />}
      </div>
    </div>
  );
}
