import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PublicRole, WorkMode } from '@artpark/shared-types';
import { CareersNav, SiteChrome } from '../components/SiteChrome';
import { usePublicRoles } from '../lib/rolesQueries';
import { useAuth } from '../auth/AuthContext';
import { useMyProfile, useMatchedRoles } from '../lib/candidateQueries';
import {
  BROWSE_CATEGORIES,
  categoryOf,
  jobTypeLabel,
  tagsOf,
  workModeLabel,
  type BrowseCategory,
} from '../lib/roleView';

/* The ARTPARK website redesign's Careers page (the Claude Design "Careers" screen, as built on
   artpark.in before this app took it over) inside the website frame: filter rail (search, employer,
   category, work mode) and the roles in two employer groups — the ARTPARK team, then TIR startups.
   Roles are the live list; a TIR role whose entity is ARTPARK itself counts as ARTPARK team.

   A signed-in candidate with a LIVE profile sees /roles/matched in its FIT order (2.B.3) under a
   "Roles for you" heading; no score is shown. Everyone else sees the public /public/roles list. */

type Org = 'all' | 'artpark' | 'startup';
type ModeFilter = 'all' | WorkMode;

const MODES: { k: ModeFilter; l: string }[] = [
  { k: 'all', l: 'All' },
  { k: 'hybrid', l: 'Hybrid' },
  { k: 'on_site', l: 'On-site' },
  { k: 'remote_india', l: 'Remote (India)' },
];

const GROUPS: { key: Exclude<Org, 'all'>; eyebrow: string; h: string; sub: string }[] = [
  {
    key: 'artpark',
    eyebrow: 'ARTPARK team',
    h: 'On the ARTPARK team',
    sub: 'Roles at ARTPARK itself, in Bengaluru.',
  },
  {
    key: 'startup',
    eyebrow: 'TIR startups',
    h: 'At startups building at ARTPARK',
    sub: 'These companies are in ARTPARK’s Technology Innovators in Residence (TIR) program. You join the startup; ARTPARK lists the role and runs the application.',
  },
];

const orgOf = (r: PublicRole): Exclude<Org, 'all'> =>
  r.tirEntity && r.tirEntity !== 'ARTPARK' ? 'startup' : 'artpark';

// Filter rail button (design: blue fill when pressed, a muted count on the right).
function railStyle(on: boolean, off = false): React.CSSProperties {
  return {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    textAlign: 'left',
    border: 0,
    borderRadius: 2,
    padding: '11px 14px',
    background: on ? 'var(--artblue)' : 'transparent',
    color: on ? '#fff' : off ? 'var(--ink-dim)' : 'var(--ink)',
    font: 'inherit',
    fontSize: 15,
    cursor: off ? 'default' : 'pointer',
    transition: 'background 150ms ease,color 150ms ease',
  };
}

