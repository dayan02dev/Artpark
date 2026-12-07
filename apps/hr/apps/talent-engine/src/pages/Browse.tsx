import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PublicRole, WorkMode, FitBreakdown } from '@artpark/shared-types';
import { I_Search } from '../components/icons';
import { JobCard } from '../components/JobCard';
import { usePublicRoles } from '../lib/rolesQueries';
import { useAuth } from '../auth/AuthContext';
import { useMyProfile, useMatchedRoles } from '../lib/candidateQueries';
import { BROWSE_CATEGORIES, categoryOf, tagsOf, type BrowseCategory } from '../lib/roleView';

/* Ported from the v8 prototype Browse (ARTPARK_Talent_Engine_Demo_v8.html, lines 883–1039). v1 is
   the ARTPARK track only, so the v8 track tab strip is dropped. Category (an external-facing facet)
   is derived from the WTW jobFamily via roleView; work-mode + search are client-side.

   Two modes (2.B.3): a signed-in candidate with a LIVE profile sees /roles/matched — FIT-sorted, each
   card showing its score + "why this matches you" reasons. Everyone else (anonymous, or a not-yet-live
   candidate) sees the plain public /public/roles list. The list + order + reasons come from the API. */

type ModeFilter = 'all' | WorkMode;

const MODE_OPTIONS: { k: ModeFilter; l: string }[] = [
  { k: 'all', l: 'All' },
  { k: 'hybrid', l: 'Hybrid' },
  { k: 'on_site', l: 'On-site' },
  { k: 'remote_india', l: 'Remote (India)' },
];

