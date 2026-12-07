/**
 * MyApplications (2.B.4) — the candidate's own applications with tone-badged statuses, from
 * GET /applications/me. Signed-out visitors are prompted to sign in. Each row shows the role, the
 * applied-when, the current status badge, and the stored FIT score (or a "profile incomplete" note for
 * a quick-apply row). The list + statuses + FIT come from the API (invariant #3).
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Application, ApplicationStatus } from '@artpark/shared-types';
import { useAuth } from '../auth/AuthContext';
import { useMyApplications } from '../lib/applicationQueries';
import { usePublicRoles } from '../lib/rolesQueries';
import { I_ArrowR } from '../components/icons';

/** Status → { label, tone tokens } — the ARTPARK OS badge tones (bg/border/text). */
const STATUS_META: Record<
  ApplicationStatus,
  { label: string; bg: string; border: string; text: string }
> = {
  new: {
    label: 'Applied',
    bg: 'var(--tone-slate-bg, #f6f6f8)',
    border: 'var(--tone-slate-border, #e3e3e8)',
    text: 'var(--tone-slate-text, #4a4a52)',
  },
  reviewed: {
    label: 'Under review',
    bg: 'var(--tone-amber-bg)',
    border: 'var(--tone-amber-border)',
    text: 'var(--tone-amber-text)',
  },
  shortlisted: {
    label: 'Shortlisted',
    bg: 'var(--tone-green-bg, #eef5f1)',
    border: 'var(--tone-green-border, #bcd7cd)',
    text: 'var(--art-green)',
  },
  rejected: {
    label: 'Not selected',
    bg: 'var(--tone-red-bg, #fff0f0)',
    border: 'var(--tone-red-border, #f8c2c4)',
    text: 'var(--tone-red-text, #d23b40)',
  },
  hired: {
    label: 'Hired',
    bg: 'var(--tone-green-bg, #eef5f1)',
    border: 'var(--tone-green-border, #bcd7cd)',
    text: 'var(--art-green)',
  },
};

