/**
 * ApplicationCard — one row in the HR FIT-ranked ApplicationsReceived list.
 *
 * The right side is a 3-action panel (product decision, 2026-08): "View scores", "Review résumé",
 * "View full profile". Each expands INLINE below the card — no modal, no navigation. Scores still
 * render the stored `fit` breakdown VERBATIM (invariant #3): nothing is recomputed here. A quick-apply
 * row (`fit.profileIncomplete`) shows an honest "Profile incomplete" note instead of the scores action.
 */
import { useState } from 'react';
import type { ApplicationWithCandidate } from '@artpark/shared-types';
import {
  Badge,
  StatusBadge,
  I_MapPin,
  I_TrendUp,
  I_FileText,
  I_Eye,
  ProfileDetail,
} from '../../ui/index.js';
import {
  dimensionLabel,
  dimensionColor,
  dimensionTick,
  scoreColor,
  fitScoringState,
  scoringStateCopy,
  visibleDimensions,
  DETERMINISTIC_MAX_V3,
} from '../../ui/fit.js';
import { API_BASE_URL } from '../../lib/apiClient.js';
import { ResumeViewer } from './ResumeViewer.js';
import { ApplicationAnswers } from './ApplicationAnswers.js';

interface ApplicationCardProps {
  application: ApplicationWithCandidate;
  /** Open the full candidate modal (AI summary, flags, breakdown, profile). Fired by clicking the
   *  candidate's name/avatar region — the 3 quick actions on the right are independent of it. */
  onOpen?: (application: ApplicationWithCandidate) => void;
}

type Panel = 'scores' | 'resume' | 'profile' | null;

/** Turn a stored project file's API path into an absolute URL against the API origin. */
function fileHref(file: { url: string }): string {
  try {
    return new URL(file.url, new URL(API_BASE_URL).origin).toString();
  } catch {
    return file.url;
  }
}

