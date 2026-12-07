/**
 * ApplicationsReceived (CS2.6) — the HR GLOBAL applications view: every application across every role,
 * FIT-ranked, grouped by role. Each role group has a header (title + live/paused status badge + count);
 * within a group the applications keep the server's FIT ranking (same ApplicationCard as the role-level
 * list — score/Matched chip/profile-incomplete flag, invariant #3). Clicking a candidate opens the same
 * CandidateModal. A role-filter + status-filter narrow the list; the flat total drives the sidebar badge
 * (both read the same `/applications` source, so they always agree).
 */
import { useMemo, useState } from 'react';
import type { ApplicationWithCandidate, ApplicationStatus, Role } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useAllApplications } from '../hooks/useApplications.js';
import { useRoles } from '../hooks/useRoles.js';
import { ApplicationCard } from '../components/applications/ApplicationCard.js';
import { StatusBadge } from '../ui/index.js';

interface ApplicationsReceivedProps {
  onNav: (view: View) => void;
  onOpenCandidate: (application: ApplicationWithCandidate) => void;
}

const STATUS_FILTERS: { value: '' | ApplicationStatus; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'new', label: 'New' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'hired', label: 'Hired' },
  { value: 'rejected', label: 'Rejected' },
];

export function ApplicationsReceived({ onNav, onOpenCandidate }: ApplicationsReceivedProps) {
  const [roleId, setRoleId] = useState<string>('');
  const [status, setStatus] = useState<'' | ApplicationStatus>('');

  const rolesQ = useRoles();
  const appsQ = useAllApplications({
    ...(roleId ? { roleId } : {}),
    ...(status ? { status } : {}),
  });

  const roleById = useMemo(() => new Map((rolesQ.data ?? []).map((r) => [r.id, r])), [rolesQ.data]);

  // Group the flat (already FIT-ranked) list by role, preserving each group's ranking. Groups are
  // ordered by their best (first) application's rank, so the strongest-candidate roles surface first.
  const groups = useMemo(() => {
    const byRole = new Map<string, ApplicationWithCandidate[]>();
    for (const a of appsQ.data?.items ?? []) {
      const arr = byRole.get(a.roleId) ?? [];
      arr.push(a);
      byRole.set(a.roleId, arr);
    }
    return [...byRole.entries()].map(([rid, items]) => ({
      roleId: rid,
      role: roleById.get(rid),
      items,
    }));
  }, [appsQ.data, roleById]);

  const total = appsQ.data?.total ?? 0;

  return (
    <Layout view="applications" onNav={onNav} title="Applications Received">
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1100px]">
        {/* filters */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <FilterSelect
            label="Role"
            value={roleId}
            onChange={setRoleId}
            options={[
              { value: '', label: 'All roles' },
              ...(rolesQ.data ?? []).map((r) => ({ value: r.id, label: r.title })),
            ]}
          />
          <FilterSelect
            label="Status"
            value={status}
            onChange={(v) => setStatus(v as '' | ApplicationStatus)}
            options={STATUS_FILTERS}
          />
          <div className="text-[12.5px] ml-auto" style={{ color: 'var(--text-muted)' }}>
            {total} application{total === 1 ? '' : 's'}
          </div>
        </div>

        {appsQ.isLoading ? (
          <Panel text="Loading applications…" />
        ) : appsQ.isError ? (
          <Panel text="Couldn’t load applications. Please try again." />
        ) : groups.length === 0 ? (
          <Panel
            text={
              roleId || status
                ? 'No applications match these filters.'
                : 'No applications received yet.'
            }
          />
        ) : (
          <div className="space-y-8">
            {groups.map((g) => (
              <section key={g.roleId} aria-label={g.role?.title ?? g.roleId}>
                <RoleGroupHeader role={g.role} roleId={g.roleId} count={g.items.length} />
                <div className="space-y-3">
                  {g.items.map((a) => (
                    <ApplicationCard key={a.id} application={a} onOpen={onOpenCandidate} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}

function RoleGroupHeader({
  role,
  roleId,
  count,
}: {
  role: Role | undefined;
  roleId: string;
  count: number;
}) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <h2 className="font-display text-[18px]" style={{ color: 'var(--art-black)' }}>
        {role?.title ?? roleId}
      </h2>
      {role && <StatusBadge status={role.status} />}
      <span
        className="px-2 py-0.5 rounded-full text-[11.5px] font-semibold"
        style={{ background: 'var(--bg-soft)', color: 'var(--text-muted)' }}
      >
        {count} application{count === 1 ? '' : 's'}
      </span>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="border rounded-md px-2.5 py-1.5 text-[13px]"
        style={{ borderColor: 'var(--border-strong)', color: 'var(--text)' }}
        aria-label={`Filter by ${label.toLowerCase()}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Panel({ text }: { text: string }) {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center text-[13px]"
      style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
    >
      {text}
    </div>
  );
}
