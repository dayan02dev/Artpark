/**
 * Dashboard — ported from the v8 hiring `Dashboard`, HR/v1 scope.
 *
 * v1-scope decision: v8's 5 stat cards + 3 drilldown columns include interview-dependent tiles
 * (Ongoing Interviews, Time-to-Hire's interviews link, the "Interviews & Feedback" column) that
 * are v1.1 (deferred) — and the contract's `DashboardStats` only returns
 * jobsLive/totalApplications/matchedApplications/medianTimeToHireDays. So we render the v1-backed
 * tiles only (4 cards) and 2 drilldown columns (Jobs Posted, Matched Applications), rebalancing the
 * grid. Counts come straight from the API (invariant #3: the UI renders what the API returns).
 */
import { useAuth } from '../auth/authContext.js';
import type { View } from '../navigation.js';
import { useDashboardStats, useRoles } from '../hooks/useRoles.js';
import { Layout } from '../components/layout/Layout.js';
import {
  I_Briefcase,
  I_FileText,
  I_Sparkles,
  I_TrendUp,
  I_ChevR,
  type IconProps,
} from '../ui/index.js';
import type { ComponentType } from 'react';

interface DashboardProps {
  onNav: (view: View) => void;
}

interface StatCard {
  label: string;
  value: string | number;
  icon: ComponentType<IconProps>;
  color: string;
  nav: View;
  sub?: string;
}

