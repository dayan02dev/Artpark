/**
 * CandidatePool (2.C.3) — the HR "browse all candidates" screen, ported from the v8 CandidatePool.
 *
 * v8 parity: the intro banner, the left Job Family filter rail, and the two-column candidate grid
 * with avatar/name/tagline/location/experience/skill-chips cards. Extended to the real product: a
 * free-text search box (name/skills/tagline) and a search-status filter, both driven by the API.
 *
 * Every candidate shown is what `GET /candidates` returns — the server applies hide-from (invariant
 * #6) and ALL filters, so the UI never re-filters for correctness (it's the API's job to decide who is
 * visible). Clicking a card opens the shared CandidateModal in read-only pool mode (no role in scope →
 * no FIT/decision). Job-family counts come from a families-only fetch so the rail totals are honest.
 */
import { useState } from 'react';
import type { CandidateSummary, JobFamily, SearchStatus } from '@artpark/shared-types';
import { ALL_JOB_FAMILIES } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useCandidatePool } from '../hooks/useCandidatePool.js';
import { I_Users, I_Search } from '../ui/index.js';

interface CandidatePoolProps {
  onNav: (view: View) => void;
  onOpenCandidate: (candidate: CandidateSummary) => void;
}

const STATUS_OPTIONS: readonly { value: SearchStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'Any status' },
  { value: 'active', label: 'Actively looking' },
  { value: 'open', label: 'Open to offers' },
  { value: 'exploring', label: 'Just exploring' },
];