export function Browse(): JSX.Element {
  const { isSignedIn } = useAuth();
  const profileQ = useMyProfile(isSignedIn);
  const matched = profileQ.data?.status === 'live';
  const publicQ = usePublicRoles();
  const matchedQ = useMatchedRoles(isSignedIn && matched);
  const q = matched ? matchedQ : publicQ;
  const roles: PublicRole[] = (matched ? matchedQ.data : publicQ.data?.items) ?? [];

  const [org, setOrg] = useState<Org>('all');
  const [cat, setCat] = useState<'all' | BrowseCategory>('all');
  const [mode, setMode] = useState<ModeFilter>('all');
  const [search, setSearch] = useState('');

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return roles.filter((r) => {
      if (org !== 'all' && orgOf(r) !== org) return false;
      if (cat !== 'all' && categoryOf(r) !== cat) return false;
      if (mode !== 'all' && r.workMode !== mode) return false;
      if (!needle) return true;
      return [r.title, r.tirEntity ?? '', r.team ?? '', r.jd?.summary ?? '', categoryOf(r), ...tagsOf(r)]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [roles, org, cat, mode, search]);

  const atArtpark = shown.filter((r) => orgOf(r) === 'artpark').length;
  const orgCounts: [Org, string, number][] = [
    ['all', 'Everyone', roles.length],
    ['artpark', 'ARTPARK team', roles.filter((r) => orgOf(r) === 'artpark').length],
    ['startup', 'TIR startups', roles.filter((r) => orgOf(r) === 'startup').length],
  ];

  return (
    <SiteChrome>
      <CareersNav active="browse" />
      <section style={{ padding: 'clamp(56px,8vw,96px) 0 0' }}>
        <div style={{ maxWidth: 1180, margin: '0 auto', padding: '0 24px' }}>
          <div className="eyebrow-rule">{matched ? 'Recommended for you' : 'Careers'}</div>
          <h1 style={{ fontSize: 'clamp(44px,6.4vw,80px)', lineHeight: 1.03, marginTop: 20 }}>
            {matched ? 'Roles for you.' : 'Work at ARTPARK.'}
          </h1>
          <p style={{ marginTop: 24, maxWidth: 680, fontSize: 18, lineHeight: 1.7, color: 'var(--ink-soft)' }}>
            {matched
              ? 'Open roles across the ARTPARK ecosystem, picked for your profile.'
              : 'Roles at ARTPARK, and at startups hiring through ARTPARK — for engineers, researchers and operators who like the work between a lab result and real-world use.'}
          </p>
        </div>
      </section>

      <div
        data-careers=""
        className="careers-grid"
        style={{
          maxWidth: 1180,
          margin: '0 auto',
          padding: '56px 24px 112px',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '40px 48px',
          alignItems: 'flex-start',
        }}
      >
        <aside style={{ flex: '0 1 260px', minWidth: 220, display: 'flex', flexDirection: 'column', gap: 32 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="eyebrow">Search</span>
            <input
              className="field"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Title, skill, team…"
              aria-label="Search roles"
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} role="group" aria-label="Employer">
            <span className="eyebrow" style={{ marginBottom: 6 }}>
              Employer
            </span>
            {orgCounts.map(([k, l, n]) => (
              <button key={k} type="button" aria-pressed={org === k} onClick={() => setOrg(k)} style={railStyle(org === k)}>
                <span>{l}</span>
                <span style={{ fontSize: 13, opacity: 0.75 }}>{n}</span>
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} role="group" aria-label="Category">
            <span className="eyebrow" style={{ marginBottom: 6 }}>
              Category
            </span>
            <button type="button" aria-pressed={cat === 'all'} onClick={() => setCat('all')} style={railStyle(cat === 'all')}>
              <span>All categories</span>
              <span style={{ fontSize: 13, opacity: 0.75 }} />
            </button>
            {BROWSE_CATEGORIES.map((c) => {
              const n = roles.filter((r) => categoryOf(r) === c).length;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={cat === c}
                  disabled={n === 0}
                  onClick={() => setCat(c)}
                  style={railStyle(cat === c, n === 0)}
                >
                  <span>{c}</span>
                  <span style={{ fontSize: 13, opacity: 0.75 }}>{n || ''}</span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} role="group" aria-label="Work mode">
            <span className="eyebrow" style={{ marginBottom: 6 }}>
              Work mode
            </span>
            {MODES.map((m) => (
              <button key={m.k} type="button" aria-pressed={mode === m.k} onClick={() => setMode(m.k)} style={railStyle(mode === m.k)}>
                {m.l}
              </button>
            ))}
          </div>
        </aside>

        <div style={{ flex: '1 1 560px', minWidth: 0 }}>
          {q.isLoading ? (
            <p style={{ fontSize: 18, color: 'var(--ink-soft)' }}>Loading open roles…</p>
          ) : q.isError ? (
            <p role="alert" style={{ fontSize: 18, color: 'var(--ink-soft)' }}>
              We couldn’t load roles. {q.error instanceof Error ? q.error.message : 'Please try again in a moment.'}
            </p>
          ) : (
            <p style={{ fontSize: 18, color: 'var(--ink-soft)' }}>
              <b style={{ fontFamily: 'var(--font-display)', color: 'var(--ink)' }}>
                {shown.length} open role{shown.length === 1 ? '' : 's'}
              </b>
              : {atArtpark} on the ARTPARK team, {shown.length - atArtpark} at startups building at ARTPARK.
            </p>
          )}
          {GROUPS.map((g) => {
            const jobs = shown.filter((r) => orgOf(r) === g.key);
            if (jobs.length === 0) return null;
            return (
              <section key={g.key} className="job-group" data-group={g.key}>
                <div style={{ marginTop: 40, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span className="eyebrow">{g.eyebrow}</span>
                  <h2 style={{ fontSize: 26 }}>{g.h}</h2>
                  <p style={{ fontSize: 15, lineHeight: 1.65, color: 'var(--ink-soft)', maxWidth: 640 }}>{g.sub}</p>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', gap: 16, marginTop: 24 }}>
                  {jobs.map((r) => (
                    <RoleCard key={r.id} role={r} atArtpark={g.key === 'artpark'} />
                  ))}
                </div>
              </section>
            );
          })}
          {!q.isLoading && !q.isError && shown.length === 0 && (
            <div style={{ border: '1px solid var(--line)', padding: 28, marginTop: 8, fontSize: 15, color: 'var(--ink-soft)' }}>
              No roles listed for this filter yet.
            </div>
          )}
          <div
            style={{
              marginTop: 40,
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
              <h2 style={{ fontSize: 26 }}>Don't see your role?</h2>
              <p style={{ marginTop: 8, fontSize: 15, lineHeight: 1.65, color: 'var(--ink-soft)' }}>
                Send a short note on the problem you'd like to work on and why.
              </p>
            </div>
            <a className="btn btn-primary" href="https://www.artpark.in/contact">
              Write to us <span className="arrow">→</span>
            </a>
          </div>
        </div>
      </div>
    </SiteChrome>
  );
}

const posted = (iso: string | null | undefined): string =>
  iso
    ? 'Posted ' +
      new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';

/* A role card exactly as the design's: employer mark and line, title, summary, facts, tags and the
   posting date over a rule, then "View role". */
function RoleCard({ role, atArtpark }: { role: PublicRole; atArtpark: boolean }): JSX.Element {
  const tags = tagsOf(role);
  return (
    <article
      style={{ border: '1px solid var(--line)', padding: 28, display: 'flex', flexDirection: 'column', gap: 14, borderRadius: 2 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <span
          style={{
            width: 44,
            height: 44,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--paper-soft)',
            color: 'var(--artblue)',
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: 15,
            borderRadius: 2,
          }}
        >
          {atArtpark ? (
            <img
              src={`${import.meta.env.BASE_URL}site/brand/artpark-logo.png`}
              alt=""
              style={{ width: 30, height: 30, objectFit: 'cover', objectPosition: 'left center' }}
            />
          ) : (
            'TIR'
          )}
        </span>
        <div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--artblue)' }}>
            {atArtpark ? 'ARTPARK' : role.tirEntity}
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-dim)' }}>
            {atArtpark ? 'Internal hiring' : 'TIR startup · hiring via ARTPARK'}
          </div>
        </div>
      </div>
      <h2 style={{ fontSize: 22, lineHeight: 1.2 }}>{role.title}</h2>
      {role.jd?.summary && (
        <p style={{ fontSize: 15, lineHeight: 1.6, color: 'var(--ink-soft)' }}>{role.jd.summary}</p>
      )}
      <div style={{ fontSize: 14, color: 'var(--ink-soft)' }}>
        {[role.location, jobTypeLabel(role), workModeLabel(role)].filter(Boolean).join(' · ')}
      </div>
      <div
        style={{
          marginTop: 'auto',
          paddingTop: 14,
          borderTop: '1px solid var(--line)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {tags.map((t, i) => (
            <span
              key={i}
              style={{
                fontSize: 12.5,
                padding: '4px 10px',
                border: '1px solid var(--line-strong)',
                background: 'var(--paper-soft)',
                color: 'var(--artblue)',
                borderRadius: 2,
              }}
            >
              {t}
            </span>
          ))}
        </div>
        <span style={{ fontSize: 13, color: 'var(--ink-dim)' }}>{posted(role.postedAt)}</span>
      </div>
      <Link
        to={`/roles/${role.id}`}
        style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, textDecoration: 'none' }}
      >
        View role →
      </Link>
    </article>
  );
}
