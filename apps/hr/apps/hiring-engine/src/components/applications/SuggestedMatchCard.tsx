/**
 * SuggestedMatchCard (2.C.2b) — one row in the RoleDetail "Suggested matches" tab: a pool candidate
 * scoring ≥70 who has NOT applied. Styled identically to ApplicationCard (candidate on the left, FIT
 * panel on the right) but with no application status/decision — these haven't applied. Renders the
 * stored `fit` breakdown verbatim (invariant #3). Clicking opens the read-only candidate view.
 */
import type { SuggestedMatch } from '@artpark/shared-types';
import { Badge, I_MapPin } from '../../ui/index.js';
import { dimensionLabel, dimensionColor, dimensionTick, scoreColor } from '../../ui/fit.js';

interface SuggestedMatchCardProps {
  match: SuggestedMatch;
  onOpen: (match: SuggestedMatch) => void;
}

export function SuggestedMatchCard({ match, onOpen }: SuggestedMatchCardProps) {
  const { candidate, fit } = match;
  const name = candidate?.name ?? 'Candidate';
  const initials = candidate?.initials ?? name.slice(0, 2).toUpperCase();
  const topDimensions = fit.breakdown.slice(0, 4);
  // Honesty: the Matched chip is COMPLETE-only (a provisional score isn't final). Blocker flags show
  // their reason so a demoted "Strong fit, but…" candidate is never a mystery.
  const isComplete = match.scoringStatus !== 'provisional';
  const blockers = (match.flags ?? []).filter((f) => f.tier === 'blocker');

  return (
    <div
      onClick={() => onOpen(match)}
      className="bg-white border rounded-xl p-5 hover:shadow-sm cursor-pointer transition"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_220px] gap-4 sm:gap-6">
        {/* ── candidate ── */}
        <div className="flex items-start gap-4">
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center text-white font-semibold text-[13.5px] shrink-0"
            style={{ background: 'var(--art-blue)' }}
          >
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
              <div className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
                {name}
              </div>
              {isComplete && fit.matched && <Badge tone="green">Matched</Badge>}
              {!isComplete && <Badge tone="slate">Scoring…</Badge>}
              <Badge tone="purple">Not yet applied</Badge>
              {blockers.length > 0 && <Badge tone="red">Flag</Badge>}
            </div>
            {blockers.length > 0 && (
              <div className="text-[11.5px] mb-1" style={{ color: 'var(--tone-red-fg, #d23b40)' }}>
                {blockers[0]!.title}: {blockers[0]!.detail}
              </div>
            )}
            {candidate?.tagline && (
              <div className="text-[12.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
                {candidate.tagline}
              </div>
            )}
            <div
              className="flex items-center gap-3 text-[12px] flex-wrap"
              style={{ color: 'var(--text-soft)' }}
            >
              {candidate?.location && (
                <span>
                  <I_MapPin size={11} className="inline -mt-0.5" /> {candidate.location}
                </span>
              )}
              {candidate?.experience && (
                <>
                  <span>·</span>
                  <span>{candidate.experience}</span>
                </>
              )}
              {candidate?.notice && (
                <>
                  <span>·</span>
                  <span>Notice: {candidate.notice}</span>
                </>
              )}
            </div>
            {candidate?.skills && candidate.skills.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {candidate.skills.slice(0, 5).map((s) => (
                  <span
                    key={s}
                    className="px-1.5 py-0.5 rounded text-[10.5px]"
                    style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── FIT panel ── */}
        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <div
              className="text-[10.5px] font-semibold tracking-[0.14em]"
              style={{ color: 'var(--text-soft)' }}
            >
              WHY THEY FIT
            </div>
            <div
              className="font-display text-[20px] leading-none"
              style={{ color: scoreColor(fit.score) }}
            >
              {fit.score}
              <span className="text-[12px] opacity-60">/100</span>
            </div>
          </div>
          <div className="match-bar mb-3">
            <div
              style={{
                width: `${fit.score}%`,
                background: fit.score >= 80 ? 'var(--art-green)' : 'var(--art-blue)',
              }}
            />
          </div>
          <div className="space-y-1">
            {topDimensions.map((b) => (
              <div key={b.dimension} className="flex items-center gap-2 text-[11px]">
                <span style={{ color: dimensionColor(b.earned, b.max) }}>
                  {dimensionTick(b.earned, b.max)}
                </span>
                <span style={{ color: 'var(--text-muted)' }} className="flex-1 truncate">
                  {dimensionLabel(b.dimension)}
                </span>
                <span className="font-semibold" style={{ color: dimensionColor(b.earned, b.max) }}>
                  {b.earned}/{b.max}
                </span>
              </div>
            ))}
            {fit.breakdown.length > 4 && (
              <div className="text-[10.5px] mt-1" style={{ color: 'var(--text-soft)' }}>
                + {fit.breakdown.length - 4} more dimensions — click for full breakdown
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