export function CandidatePool({ onNav, onOpenCandidate }: CandidatePoolProps) {
  const [q, setQ] = useState('');
  const [family, setFamily] = useState<JobFamily | 'all'>('all');
  const [status, setStatus] = useState<SearchStatus | 'all'>('all');

  // The filtered page HR sees. A generous page size (v1 pool is small) so the grid isn't paginated.
  const poolQ = useCandidatePool({
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(family !== 'all' ? { jobFamily: family } : {}),
    ...(status !== 'all' ? { searchStatus: status } : {}),
    limit: 100,
  });

  // The unfiltered pool backs the rail's per-family counts + the "all" total (so the counts don't
  // collapse as you filter). Fetched once; the server still applies hide-from.
  const allQ = useCandidatePool({ limit: 100 });
  const allCandidates = allQ.data?.items ?? [];
  const totalAll = allQ.data?.total ?? 0;

  const familyCount = (f: JobFamily) =>
    allCandidates.filter((c) => c.jobFamilies?.includes(f)).length;

  const items = poolQ.data?.items ?? [];
  const total = poolQ.data?.total ?? 0;

  return (
    <Layout
      view="candidates"
      onNav={onNav}
      title="Candidate Pool"
      breadcrumb="Dashboard / Candidate Pool"
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1280px]">
        <div
          className="border rounded-lg p-4 mb-6 text-[13px] flex items-start gap-3"
          style={{ background: 'var(--bg-tint)', borderColor: 'var(--border-strong)' }}
        >
          <I_Users size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--art-blue)' }} />
          <div style={{ color: 'var(--text)' }}>
            <strong style={{ color: 'var(--art-blue)' }}>Search the talent pool:</strong> Browse{' '}
            {totalAll} live {totalAll === 1 ? 'profile' : 'profiles'}. Filter by job family or
            search status, or search by name, skill or tagline. Click any candidate to see their
            profile.
          </div>
        </div>

        {/* search + status controls */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <div className="relative flex-1 min-w-[240px]">
            <I_Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-soft)' }}
            />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name, skill, or tagline…"
              aria-label="Search candidates"
              className="w-full pl-9 pr-3 py-2 rounded text-[13.5px] border"
              style={{ borderColor: 'var(--border-strong)', background: 'white' }}
            />
          </div>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as SearchStatus | 'all')}
            aria-label="Filter by search status"
            className="py-2 px-3 rounded text-[13.5px] border"
            style={{ borderColor: 'var(--border-strong)', background: 'white' }}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col lg:flex-row gap-6">
          {/* Job family filter rail — full width on mobile, a fixed rail on desktop. */}
          <aside className="w-full lg:w-[240px] shrink-0">
            <div
              className="text-[11px] font-bold tracking-[0.2em] mb-3"
              style={{ color: 'var(--text-muted)' }}
            >
              JOB FAMILY
            </div>
            <FamilyButton
              label={`All families · ${totalAll}`}
              selected={family === 'all'}
              onClick={() => setFamily('all')}
            />
            {ALL_JOB_FAMILIES.map((f) => {
              const count = familyCount(f);
              return (
                <FamilyButton
                  key={f}
                  label={f}
                  count={count}
                  selected={family === f}
                  disabled={count === 0}
                  onClick={() => count > 0 && setFamily(f)}
                />
              );
            })}
          </aside>

          {/* Candidate grid */}
          <div className="flex-1 min-w-0">
            <div className="mb-4 text-[14px]">
              <span className="font-semibold" style={{ color: 'var(--text)' }}>
                {total} {total === 1 ? 'candidate' : 'candidates'}
              </span>
              {family !== 'all' && (
                <span className="ml-2" style={{ color: 'var(--text-muted)' }}>
                  in {family}
                </span>
              )}
            </div>

            {poolQ.isError ? (
              <PoolPanel>Couldn’t load the candidate pool. Try again.</PoolPanel>
            ) : poolQ.isLoading ? (
              <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
                Loading candidates…
              </div>
            ) : items.length === 0 ? (
              <PoolPanel>
                No candidates match these filters. Clear the search or pick a different family.
              </PoolPanel>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                {items.map((c) => (
                  <CandidateCard key={c.id} candidate={c} onOpen={() => onOpenCandidate(c)} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}

function FamilyButton({
  label,
  count,
  selected,
  disabled,
  onClick,
}: {
  label: string;
  count?: number;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-full text-left px-3 py-2 rounded text-[12.5px] transition leading-[1.35] flex items-start justify-between gap-2 mb-0.5 ${
        disabled ? 'cursor-not-allowed' : ''
      }`}
      style={{
        background: selected ? 'var(--art-blue)' : 'transparent',
        color: selected ? 'white' : disabled ? 'var(--text-soft)' : 'var(--text)',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      <span className="flex-1">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="text-[11px] opacity-70 shrink-0">{count}</span>
      )}
    </button>
  );
}

function CandidateCard({ candidate, onOpen }: { candidate: CandidateSummary; onOpen: () => void }) {
  const name = candidate.name ?? 'Candidate';
  const initials = candidate.initials ?? name.slice(0, 2).toUpperCase();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="text-left bg-white border rounded-xl p-5 hover:shadow-sm cursor-pointer transition"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="flex items-start gap-3 mb-3">
        <div
          className="w-11 h-11 rounded-full flex items-center justify-center text-white font-semibold text-[13.5px] shrink-0"
          style={{ background: 'var(--art-blue)' }}
        >
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <div className="font-semibold text-[14px]" style={{ color: 'var(--text)' }}>
              {name}
            </div>
            {candidate.searchStatus === 'active' && (
              <span
                className="w-2 h-2 rounded-full"
                style={{ background: 'var(--art-green)' }}
                title="Actively looking"
              />
            )}
          </div>
          {candidate.tagline && (
            <div className="text-[12px] line-clamp-1" style={{ color: 'var(--text-muted)' }}>
              {candidate.tagline}
            </div>
          )}
        </div>
      </div>
      {(candidate.location || candidate.experience) && (
        <div className="text-[11.5px] flex gap-3 mb-2" style={{ color: 'var(--text-soft)' }}>
          {candidate.location && <span>{candidate.location}</span>}
          {candidate.location && candidate.experience && <span>·</span>}
          {candidate.experience && <span>{candidate.experience}</span>}
        </div>
      )}
      {candidate.skills && candidate.skills.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {candidate.skills.slice(0, 4).map((s) => (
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
    </button>
  );
}

function PoolPanel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center text-[13px]"
      style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
    >
      {children}
    </div>
  );
}
