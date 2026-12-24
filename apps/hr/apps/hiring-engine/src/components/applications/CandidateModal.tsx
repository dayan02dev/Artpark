/**
 * CandidateModal (2.C.2) — the full candidate + FIT view HR opens from an application card. Ported
 * from the v8 CandidateModal.
 *
 * The 9-dimension breakdown, the score, and the reason strings are rendered EXACTLY as the API
 * returns them (invariant #3) — every bar's width is `earned/max`, every label/points/reason comes
 * from the stored `fit.breakdown[i]`; nothing is recomputed here. Shortlist/Reject call the decision
 * PATCH (`useDecideApplication`) which fires the automated candidate email server-side on a real
 * transition — the UI never sends mail. A profile-incomplete (quick-apply) application shows an honest
 * "no FIT yet" panel instead of a fake breakdown. The "Suggested Matches" tab is a clean
 * 2.A.3-deferred empty state (no fabricated data).
 */
import { useState } from 'react';
import type {
  ApplicationWithCandidate,
  SuggestedMatch,
  CandidateSummary,
  FitBreakdown,
  ApplicationStatus,
} from '@artpark/shared-types';
import {
  Badge,
  StatusBadge,
  ProfileDetail,
  I_X,
  I_MapPin,
  I_Sparkles,
  I_External,
} from '../../ui/index.js';
import {
  dimensionLabel,
  dimensionColor,
  scoreColor,
  fitScoringState,
  scoringStateCopy,
  visibleDimensions,
  DETERMINISTIC_MAX_V3,
} from '../../ui/fit.js';
import { useDecideApplication, useCandidateNarrative } from '../../hooks/useApplications.js';
import { SignalsPanel } from './SignalsPanel.js';
import { FlagsPanel } from './FlagsPanel.js';
import { ResumeViewer } from './ResumeViewer.js';
import { ApplicationAnswers } from './ApplicationAnswers.js';
import { CandidateComments } from './CandidateComments.js';
import { ScheduleInterviewDialog } from './ScheduleInterviewDialog.js';
import { API_BASE_URL } from '../../lib/apiClient.js';

/** Turn a stored project file's API path into an absolute URL against the API origin. */
function fileHref(file: { url: string }): string {
  try {
    return new URL(file.url, new URL(API_BASE_URL).origin).toString();
  } catch {
    return file.url;
  }
}

type Tab = 'fit' | 'matches';

/**
 * The modal opens in one of THREE modes, exactly one input set:
 *   • `application`   — Applications tab: a real application, decidable (shortlist/reject), full FIT.
 *   • `suggested`     — a pool candidate who scored ≥70 for the role in scope but hasn't applied yet
 *                       (read-only — no decision until they apply), full FIT vs that role.
 *   • `poolCandidate` — a plain pool card opened from the Candidate Pool (2.C.3): NO role in scope, so
 *                       NO FIT breakdown / score / AI summary / decision — a read-only profile view.
 */
interface CandidateModalProps {
  application?: ApplicationWithCandidate;
  suggested?: SuggestedMatch;
  poolCandidate?: CandidateSummary;
  /** The role in scope — used for the AI-summary narrative when opened from a suggested match. */
  roleId?: string;
  onClose: () => void;
  /** Navigate to the Settings screen (used by the schedule-interview dialog when no link is set). */
  onNavToSettings?: () => void;
}

