/**
 * SignalsPanel (A4) — the HR "Signals" panel in the CandidateModal. Evidence-backed OBSERVATIONS
 * about a candidate that are DELIBERATELY NOT part of the FIT score and are visually DISTINCT from the
 * scoring bars (a violet, insight-styled card, not a score bar). Every signal cites its evidence and
 * is phrased as "worth exploring"; HR can DISMISS any signal (client-side only — never persisted, never
 * affecting the score). A "paste LinkedIn content" box runs the same analysis on HR-supplied text on
 * demand (we never scrape LinkedIn). The panel renders EXACTLY what the API returns (invariant #3).
 */
import { useMemo, useState } from 'react';
import type { CandidateSignal, CandidateSignals } from '@artpark/shared-types';
import { useCandidateSignals, useAnalyzeLinkedin } from '../../hooks/useApplications.js';
import { I_Sparkles, I_Linkedin, I_TrendUp, I_Eye, I_X, I_Users } from '../../ui/index.js';

/** kind → display label + icon + short blurb. */
const KIND_META: Record<
  CandidateSignal['kind'],
  { label: string; icon: JSX.Element; blurb: string }
> = {
  ownership: {
    label: 'Ownership & initiative',
    icon: <I_TrendUp size={13} />,
    blurb: 'Founding / launching / owning things end to end.',
  },
  tenure: {
    label: 'Tenure pattern',
    icon: <I_Users size={13} />,
    blurb: 'Moves and tenure — neutral, worth understanding.',
  },
  coachability: {
    label: 'Coachability',
    icon: <I_Eye size={13} />,
    blurb: 'Learning orientation, response to feedback.',
  },
  domain: {
    label: 'Domain & trajectory',
    icon: <I_Sparkles size={13} />,
    blurb: 'Industry switches and progression.',
  },
};
const KIND_ORDER: CandidateSignal['kind'][] = ['ownership', 'coachability', 'tenure', 'domain'];

