/**
 * MyApplications (2.B.4) — the candidate's own applications (GET /applications/me), in the ARTPARK
 * website redesign's Careers frame: website header, Careers sub-navigation (My applications underlined),
 * the design's page intro, and one bordered card per application with its status and the status
 * stepper. Signed-out visitors get the same intro with a sign-in button. The candidate never sees a
 * FIT score; list and statuses come from the API.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { Application, ApplicationStatus } from '@artpark/shared-types';
import { useAuth } from '../auth/AuthContext';
import { useMyApplications } from '../lib/applicationQueries';
import { usePublicRoles } from '../lib/rolesQueries';
import { CareersNav, SiteChrome } from '../components/SiteChrome';

/** Status → label and pill colours. */
const STATUS_META: Record<ApplicationStatus, { label: string; bg: string; text: string }> = {
  new: { label: 'Applied', bg: 'var(--paper-soft)', text: 'var(--ink-soft)' },
  reviewed: { label: 'Under review', bg: 'var(--tone-amber-bg, #fff6e5)', text: 'var(--tone-amber-text, #8a5a00)' },
  shortlisted: { label: 'Shortlisted', bg: 'var(--artlight)', text: 'var(--artblue-deep)' },
  rejected: { label: 'Not selected', bg: 'var(--tone-red-bg, #fff0f0)', text: '#c8343a' },
  hired: { label: 'Hired', bg: 'var(--artblue)', text: '#fff' },
};

const LEAD = { marginTop: 24, maxWidth: 680, fontSize: 18, lineHeight: 1.7, color: 'var(--ink-soft)' } as const;
const BOX = { border: '1px solid var(--line)', padding: 28, borderRadius: 2 } as const;

export function MyApplications(): JSX.Element {
  const { isSignedIn } = useAuth();
  const appsQ = useMyApplications(isSignedIn);
  const rolesQ = usePublicRoles();
  // roleId → human title, so a row shows the role name (the Application only carries roleId).
  const titleById = useMemo(
    () => new Map((rolesQ.data?.items ?? []).map((r) => [r.id, r.title])),
    [rolesQ.data],
  );
  const apps = appsQ.data ?? [];

  return (
    <SiteChrome>
      <CareersNav active="applications" />
      <section style={{ padding: 'clamp(56px,8vw,96px) 0 clamp(64px,9vw,112px)' }}>
        <div style={{ maxWidth: 1180, margin: '0 auto', padding: '0 24px' }}>
          <div className="eyebrow-rule">My applications</div>
          <h1 style={{ fontSize: 'clamp(44px,6.4vw,80px)', lineHeight: 1.03, marginTop: 20 }}>
            Where you&apos;ve applied.
          </h1>
          {!isSignedIn ? (
            <>
              <p style={LEAD}>Sign in to see the roles you&apos;ve applied to and their status.</p>
              <div style={{ marginTop: 36 }}>
                <Link className="btn btn-primary" to="/signin">
                  Sign in <span className="arrow">→</span>
                </Link>
              </div>
            </>
          ) : (
            <>
              <p style={LEAD}>Every role you&apos;ve applied to, and where each application stands.</p>
              <div style={{ maxWidth: 860, marginTop: 40, display: 'flex', flexDirection: 'column', gap: 16 }}>
                {appsQ.isLoading ? (
                  <div style={{ ...BOX, fontSize: 15, color: 'var(--ink-soft)' }}>Loading your applications…</div>
                ) : appsQ.isError ? (
                  <div role="alert" style={{ ...BOX, fontSize: 15, color: 'var(--ink-soft)' }}>
                    Couldn&apos;t load your applications. Please try again in a moment.
                  </div>
                ) : apps.length === 0 ? (
                  <div
                    style={{
                      background: 'var(--paper-soft)',
                      padding: '32px clamp(24px,3vw,36px)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 20,
                    }}
                  >
                    <div style={{ flex: '1 1 360px' }}>
                      <h2 style={{ fontSize: 26 }}>No applications yet.</h2>
                      <p style={{ marginTop: 8, fontSize: 15, lineHeight: 1.65, color: 'var(--ink-soft)' }}>
                        Browse open roles and apply with your profile in one click.
                      </p>
                    </div>
                    <Link className="btn btn-primary" to="/roles">
                      Browse open roles <span className="arrow">→</span>
                    </Link>
                  </div>
                ) : (
                  apps.map((a) => (
                    <ApplicationCard key={a.id} application={a} roleTitle={titleById.get(a.roleId) ?? a.roleId} />
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </SiteChrome>
  );
}

function ApplicationCard({ application, roleTitle }: { application: Application; roleTitle: string }): JSX.Element {
  const meta = STATUS_META[application.status];
  return (
    <article style={BOX}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontSize: 22, lineHeight: 1.2 }}>{roleTitle}</h2>
          <div style={{ marginTop: 6, fontSize: 14, color: 'var(--ink-dim)' }}>
            Applied {absoluteDate(application.createdAt)}
          </div>
        </div>
        {/* FIT is an internal HR/TIR signal — the candidate sees only the role, the date and the status. */}
        <span
          style={{
            padding: '5px 11px',
            borderRadius: 999,
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            background: meta.bg,
            color: meta.text,
          }}
        >
          {meta.label}
        </span>
      </div>
      <StatusStepper application={application} />
      <Link
        to={`/roles/${application.roleId}`}
        style={{ display: 'inline-block', marginTop: 18, fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, textDecoration: 'none' }}
      >
        View role →
      </Link>
    </article>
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
    blue: 'var(--artblue)',
    green: 'var(--art-green)',
    red: 'var(--tone-red-text, #d23b40)',
  } as const;

  return (
    <ol
      className="mt-4 pt-4 border-t flex items-start"
      style={{ borderColor: 'var(--line)' }}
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
                  border: `2px solid ${n.filled ? color : 'var(--line-strong)'}`,
                  boxShadow: n.current ? `0 0 0 3px ${color}22` : 'none',
                }}
              />
              <span
                className="text-[11.5px] text-center leading-tight"
                style={{
                  color: n.filled ? 'var(--ink)' : 'var(--ink-dim)',
                  fontWeight: n.current ? 700 : 500,
                }}
              >
                {n.label}
              </span>
              {n.date && (
                <span className="text-[10px]" style={{ color: 'var(--ink-dim)' }}>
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
                  background: nodes[i + 1]?.filled ? color : 'var(--line-strong)',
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