export function Dashboard({ onNav }: DashboardProps) {
  const { user } = useAuth();
  const statsQ = useDashboardStats();
  const rolesQ = useRoles();

  const stats = statsQ.data;
  const roles = rolesQ.data ?? [];
  const recentJobs = roles.slice(0, 5);
  const isLoading = statsQ.isLoading || rolesQ.isLoading;
  const isError = statsQ.isError || rolesQ.isError;

  // A TIR runs a focused portal — the "Matched Applications" and "Time to Hire" tiles are hidden for
  // them (per the TIR dashboard spec); HR keeps the full set.
  const isTir = user?.persona === 'hiring_manager';
  const statCards: StatCard[] = [
    {
      label: 'Total Jobs Posted',
      value: stats?.jobsLive ?? 0,
      icon: I_Briefcase,
      color: 'var(--art-blue)',
      nav: 'roles',
    },
    {
      label: 'Total Applications',
      value: stats?.totalApplications ?? 0,
      icon: I_FileText,
      color: 'var(--art-green)',
      nav: 'applications',
    },
    ...(isTir
      ? []
      : [
          {
            label: 'Matched Applications',
            value: stats?.matchedApplications ?? 0,
            icon: I_Sparkles,
            color: 'var(--art-amber)',
            nav: 'applications' as const,
            sub: '≥70 score',
          },
          {
            label: 'Time to Hire (TTH)',
            value: stats?.medianTimeToHireDays != null ? `${stats.medianTimeToHireDays}d` : '—',
            icon: I_TrendUp,
            color: 'var(--art-coral)',
            nav: 'applications' as const,
            sub: 'median, last 90 days',
          },
        ]),
  ];

  return (
    <Layout
      view="dashboard"
      onNav={onNav}
      title={`Welcome back, ${user?.name ?? ''}.`}
      breadcrumb="Dashboard"
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px]">
        {isError ? (
          <div
            className="bg-white border rounded-xl p-8 text-center"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="font-display text-[16px] mb-1" style={{ color: 'var(--art-black)' }}>
              Couldn’t load your dashboard.
            </div>
            <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Please try again in a moment.
            </div>
          </div>
        ) : (
          <>
            {/* Stats row — 4 v1-backed metric cards (interview tile dropped for v1) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
              {statCards.map((s) => {
                const SIcon = s.icon;
                return (
                  <button
                    key={s.label}
                    onClick={() => onNav(s.nav)}
                    className="bg-white border rounded-xl p-5 text-left hover:-translate-y-0.5 transition cursor-pointer"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-start justify-between mb-3">
                      <div
                        className="w-9 h-9 rounded-lg flex items-center justify-center"
                        style={{ background: `${s.color}15`, color: s.color }}
                      >
                        <SIcon size={18} stroke={1.8} />
                      </div>
                      <I_ChevR size={14} style={{ color: 'var(--text-soft)' }} />
                    </div>
                    <div
                      className="text-[28px] font-display leading-tight"
                      style={{ color: 'var(--art-black)' }}
                    >
                      {isLoading ? '—' : s.value}
                    </div>
                    <div
                      className="text-[12px] mt-0.5 font-semibold"
                      style={{ color: 'var(--text)' }}
                    >
                      {s.label}
                    </div>
                    {s.sub && (
                      <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-soft)' }}>
                        {s.sub}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* CS3: HR no longer authors JDs (that's the hiring manager) — the "Post a role" CTA is gone. */}

            {/* Drilldown columns — Jobs Posted + (HR only) Matched Applications. A TIR sees only the
                Jobs Posted column (Matched is hidden for TIRs), so the grid collapses to one column. */}
            <div className={`grid ${isTir ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'} gap-5`}>
              {/* Column 1 — Jobs Posted */}
              <div
                className="bg-white border rounded-xl flex flex-col"
                style={{ borderColor: 'var(--border)' }}
              >
                <div
                  className="px-5 py-4 border-b flex items-center justify-between"
                  style={{ borderColor: 'var(--border-soft)' }}
                >
                  <div className="flex items-center gap-2">
                    <I_Briefcase size={15} style={{ color: 'var(--art-blue)' }} />
                    <h2 className="font-display text-[15px]" style={{ color: 'var(--art-black)' }}>
                      Jobs Posted
                    </h2>
                  </div>
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      onNav('roles');
                    }}
                    className="text-[11.5px] font-semibold flex items-center gap-0.5"
                    style={{ color: 'var(--art-blue)' }}
                  >
                    View all <I_ChevR size={11} />
                  </a>
                </div>
                <div className="flex-1">
                  {isLoading ? (
                    <div className="px-5 py-8 text-[13px]" style={{ color: 'var(--text-soft)' }}>
                      Loading…
                    </div>
                  ) : recentJobs.length === 0 ? (
                    <div className="px-5 py-8 text-[13px]" style={{ color: 'var(--text-soft)' }}>
                      No roles yet — post your first role.
                    </div>
                  ) : (
                    recentJobs.map((r, i) => (
                      <div
                        key={r.id}
                        onClick={() => onNav('roles')}
                        className={`px-5 py-3 hover:bg-gray-50 cursor-pointer ${i < recentJobs.length - 1 ? 'border-b' : ''}`}
                        style={{ borderColor: 'var(--border-soft)' }}
                      >
                        <div
                          className="text-[13px] font-semibold leading-tight line-clamp-1 mb-1"
                          style={{ color: 'var(--text)' }}
                        >
                          {r.title}
                        </div>
                        <div
                          className="flex items-center gap-2 text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <span>{r.team ?? '—'}</span>
                          <span>·</span>
                          <span>{r.applicationsCount ?? 0} apps</span>
                          <span>·</span>
                          <span className="flex items-center gap-0.5">
                            <I_Sparkles size={10} style={{ color: 'var(--art-amber)' }} />{' '}
                            {r.matchesCount ?? 0}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Column 2 — Matched Applications (HR only; hidden for TIRs). */}
              {!isTir && (
                <div
                  className="bg-white border rounded-xl flex flex-col"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div
                    className="px-5 py-4 border-b flex items-center justify-between"
                    style={{ borderColor: 'var(--border-soft)' }}
                  >
                    <div className="flex items-center gap-2">
                      <I_Sparkles size={15} style={{ color: 'var(--art-amber)' }} />
                      <h2
                        className="font-display text-[15px]"
                        style={{ color: 'var(--art-black)' }}
                      >
                        Matched Applications
                      </h2>
                    </div>
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        onNav('applications');
                      }}
                      className="text-[11.5px] font-semibold flex items-center gap-0.5"
                      style={{ color: 'var(--art-blue)' }}
                    >
                      View all <I_ChevR size={11} />
                    </a>
                  </div>
                  <div className="flex-1">
                    {isLoading ? (
                      <div className="px-5 py-8 text-[13px]" style={{ color: 'var(--text-soft)' }}>
                        Loading…
                      </div>
                    ) : (
                      [...roles]
                        .sort((a, b) => (b.matchesCount ?? 0) - (a.matchesCount ?? 0))
                        .slice(0, 5)
                        .map((r, i, arr) => (
                          <div
                            key={r.id}
                            onClick={() => onNav('applications')}
                            className={`px-5 py-3 hover:bg-gray-50 cursor-pointer ${i < arr.length - 1 ? 'border-b' : ''} flex items-center gap-3`}
                            style={{ borderColor: 'var(--border-soft)' }}
                          >
                            <div className="flex-1 min-w-0">
                              <div
                                className="text-[12.5px] font-semibold leading-tight line-clamp-1"
                                style={{ color: 'var(--text)' }}
                              >
                                {r.title}
                              </div>
                              <div
                                className="text-[11px] truncate"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {r.applicationsCount ?? 0} applications
                              </div>
                            </div>
                            <div
                              className="font-display text-[14px] leading-none shrink-0"
                              style={{ color: 'var(--art-amber)' }}
                            >
                              {r.matchesCount ?? 0}
                            </div>
                          </div>
                        ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