export function SignalsPanel({ candidateId }: { candidateId: string }): JSX.Element {
  const autoQ = useCandidateSignals(candidateId);
  const analyze = useAnalyzeLinkedin();
  const [linkedinText, setLinkedinText] = useState('');
  const [linkedinResult, setLinkedinResult] = useState<CandidateSignals | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [showPaste, setShowPaste] = useState(false);

  // The active signal set: the on-demand LinkedIn analysis (if run) supersedes the auto-loaded set.
  const active = linkedinResult ?? autoQ.data;
  const signals = active?.signals ?? [];

  // Stable per-signal key (index + kind + evidence prefix) for the client-only dismiss set.
  const keyed = useMemo(
    () => signals.map((s, i) => ({ signal: s, key: `${i}:${s.kind}:${s.evidence.slice(0, 24)}` })),
    [signals],
  );
  const visible = keyed.filter(({ key }) => !dismissed.has(key));
  const grouped = useMemo(() => {
    const byKind = new Map<CandidateSignal['kind'], { signal: CandidateSignal; key: string }[]>();
    for (const item of visible) {
      const arr = byKind.get(item.signal.kind) ?? [];
      arr.push(item);
      byKind.set(item.signal.kind, arr);
    }
    return byKind;
  }, [visible]);

  const runLinkedin = () => {
    if (!linkedinText.trim()) return;
    analyze.mutate(
      { candidateId, linkedinText: linkedinText.trim() },
      { onSuccess: (r) => setLinkedinResult(r) },
    );
  };

  return (
    <div
      className="rounded-xl p-5 mt-6"
      style={{
        background: 'var(--tone-purple-bg, #f1efff)',
        border: '1px solid var(--tone-purple-border, #d6cfff)',
      }}
      data-testid="signals-panel"
    >
      <div className="flex items-center justify-between gap-3 mb-1">
        <div
          className="text-[11px] font-bold tracking-[0.16em] flex items-center gap-1.5"
          style={{ color: 'var(--violet, #6B5CFF)' }}
        >
          <I_Sparkles size={13} /> SIGNALS — WORTH EXPLORING IN INTERVIEW
        </div>
      </div>
      <p className="text-[11.5px] mb-4 leading-[1.5]" style={{ color: 'var(--text-muted)' }}>
        Evidence-backed observations to explore — <strong>not part of the FIT score</strong> and
        never a reason to reject. Each cites its source; dismiss any that aren’t useful.
      </p>

      {autoQ.isLoading && !linkedinResult ? (
        <div className="text-[12.5px]" style={{ color: 'var(--text-soft)' }}>
          Reading the profile for signals…
        </div>
      ) : visible.length === 0 ? (
        <div
          className="text-[12.5px] rounded-lg px-4 py-3"
          style={{ background: 'var(--bg-soft)', color: 'var(--text-muted)' }}
        >
          {active?.source === 'unavailable'
            ? 'Signal analysis is unavailable right now — no observations to show.'
            : 'No standout signals surfaced from the available evidence. That’s not a negative — there was simply nothing notable to flag.'}
        </div>
      ) : (
        <div className="space-y-4">
          {KIND_ORDER.filter((k) => grouped.has(k)).map((kind) => {
            const meta = KIND_META[kind];
            return (
              <div key={kind}>
                <div
                  className="text-[11.5px] font-semibold flex items-center gap-1.5 mb-2"
                  style={{ color: 'var(--violet, #6B5CFF)' }}
                >
                  {meta.icon} {meta.label}
                </div>
                <div className="space-y-2">
                  {grouped.get(kind)!.map(({ signal, key }) => (
                    <SignalRow
                      key={key}
                      signal={signal}
                      onDismiss={() => setDismissed((prev) => new Set(prev).add(key))}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {linkedinResult && (
        <div className="text-[11px] mt-3" style={{ color: 'var(--text-soft)' }}>
          Showing signals from HR-supplied LinkedIn content.
        </div>
      )}

      {/* Paste-LinkedIn box — analyse HR-copied content on demand (never scraped). */}
      <div
        className="mt-4 pt-4 border-t"
        style={{ borderColor: 'var(--tone-purple-border, #d6cfff)' }}
      >
        {!showPaste ? (
          <button
            type="button"
            onClick={() => setShowPaste(true)}
            className="text-[12px] font-semibold flex items-center gap-1.5"
            style={{ color: 'var(--violet, #6B5CFF)' }}
          >
            <I_Linkedin size={13} /> Paste LinkedIn content to analyse
          </button>
        ) : (
          <div>
            <label
              htmlFor="signals-linkedin"
              className="text-[12px] font-semibold flex items-center gap-1.5 mb-1.5"
              style={{ color: 'var(--text)' }}
            >
              <I_Linkedin size={13} /> Paste LinkedIn content (About, posts, or comments)
            </label>
            <p className="text-[11px] mb-2" style={{ color: 'var(--text-soft)' }}>
              We never fetch LinkedIn. Paste text you’ve copied; it’s analysed as HR-supplied
              content.
            </p>
            <textarea
              id="signals-linkedin"
              rows={4}
              value={linkedinText}
              onChange={(e) => setLinkedinText(e.target.value)}
              placeholder="Paste the candidate's LinkedIn About section, a post, or comments…"
              className="w-full px-3 py-2 text-[12.5px] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <div className="flex items-center gap-2 mt-2">
              <button
                type="button"
                onClick={runLinkedin}
                disabled={analyze.isPending || !linkedinText.trim()}
                className="btn btn-violet btn-sm"
              >
                {analyze.isPending ? 'Analysing…' : 'Analyse content'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPaste(false);
                  setLinkedinText('');
                  setLinkedinResult(null);
                }}
                className="btn btn-ghost btn-sm"
              >
                Cancel
              </button>
            </div>
            {analyze.isError && (
              <div className="text-[11.5px] mt-2" style={{ color: 'var(--tone-red-text)' }}>
                Couldn’t analyse that content — please try again.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SignalRow({
  signal,
  onDismiss,
}: {
  signal: CandidateSignal;
  onDismiss: () => void;
}): JSX.Element {
  return (
    <div
      className="bg-white rounded-lg p-3 flex items-start justify-between gap-3"
      style={{ border: '1px solid var(--border)' }}
    >
      <div className="flex-1">
        <div className="text-[12.5px] leading-[1.5]" style={{ color: 'var(--text)' }}>
          {signal.observation}
        </div>
        <div
          className="text-[11px] mt-1.5 flex items-start gap-1.5"
          style={{ color: 'var(--text-soft)' }}
        >
          <span className="font-semibold shrink-0" style={{ color: 'var(--text-muted)' }}>
            {signal.sourceLabel}:
          </span>
          <span className="italic">“{signal.evidence}”</span>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss this signal"
        className="shrink-0 rounded p-1 hover:bg-black/5"
        style={{ color: 'var(--text-soft)' }}
      >
        <I_X size={13} />
      </button>
    </div>
  );
}