export function MyApplications(): JSX.Element {
  const navigate = useNavigate();
  const { isSignedIn } = useAuth();
  const appsQ = useMyApplications(isSignedIn);
  const rolesQ = usePublicRoles();
  // roleId → human title, so a row shows the role name (the Application only carries roleId).
  const titleById = useMemo(
    () => new Map((rolesQ.data?.items ?? []).map((r) => [r.id, r.title])),
    [rolesQ.data],
  );

  if (!isSignedIn) {
    return (
      <Centered>
        <div className="font-display text-[24px] mb-3" style={{ color: 'var(--art-black)' }}>
          My applications
        </div>
        <p className="text-[14px] mb-6" style={{ color: 'var(--text-muted)' }}>
          Sign in to see the roles you&apos;ve applied to and their status.
        </p>
        <button onClick={() => navigate('/signin')} className="btn btn-primary">
          Sign in <I_ArrowR size={15} />
        </button>
      </Centered>
    );
  }

  return (
    <div className="max-w-[860px] mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
      <div
        className="text-[13px] font-semibold tracking-[0.2em] mb-3"
        style={{ color: 'var(--art-blue)' }}
      >
        MY APPLICATIONS
      </div>
      <h1 className="font-display text-[36px] mb-8" style={{ color: 'var(--art-black)' }}>
        Where you&apos;ve applied.
      </h1>

      {appsQ.isLoading ? (
        <Panel>
          <p className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
            Loading your applications…
          </p>
        </Panel>
      ) : appsQ.isError ? (
        <Panel>
          <div className="font-display text-[18px] mb-1" style={{ color: 'var(--art-black)' }}>
            Couldn&apos;t load your applications.
          </div>
          <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Please try again in a moment.
          </p>
        </Panel>
      ) : (appsQ.data ?? []).length === 0 ? (
        <Panel>
          <div className="font-display text-[18px] mb-1" style={{ color: 'var(--art-black)' }}>
            No applications yet.
          </div>
          <p className="text-[13px] mb-6" style={{ color: 'var(--text-muted)' }}>
            Browse open roles and apply with your profile in one click.
          </p>
          <button onClick={() => navigate('/roles')} className="btn btn-primary">
            Browse open roles <I_ArrowR size={15} />
          </button>
        </Panel>
      ) : (
        <div className="space-y-3">
          {(appsQ.data ?? []).map((a) => (
            <ApplicationRow
              key={a.id}
              application={a}
              roleTitle={titleById.get(a.roleId) ?? a.roleId}
              onOpen={() => navigate(`/roles/${a.roleId}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ApplicationRow({
  application,
  roleTitle,
  onOpen,
}: {
  application: Application;
  roleTitle: string;
  onOpen: () => void;
}): JSX.Element {
  const meta = STATUS_META[application.status];
  return (
    <div
      className="bg-white border rounded-xl p-5 transition hover:shadow-sm"
      style={{ borderColor: 'var(--border)' }}
    >
      <div
        onClick={onOpen}
        role="button"
        tabIndex={0}
        aria-label={`Open ${roleTitle}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        className="flex items-center gap-4 cursor-pointer"
      >
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
            {roleTitle}
          </div>
          <div className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
            Applied {relativeDate(application.createdAt)}
          </div>
        </div>
        {/* FIT score is an internal HR/TIR signal — NOT shown to the candidate. We show only the role,
            when they applied, and the application status. */}
        <span
          className="px-2.5 py-1 rounded-full text-[11.5px] font-semibold shrink-0"
          style={{ background: meta.bg, border: `1px solid ${meta.border}`, color: meta.text }}
        >
          {meta.label}
        </span>
      </div>

      <StatusStepper application={application} />
    </div>
  );
}

interface StepNode {
  label: string;
  /** filled = current or past (ARTBlue/tone-colored); hollow = a future stage not yet reached. */
  filled: boolean;
  /** the current stage gets a ring emphasis. */
  current: boolean;
  tone: 'blue' | 'green' | 'red';
  /** absolute date shown under a completed node (from the timeline data); '' for future/no-date nodes. */
  date: string;
}

/**
 * The candidate status STEPPER (CS2.1) — the journey in a straight horizontal line:
 *   Applied → Shortlisted → Hired
 * with Rejected as a TERMINAL BRANCH: a rejected application shows `Applied → Rejected` (red), never
 * `Hired` greyed after a rejection. The current stage is filled + ringed in its tone; earlier stages
 * are filled; future stages are hollow. Dates (from the honest timeline data — createdAt for Applied,
 * updatedAt for the decided stage) sit under completed nodes; we never fabricate intermediate dates.
 *
 * Status → stage: new/reviewed → Applied · shortlisted → Shortlisted · hired → Hired · rejected → the
 * red terminal branch.
 */
function StatusStepper({ application }: { application: Application }): JSX.Element {
  const applied = absoluteDate(application.createdAt);
  const decidedDate = absoluteDate(application.updatedAt ?? application.createdAt);
  const status = application.status;

  let nodes: StepNode[];
  if (status === 'rejected') {
    // Terminal red branch — Applied → Rejected, no Hired.
    nodes = [
      { label: 'Applied', filled: true, current: false, tone: 'blue', date: applied },
      { label: 'Not selected', filled: true, current: true, tone: 'red', date: decidedDate },
    ];
  } else {
    // The happy line: Applied → Shortlisted → Hired. The current stage is `current`; earlier stages are
    // filled; later stages are hollow. `new`/`reviewed` sit at Applied (only Applied is current).
    const reachedShortlist = status === 'shortlisted' || status === 'hired';
    const reachedHired = status === 'hired';
    nodes = [
      {
        label: 'Applied',
        filled: true,
        current: status === 'new' || status === 'reviewed',
        tone: 'blue',
        date: applied,
      },
      {
        label: 'Shortlisted',
        filled: reachedShortlist,
        current: status === 'shortlisted',
        tone: 'green',
        date: status === 'shortlisted' ? decidedDate : '',
      },
      {
        label: 'Hired',
        filled: reachedHired,
        current: reachedHired,
        tone: 'green',
        date: reachedHired ? decidedDate : '',
      },
    ];
  }

  const toneColor = {
    blue: 'var(--art-blue)',
    green: 'var(--art-green)',
    red: 'var(--tone-red-text, #d23b40)',
  } as const;

  return (
    <ol
      className="mt-4 pt-4 border-t flex items-start"
      style={{ borderColor: 'var(--border)' }}
      aria-label={`Application status: ${STATUS_META[status].label}`}
    >
      {nodes.map((n, i) => {
        const color = toneColor[n.tone];
        return (
          <li key={n.label} className="flex items-start flex-1 last:flex-none">
            <div className="flex flex-col items-center gap-1" style={{ minWidth: 72 }}>
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 rounded-full shrink-0"
                style={{
                  background: n.filled ? color : 'transparent',
                  border: `2px solid ${n.filled ? color : 'var(--border-strong)'}`,
                  boxShadow: n.current ? `0 0 0 3px ${color}22` : 'none',
                }}
              />
              <span
                className="text-[11.5px] text-center leading-tight"
                style={{
                  color: n.filled ? 'var(--text)' : 'var(--text-soft)',
                  fontWeight: n.current ? 700 : 500,
                }}
              >
                {n.label}
              </span>
              {n.date && (
                <span className="text-[10px]" style={{ color: 'var(--text-soft)' }}>
                  {n.date}
                </span>
              )}
            </div>
            {i < nodes.length - 1 && (
              <span
                aria-hidden="true"
                className="h-px flex-1 mt-[7px]"
                style={{
                  // The connector is colored up to the reached stage, grey beyond.
                  background: nodes[i + 1]?.filled ? color : 'var(--border-strong)',
                }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** An absolute "12 Jul 2026" from an ISO date — used in the timeline so it reads as a dated history. */
function absoluteDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'recently';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A coarse "N days ago" from an ISO date — presentation only. */
function relativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  const days = Math.floor((Date.now() - then) / 86_400_000);
  if (Number.isNaN(days)) return 'recently';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return 'a while ago';
}

function Centered({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="max-w-[720px] mx-auto px-4 sm:px-8 py-16 sm:py-24 text-center">{children}</div>
  );
}

function Panel({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center"
      style={{ borderColor: 'var(--border)' }}
    >
      {children}
    </div>
  );
}
