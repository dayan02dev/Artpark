/**
 * FlagsPanel (TASK 4) — HR-facing CONTEXT flags in the CandidateModal. Rendered near the AI summary,
 * VISUALLY SEPARATE from the scoring bars, colour-coded by tier (blocker=red, caution=amber,
 * context=blue). Each flag shows its one-line reason + the evidence it cites. HR can DISMISS a flag
 * (client-side only — never persisted, never affecting the score). Flags NEVER change the FIT score;
 * this panel is metadata for the interview conversation. Renders EXACTLY what the API returns.
 *
 * The deterministic flags ride on `application.flags`. The one AI flag (résumé contradicts claims) is
 * fetched lazily via `useResumeCheck` and merged in when present.
 */
import { useMemo, useState } from 'react';
import type { CandidateFlag } from '@artpark/shared-types';
import { useResumeCheck } from '../../hooks/useApplications.js';
import { I_Bell, I_FileText, I_X } from '../../ui/index.js';

/** tier → chip styling (uses the ARTPARK OS tone system) + icon + label. */
const TIER_META: Record<
  CandidateFlag['tier'],
  { label: string; bg: string; border: string; fg: string; icon: JSX.Element }
> = {
  blocker: {
    label: 'BLOCKER',
    bg: 'var(--tone-red-bg, #fff0f0)',
    border: 'var(--tone-red-border, #f8c2c4)',
    fg: 'var(--tone-red-fg, #d23b40)',
    icon: <I_Bell size={12} />,
  },
  caution: {
    label: 'CAUTION',
    bg: 'var(--tone-amber-bg, #fff8e6)',
    border: 'var(--tone-amber-border, #f6d98a)',
    fg: 'var(--tone-amber-fg, #9a6206)',
    icon: <I_Bell size={12} />,
  },
  context: {
    label: 'CONTEXT',
    bg: 'var(--tone-blue-bg, #efecfb)',
    border: 'var(--tone-blue-border, #cdc4f1)',
    fg: 'var(--tone-blue-fg, #1f0a8a)',
    icon: <I_FileText size={12} />,
  },
};

const TIER_ORDER: CandidateFlag['tier'][] = ['blocker', 'caution', 'context'];

export function FlagsPanel({
  flags,
  candidateId,
}: {
  flags?: CandidateFlag[] | undefined;
  candidateId?: string | null | undefined;
}): JSX.Element | null {
  const resumeCheck = useResumeCheck(candidateId ?? null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // Merge the deterministic flags with the lazily-fetched AI résumé-contradiction flag (if any).
  const all = useMemo<CandidateFlag[]>(() => {
    const det = flags ?? [];
    const ai = resumeCheck.data?.flag ? [resumeCheck.data.flag] : [];
    return [...det, ...ai];
  }, [flags, resumeCheck.data]);

  const visible = all
    .filter((f) => !dismissed.has(f.kind))
    .slice()
    .sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));

  if (visible.length === 0) return null;

  return (
    <div
      className="mb-6 p-4"
      style={{
        background: 'var(--bg-soft, #f6f6f8)',
        border: '1px solid var(--border, #e3e3e8)',
        borderRadius: 2,
      }}
    >
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-3 flex items-center gap-2"
        style={{ color: 'var(--text-muted)' }}
      >
        <I_Bell size={12} aria-hidden="true" />
        FLAGS — CONTEXT FOR INTERVIEW (never part of the score)
      </div>
      <div className="space-y-2">
        {visible.map((f) => {
          const meta = TIER_META[f.tier];
          return (
            <div
              key={f.kind}
              className="flex items-start gap-3 p-2.5"
              style={{ background: meta.bg, border: `1px solid ${meta.border}`, borderRadius: 2 }}
            >
              <span
                className="inline-flex items-center gap-1 text-[9.5px] font-bold tracking-wider px-1.5 py-0.5 shrink-0"
                style={{ color: meta.fg, border: `1px solid ${meta.border}`, borderRadius: 999 }}
              >
                {meta.icon}
                {meta.label}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-semibold" style={{ color: 'var(--text)' }}>
                  {f.title}
                </div>
                <div className="text-[11.5px]" style={{ color: 'var(--text-soft)' }}>
                  {f.detail}
                </div>
                {f.evidence && (
                  <div
                    className="text-[10.5px] mt-1 font-mono"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {f.evidence}
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label={`Dismiss ${f.title}`}
                onClick={() => setDismissed((s) => new Set(s).add(f.kind))}
                className="shrink-0 opacity-60 hover:opacity-100"
                style={{ color: 'var(--text-muted)' }}
              >
                <I_X size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