export function ApplicationCard({ application, onOpen }: ApplicationCardProps) {
  const { candidate, fit, status } = application;
  const name = candidate?.name ?? 'Candidate';
  const initials = candidate?.initials ?? name.slice(0, 2).toUpperCase();
  const incomplete = fit.profileIncomplete === true;
  const scoringState = fitScoringState(application.scoringStatus);
  const showMatched = fit.matched && !incomplete && scoringState === 'scored';

  const [panel, setPanel] = useState<Panel>(null);
  const toggle = (p: Panel): void => setPanel((cur) => (cur === p ? null : p));

  const profileSnapshot = application.profileSnapshot;

  return (
    <div className="bg-white border rounded-xl p-5" style={{ borderColor: 'var(--border)' }}>
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_220px] gap-4 sm:gap-6">
        {/* ── candidate (click to open the full modal: AI summary, flags, breakdown, profile) ── */}
        <div
          className={`flex items-start gap-4 ${onOpen ? 'cursor-pointer group' : ''}`}
          {...(onOpen
            ? {
                role: 'button',
                tabIndex: 0,
                onClick: () => onOpen(application),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(application);
                  }
                },
                title: 'Open full candidate analysis',
              }
            : {})}
        >
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center text-white font-semibold text-[13.5px] shrink-0"
            style={{ background: 'var(--art-blue)' }}
          >
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
              <div
                className={`font-semibold text-[15px] ${onOpen ? 'group-hover:underline' : ''}`}
                style={{ color: onOpen ? 'var(--art-blue)' : 'var(--text)' }}
              >
                {name}
              </div>
              <StatusBadge status={status} />
              {showMatched && <Badge tone="green">Matched</Badge>}
            </div>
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

        {/* ── 3-action panel ── */}
        <div className="flex flex-col gap-2">
          {incomplete ? (
            <div className="rounded-md p-3 text-center" style={{ background: 'var(--bg-soft)' }}>
              <div
                className="text-[10.5px] font-semibold tracking-[0.14em] mb-1"
                style={{ color: 'var(--text-soft)' }}
              >
                PROFILE INCOMPLETE
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                Applied with name + email only.
              </div>
            </div>
          ) : (
            <ActionButton
              icon={<I_TrendUp size={14} />}
              label="View scores"
              active={panel === 'scores'}
              onClick={() => toggle('scores')}
            />
          )}
          <ActionButton
            icon={<I_FileText size={14} />}
            label="Review résumé"
            active={panel === 'resume'}
            onClick={() => toggle('resume')}
          />
          <ActionButton
            icon={<I_Eye size={14} />}
            label="View full profile"
            active={panel === 'profile'}
            onClick={() => toggle('profile')}
          />
        </div>
      </div>

      {/* ── inline-expanded content ── */}
      {panel && (
        <div className="mt-4 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
          {panel === 'scores' && (
            <ScoresPanel application={application} scoringState={scoringState} />
          )}
          {panel === 'resume' && <ResumeViewer candidateId={application.candidateId} />}
          {panel === 'profile' && (
            <>
              <ApplicationAnswers application={application} className="mb-6" />
              {profileSnapshot ? (
                <ProfileDetail profile={profileSnapshot} fileHref={fileHref} showCompensation />
              ) : (
                <Empty>No profile snapshot on this application.</Empty>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** One right-side action button; highlights when its inline section is open. */
function ActionButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={active}
      className="flex items-center gap-2 w-full px-3 py-2 rounded-md text-[12.5px] font-semibold border transition text-left"
      style={{
        borderColor: active ? 'var(--art-blue)' : 'var(--border-strong)',
        background: active ? 'var(--bg-tint)' : 'white',
        color: active ? 'var(--art-blue)' : 'var(--text)',
      }}
    >
      <span style={{ color: active ? 'var(--art-blue)' : 'var(--text-soft)' }}>{icon}</span>
      {label}
    </button>
  );
}

/** Inline scores: the full FIT breakdown, rendered verbatim (or the pending/failed state). */
function ScoresPanel({
  application,
  scoringState,
}: {
  application: ApplicationWithCandidate;
  scoringState: ReturnType<typeof fitScoringState>;
}) {
  const { fit } = application;
  const pending = scoringState !== 'scored';
  const stateCopy = scoringStateCopy(scoringState);
  const dims = visibleDimensions(fit.breakdown, scoringState);

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <div
          className="text-[11px] font-bold tracking-[0.18em]"
          style={{ color: 'var(--text-muted)' }}
        >
          WHY THEY FIT
        </div>
        <div
          className="font-display text-[22px] leading-none"
          style={{ color: pending ? 'var(--text-muted)' : scoreColor(fit.score) }}
        >
          {fit.score}
          <span className="text-[12px] opacity-60">/{pending ? DETERMINISTIC_MAX_V3 : 100}</span>
        </div>
      </div>
      {pending && stateCopy && (
        <div className="text-[12px] mb-2" style={{ color: 'var(--text-muted)' }}>
          {stateCopy.body}
        </div>
      )}
      <div className="space-y-2">
        {dims.map((b) => (
          <div key={b.dimension}>
            <div className="flex items-center gap-2 text-[12px]">
              <span style={{ color: dimensionColor(b.earned, b.max) }}>
                {dimensionTick(b.earned, b.max)}
              </span>
              <span style={{ color: 'var(--text)' }} className="flex-1">
                {dimensionLabel(b.dimension)}
              </span>
              <span className="font-semibold" style={{ color: dimensionColor(b.earned, b.max) }}>
                {b.earned}/{b.max}
              </span>
            </div>
            {b.reason && (
              <div className="text-[11.5px] pl-6 mt-0.5" style={{ color: 'var(--text-soft)' }}>
                {b.reason}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[12.5px] py-4" style={{ color: 'var(--text-soft)' }}>
      {children}
    </div>
  );
}