export function CandidateModal({
  application,
  suggested,
  poolCandidate,
  roleId: roleIdProp,
  onClose,
  onNavToSettings,
}: CandidateModalProps) {
  const [tab, setTab] = useState<Tab>('fit');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const roleId = application?.roleId ?? null;
  const decide = useDecideApplication(roleId);

  // Normalize the inputs to a common shape. A plain pool candidate has NO FIT (no role in scope);
  // an application is the only decidable input.
  const candidate: CandidateSummary | undefined =
    application?.candidate ?? suggested?.candidate ?? poolCandidate;
  const fit: FitBreakdown | undefined = application?.fit ?? suggested?.fit;
  const hasFit = fit !== undefined;
  const profileSnapshot = application?.profileSnapshot;
  const status: ApplicationStatus | undefined = application?.status;
  const isApplication = application !== undefined;

  const name = candidate?.name ?? 'Candidate';
  const initials = candidate?.initials ?? name.slice(0, 2).toUpperCase();
  const incomplete = fit?.profileIncomplete === true;
  const rationale = fit?.topReasons?.[0];
  // FIT-v3 AI-scoring state (V3.4): a provisional/failed application shows the deterministic subtotal
  // and the AI dims as pending/unavailable — never a Matched chip, never a /100 MATCH SCORE.
  const scoringState = fitScoringState(application?.scoringStatus);
  const pending = hasFit && !incomplete && scoringState !== 'scored';
  const stateCopy = scoringStateCopy(scoringState);
  const showMatched = fit?.matched === true && !incomplete && scoringState === 'scored';
  // While pending, omit the AI dims (0-placeholders); the deterministic dims are the real /60 story.
  const shownDimensions = fit ? visibleDimensions(fit.breakdown, scoringState) : [];

  // AI summary target: the role (from the application or the prop) + the candidate. Only fetched for a
  // scored (not profile-incomplete) candidate WITH a FIT — an incomplete quick-apply or a plain pool
  // candidate (no role in scope) has no breakdown to explain, so the narrative query stays disabled.
  const narrativeRoleId = application?.roleId ?? roleIdProp ?? null;
  const narrativeCandidateId = candidate?.id ?? null;
  const narrativeEnabled = hasFit && !incomplete;
  const narrativeQ = useCandidateNarrative(
    narrativeEnabled ? narrativeRoleId : null,
    narrativeEnabled ? narrativeCandidateId : null,
  );

  // Terminal states (no further action): hired + rejected. `shortlisted` is NOT terminal — HR can still
  // mark the candidate hired from there (CS2.1).
  const terminal = status === 'hired' || status === 'rejected';
  const canHire = status === 'shortlisted'; // hired is legal only from shortlisted

  const onDecide = (next: 'shortlisted' | 'rejected' | 'hired') => {
    if (!application) return;
    decide.mutate(
      { applicationId: application.id, body: { status: next } },
      { onSuccess: onClose },
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(36, 36, 36, 0.5)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white rounded-2xl shadow-modal max-w-[900px] w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* sticky header */}
        <div
          className="sticky top-0 bg-white border-b px-8 py-4 flex items-center justify-between"
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className="text-[12px] font-semibold tracking-[0.14em]"
            style={{ color: 'var(--text-soft)' }}
          >
            CANDIDATE PROFILE
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100" aria-label="Close">
            <I_X size={18} />
          </button>
        </div>

        <div className="p-8">
          {/* candidate header */}
          <div
            className="flex items-start gap-5 mb-6 pb-6 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            <div
              className="w-20 h-20 rounded-full flex items-center justify-center text-white font-display font-semibold text-[24px] shrink-0"
              style={{ background: 'var(--art-blue)' }}
            >
              {initials}
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-3 mb-1 flex-wrap">
                <h2 className="font-display text-[24px]" style={{ color: 'var(--art-black)' }}>
                  {name}
                </h2>
                {status ? (
                  <StatusBadge status={status} />
                ) : suggested ? (
                  <Badge tone="purple">Not yet applied</Badge>
                ) : (
                  candidate?.searchStatus === 'active' && (
                    <Badge tone="green">Actively looking</Badge>
                  )
                )}
                {showMatched && <Badge tone="green">Matched</Badge>}
              </div>
              {candidate?.tagline && (
                <div className="text-[14px] mb-2" style={{ color: 'var(--text-muted)' }}>
                  {candidate.tagline}
                </div>
              )}
              <div
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {candidate?.location && (
                  <span>
                    <I_MapPin size={12} className="inline -mt-0.5 mr-0.5" />
                    {candidate.location}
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
            </div>
            {hasFit && !incomplete && (
              <div className="text-right shrink-0">
                <div
                  className="text-[10.5px] font-bold tracking-wider mb-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {pending ? 'PROFILE-FACT SCORE' : 'MATCH SCORE'}
                </div>
                <div
                  className="font-display text-[36px] leading-none"
                  style={{ color: pending ? 'var(--text-muted)' : scoreColor(fit.score) }}
                >
                  {fit.score}
                  <span className="text-[16px] opacity-60">
                    /{pending ? DETERMINISTIC_MAX_V3 : 100}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Pool-mode (no role in scope): a read-only profile view — skills + what they're looking
              for. No FIT breakdown, no score, no AI summary, no decision (there's no role to decide
              against). Matches the v8 CandidateModal opened from the Candidate Pool. */}
          {!hasFit && <PoolProfileBody candidate={candidate} />}

          {/* tabs — only shown when there's a FIT to break down (application / suggested match) */}
          {hasFit && (
            <div
              className="border-b flex items-center gap-8 mb-6"
              style={{ borderColor: 'var(--border)' }}
            >
              <ModalTab
                active={tab === 'fit'}
                onClick={() => setTab('fit')}
                label="FIT breakdown"
              />
              <ModalTab
                active={tab === 'matches'}
                onClick={() => setTab('matches')}
                label="Suggested matches"
              />
            </div>
          )}

          {hasFit &&
            (tab === 'fit' ? (
              incomplete ? (
                <div
                  className="rounded-lg p-6 text-center mb-6"
                  style={{ background: 'var(--bg-soft)' }}
                >
                  <div
                    className="font-display text-[16px] mb-1"
                    style={{ color: 'var(--art-black)' }}
                  >
                    Profile incomplete
                  </div>
                  <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                    This candidate quick-applied with a name and email only, so there’s no FIT score
                    yet. It’ll be computed automatically when they build a full profile.
                  </p>
                </div>
              ) : (
                <>
                  {pending && stateCopy ? (
                    // FIT-v3 provisional/failed: explain the state instead of the AI narrative.
                    <div
                      className="mb-6 p-4 rounded-lg text-[13px]"
                      style={{ background: 'var(--bg-soft)', color: 'var(--text-muted)' }}
                      data-testid={`modal-fit-${scoringState}`}
                    >
                      <div
                        className="text-[10px] font-bold tracking-[0.14em] mb-1.5 flex items-center gap-1"
                        style={{
                          color:
                            scoringState === 'provisional'
                              ? 'var(--art-blue)'
                              : 'var(--text-muted)',
                        }}
                      >
                        {scoringState === 'provisional' && (
                          <I_Sparkles size={11} aria-hidden="true" />
                        )}
                        {stateCopy.eyebrow}
                      </div>
                      {stateCopy.body}
                    </div>
                  ) : (
                    <AiSummary
                      loading={narrativeQ.isLoading}
                      narrative={narrativeQ.data?.narrative}
                      source={narrativeQ.data?.source}
                      fallbackRationale={rationale}
                    />
                  )}
                  {/* CONTEXT flags (TASK 4) — near the AI summary, visually separate from the scoring
                      bars, never part of the FIT score. Deterministic flags ride on the application; the
                      AI résumé-check flag is fetched lazily inside the panel. */}
                  <FlagsPanel flags={application?.flags} candidateId={candidate?.id ?? null} />
                  <div className="mb-6">
                    <div
                      className="text-[11px] font-bold tracking-[0.2em] mb-3"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      MATCH BREAKDOWN — {shownDimensions.length} DIMENSIONS
                    </div>
                    <div className="space-y-3">
                      {shownDimensions.map((b) => (
                        <div key={b.dimension}>
                          <div className="flex items-center gap-3 text-[12.5px] mb-1">
                            <div className="match-bar flex-1">
                              <div
                                style={{
                                  width: `${b.max > 0 ? (b.earned / b.max) * 100 : 0}%`,
                                  background: dimensionColor(b.earned, b.max),
                                }}
                              />
                            </div>
                            <div className="flex items-baseline gap-2 shrink-0 w-[190px] justify-end">
                              <span style={{ color: 'var(--text)' }}>
                                {dimensionLabel(b.dimension)}
                              </span>
                              <span
                                className="font-semibold text-[11.5px]"
                                style={{ color: dimensionColor(b.earned, b.max) }}
                              >
                                {b.earned}/{b.max}
                              </span>
                            </div>
                          </div>
                          <div className="text-[11.5px] pl-1" style={{ color: 'var(--text-soft)' }}>
                            {b.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Signals — insights BEYOND the score (A4). Never part of the FIT breakdown above. */}
                  {candidate?.id && <SignalsPanel candidateId={candidate.id} />}
                </>
              )
            ) : (
              <div
                className="rounded-lg p-8 text-center mb-6"
                style={{ background: 'var(--bg-soft)' }}
              >
                <I_Sparkles
                  size={24}
                  className="mx-auto mb-2"
                  style={{ color: 'var(--text-soft)' }}
                />
                <div
                  className="font-display text-[15px] mb-1"
                  style={{ color: 'var(--art-black)' }}
                >
                  Suggested matches are coming soon.
                </div>
                <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                  Other roles this candidate matches will surface here once matched-roles (2.A.3)
                  lands.
                </p>
              </div>
            ))}

          {/* The answers to the role's application questions — the hiring team asked for these. */}
          {application && <ApplicationAnswers application={application} className="mt-6 mb-6" />}

          {/* Full candidate profile (PRE.8) — the SAME ProfileDetail the candidate previews before
              go-live, so HR sees exactly what the candidate confirmed. Read-only (no per-section Edit);
              includes CTC (HR-only, from the immutable snapshot). */}
          {/* Résumé — the actual stored PDF/DOCX (drives off the endpoint, so it works even though the
              immutable snapshot predates the résumé backfill). Hidden entirely when none is on file. */}
          {candidate?.id && (
            <div className="mb-6">
              <div
                className="text-[11px] font-bold tracking-[0.2em] mb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                RÉSUMÉ
              </div>
              <ResumeViewer candidateId={candidate.id} height={620} />
            </div>
          )}

          {profileSnapshot && (
            <div className="mb-6">
              <div
                className="text-[11px] font-bold tracking-[0.2em] mb-1"
                style={{ color: 'var(--text-muted)' }}
              >
                FULL PROFILE
              </div>
              <ProfileDetail profile={profileSnapshot} fileHref={fileHref} showCompensation />
            </div>
          )}

          {/* Internal staff feedback (1.14.0 → 1.15.0) — interview notes + 1–5 scorecard on the
              candidate. For an application it UNLOCKS once shortlisted/hired (interview feedback only
              belongs post-shortlist); a pool/suggested view (no application status) is always open. */}
          {candidate?.id && (
            <CandidateComments
              candidateId={candidate.id}
              unlocked={isApplication ? status === 'shortlisted' || status === 'hired' : true}
            />
          )}

          {/* actions */}
          <div
            className="flex gap-2 pt-6 border-t mt-6 flex-wrap items-center"
            style={{ borderColor: 'var(--border)' }}
          >
            {!isApplication && !hasFit ? (
              <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                Browsing the talent pool — open a role to score this candidate against it, or wait
                for them to apply.
              </div>
            ) : !isApplication ? (
              <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                This is a suggested pool match — they haven’t applied to this role yet. Decisions
                apply once they do.
              </div>
            ) : terminal && status ? (
              <div
                className="text-[13px] flex items-center gap-2"
                style={{ color: 'var(--text-muted)' }}
              >
                Decision recorded: <StatusBadge status={status} />
              </div>
            ) : canHire ? (
              // Already shortlisted → schedule the interview, mark hired, or reject.
              <>
                <button onClick={() => setScheduleOpen(true)} className="btn btn-primary flex-1">
                  <I_External size={14} />{' '}
                  {application?.stage === 'interviewing' ? 'Interview link' : 'Schedule interview'}
                </button>
                <button
                  onClick={() => onDecide('hired')}
                  disabled={decide.isPending}
                  className="btn btn-green"
                >
                  <I_Sparkles size={14} /> Mark hired
                </button>
                <button
                  onClick={() => onDecide('rejected')}
                  disabled={decide.isPending}
                  className="btn btn-ghost"
                >
                  Reject
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => onDecide('shortlisted')}
                  disabled={decide.isPending}
                  className="btn btn-primary flex-1"
                >
                  <I_Sparkles size={14} /> Shortlist
                </button>
                <button
                  onClick={() => onDecide('rejected')}
                  disabled={decide.isPending}
                  className="btn btn-ghost"
                >
                  Reject
                </button>
              </>
            )}
            {decide.isError && (
              <div className="text-[12px]" style={{ color: 'var(--art-coral)' }}>
                Couldn’t save the decision — try again.
              </div>
            )}
          </div>
        </div>
      </div>

      {scheduleOpen && application && (
        <ScheduleInterviewDialog
          applicationId={application.id}
          roleId={roleId}
          candidateName={name}
          alreadyInvited={application.stage === 'interviewing'}
          onClose={() => setScheduleOpen(false)}
          {...(onNavToSettings
            ? {
                onGoToSettings: () => {
                  setScheduleOpen(false);
                  onClose();
                  onNavToSettings();
                },
              }
            : {})}
        />
      )}
    </div>
  );
}

/**
 * The AI summary block above the 9 bars (WS2 step 6). Shows a loading state while the narrative is
 * fetched; an LLM narrative carries a small "AI-GENERATED" label; a template narrative (or, before the
 * request resolves / on error, the deterministic top-reason rationale) shows WITHOUT the AI label — an
 * INVISIBLE fallback (the user never sees an error, just a plain "why they fit" line). Never blocks the
 * breakdown below.
 */
function AiSummary({
  loading,
  narrative,
  source,
  fallbackRationale,
}: {
  loading: boolean;
  narrative?: string | undefined;
  source?: 'llm' | 'template' | undefined;
  fallbackRationale?: string | undefined;
}) {
  if (loading) {
    return (
      <div
        className="mb-6 p-4 rounded-lg text-[13px]"
        style={{ background: 'var(--bg-tint)', color: 'var(--text-soft)' }}
      >
        <div
          className="text-[10px] font-bold tracking-[0.14em] mb-1.5 flex items-center gap-1"
          style={{ color: 'var(--art-blue)' }}
        >
          <I_Sparkles size={11} /> SUMMARISING…
        </div>
        Generating a summary of why this candidate fits…
      </div>
    );
  }

  // What to show: the fetched narrative if present, else the deterministic rationale (fallback).
  const text = narrative ?? fallbackRationale;
  if (!text) return null;
  const isAi = source === 'llm';

  return (
    <div
      className="mb-6 p-4 rounded-lg text-[13.5px]"
      style={{ background: 'var(--bg-tint)', color: 'var(--text)' }}
    >
      {isAi ? (
        <div
          className="text-[10px] font-bold tracking-[0.14em] mb-1.5 flex items-center gap-1"
          style={{ color: 'var(--art-violet)' }}
        >
          <I_Sparkles size={11} /> AI-GENERATED SUMMARY
        </div>
      ) : (
        <span className="font-semibold" style={{ color: 'var(--art-blue)' }}>
          Why they fit:{' '}
        </span>
      )}
      {text}
    </div>
  );
}

/**
 * The pool-mode body: a read-only profile snapshot (skills, job families, tracks) shown when the modal
 * is opened from the Candidate Pool with NO role in scope — so there's no FIT to break down. Only the
 * redacted `CandidateSummary` fields are available (never CTC). Sections render only when populated.
 */
function PoolProfileBody({ candidate }: { candidate: CandidateSummary | undefined }) {
  if (!candidate) return null;
  const { skills, jobFamilies, subFamilies, tracks } = candidate;
  const families = [...(jobFamilies ?? []), ...(subFamilies ?? [])];
  const nothing =
    (skills?.length ?? 0) === 0 && families.length === 0 && (tracks?.length ?? 0) === 0;

  if (nothing) {
    return (
      <div className="rounded-lg p-6 text-center mb-6" style={{ background: 'var(--bg-soft)' }}>
        <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          This candidate hasn’t filled in skills or interests yet.
        </p>
      </div>
    );
  }

  return (
    <div className="mb-6 space-y-5">
      {skills && skills.length > 0 && <PoolTagGroup label="SKILLS" tags={skills} tone="tint" />}
      {families.length > 0 && <PoolTagGroup label="INTERESTED IN" tags={families} tone="soft" />}
      {tracks && tracks.length > 0 && (
        <PoolTagGroup
          label="TRACKS"
          tags={tracks.map((t) => (t === 'artpark' ? 'ARTPARK' : 'Startup'))}
          tone="soft"
        />
      )}
    </div>
  );
}

function PoolTagGroup({
  label,
  tags,
  tone,
}: {
  label: string;
  tags: readonly string[];
  tone: 'tint' | 'soft';
}) {
  return (
    <div>
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--text-muted)' }}
      >
        {label}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((t) => (
          <span
            key={t}
            className="px-2 py-0.5 rounded text-[11.5px]"
            style={
              tone === 'tint'
                ? { background: 'var(--bg-tint)', color: 'var(--art-blue)' }
                : { background: 'var(--bg-soft)', color: 'var(--text)' }
            }
          >
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

function ModalTab({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`pb-3 -mb-px relative text-[13.5px] ${active ? 'font-semibold' : ''}`}
      style={{ color: active ? 'var(--art-blue)' : 'var(--text-muted)' }}
    >
      {label}
      {active && (
        <div
          className="absolute left-0 right-0 -bottom-px h-[2px]"
          style={{ background: 'var(--art-blue)' }}
        />
      )}
    </button>
  );
}