export function Browse(): JSX.Element {
  const navigate = useNavigate();
  const { isSignedIn } = useAuth();
  const profileQ = useMyProfile(isSignedIn);
  const isLive = profileQ.data?.status === 'live';

  const publicQ = usePublicRoles();
  const matchedQ = useMatchedRoles(isSignedIn && isLive);

  // Matched mode when the caller has a live profile; otherwise the public list. `fitByRole` carries
  // the per-role breakdown so each card can render its score + reasons (empty in public mode).
  const matched = isLive;
  const { roles, fitByRole, isLoading, isError, error } = useMemo(() => {
    if (matched) {
      const items = matchedQ.data ?? [];
      const fitMap = new Map<string, FitBreakdown>(items.map((r) => [r.id, r.fit]));
      return {
        roles: items,
        fitByRole: fitMap,
        isLoading: matchedQ.isLoading,
        isError: matchedQ.isError,
        error: matchedQ.error,
      };
    }
    return {
      roles: publicQ.data?.items ?? [],
      fitByRole: new Map<string, FitBreakdown>(),
      isLoading: publicQ.isLoading,
      isError: publicQ.isError,
      error: publicQ.error,
    };
  }, [
    matched,
    matchedQ.data,
    matchedQ.isLoading,
    matchedQ.isError,
    matchedQ.error,
    publicQ.data,
    publicQ.isLoading,
    publicQ.isError,
    publicQ.error,
  ]);

  const [filterCategory, setFilterCategory] = useState<'all' | BrowseCategory>('all');
  const [filterMode, setFilterMode] = useState<ModeFilter>('all');
  const [searchQ, setSearchQ] = useState('');

  const categoriesPresent = useMemo(() => new Set(roles.map((r) => categoryOf(r))), [roles]);

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return roles.filter((r: PublicRole) => {
      if (filterCategory !== 'all' && categoryOf(r) !== filterCategory) return false;
      if (filterMode !== 'all' && r.workMode !== filterMode) return false;
      if (q) {
        const haystack = [r.title, r.team ?? '', r.jd?.summary ?? '', ...tagsOf(r)]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [roles, filterCategory, filterMode, searchQ]);

  return (
    <div>
      {/* Title row */}
      <section className="border-b" style={{ borderColor: 'var(--border-soft)' }}>
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-10 lg:pt-14 pb-8 lg:pb-10">
          <div
            className="text-[13px] font-semibold tracking-[0.2em] mb-3"
            style={{ color: 'var(--art-blue)' }}
          >
            {matched ? 'RECOMMENDED FOR YOU' : 'BROWSE OPEN ROLES'}
          </div>
          <h1
            className="font-display text-[30px] sm:text-[44px]"
            style={{ color: 'var(--art-black)' }}
          >
            {matched ? 'Roles for you.' : 'Work at ARTPARK.'}
          </h1>
          <p className="mt-3 text-[15px] max-w-[700px]" style={{ color: 'var(--text-muted)' }}>
            {matched
              ? 'Open roles across the ARTPARK ecosystem, picked for your profile.'
              : 'Roles on the ARTPARK team — building AI & robotics for real Indian industry contexts.'}
          </p>
        </div>
      </section>

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 flex flex-col lg:flex-row gap-6 lg:gap-10">
        {/* Filter sidebar — full width on mobile, a rail on desktop. */}
        <aside className="w-full lg:w-[240px] shrink-0">
          <div className="mb-8">
            <div
              className="text-[11px] font-bold tracking-[0.2em] mb-2"
              style={{ color: 'var(--text-muted)' }}
            >
              SEARCH
            </div>
            <div className="relative">
              <I_Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-soft)' }}
              />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Title, skill, team..."
                aria-label="Search roles"
                className="w-full pl-9 pr-3 py-2.5 text-[13px] border rounded-md"
                style={{ borderColor: 'var(--border)' }}
              />
            </div>
          </div>

          <div className="mb-8">
            <div
              className="text-[11px] font-bold tracking-[0.2em] mb-3"
              style={{ color: 'var(--text-muted)' }}
            >
              CATEGORY
            </div>
            <div className="space-y-1">
              <button
                onClick={() => setFilterCategory('all')}
                className="w-full text-left px-3 py-2 rounded text-[13px] transition"
                style={{
                  background: filterCategory === 'all' ? 'var(--art-blue)' : 'transparent',
                  color: filterCategory === 'all' ? 'white' : 'var(--text)',
                }}
              >
                All categories
              </button>
              {BROWSE_CATEGORIES.map((cat) => {
                const hasRoles = categoriesPresent.has(cat);
                const count = roles.filter((r) => categoryOf(r) === cat).length;
                const selected = filterCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => hasRoles && setFilterCategory(cat)}
                    disabled={!hasRoles}
                    className={`w-full text-left px-3 py-2 rounded text-[13px] transition flex items-center justify-between gap-2 ${
                      !hasRoles ? 'cursor-not-allowed' : ''
                    }`}
                    style={{
                      background: selected ? 'var(--art-blue)' : 'transparent',
                      color: selected ? 'white' : hasRoles ? 'var(--text)' : 'var(--text-soft)',
                      opacity: hasRoles ? 1 : 0.55,
                    }}
                  >
                    <span className="flex-1">{cat}</span>
                    {hasRoles && <span className="text-[11px] opacity-70 shrink-0">{count}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div
              className="text-[11px] font-bold tracking-[0.2em] mb-3"
              style={{ color: 'var(--text-muted)' }}
            >
              WORK MODE
            </div>
            <div className="space-y-1">
              {MODE_OPTIONS.map((o) => (
                <button
                  key={o.k}
                  onClick={() => setFilterMode(o.k)}
                  className="w-full text-left px-3 py-2 rounded text-[13px] transition"
                  style={{
                    background: filterMode === o.k ? 'var(--art-blue)' : 'transparent',
                    color: filterMode === o.k ? 'white' : 'var(--text)',
                  }}
                >
                  {o.l}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Results grid */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between mb-6">
            <div className="text-[14px]">
              <span className="font-semibold">
                {filtered.length} role{filtered.length !== 1 ? 's' : ''}
              </span>
              <span className="ml-2" style={{ color: 'var(--text-muted)' }}>
                at ARTPARK
              </span>
            </div>
          </div>

          {isLoading ? (
            <div
              className="bg-white rounded-xl border p-16 text-center text-[14px]"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Loading open roles…
            </div>
          ) : isError ? (
            <div
              className="bg-white rounded-xl border p-16 text-center"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
                We couldn&apos;t load roles.
              </div>
              <p className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
                {error instanceof Error ? error.message : 'Please try again in a moment.'}
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div
              className="bg-white rounded-xl border p-16 text-center"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
                No roles match these filters.
              </div>
              <p className="text-[14px] mb-6" style={{ color: 'var(--text-muted)' }}>
                Try clearing one filter — or create a profile and we&apos;ll email you when
                something new fits.
              </p>
              <button
                onClick={() => navigate('/signin')}
                className="text-[14px] font-semibold"
                style={{ color: 'var(--art-blue)' }}
              >
                Create profile →
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filtered.map((role) => (
                <JobCard
                  key={role.id}
                  role={role}
                  onClick={() => navigate(`/roles/${role.id}`)}
                  fit={fitByRole.get(role.id)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
