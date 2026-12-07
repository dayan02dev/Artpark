/**
 * HiringManagerPortal (CS3.2) — the hiring manager's home. Two views:
 *   • My Roles — every role, with its approval status (the HM authored + submitted these); click for
 *     the approval-status detail (CS3.4 enriches this).
 *   • Post a Role — the full authoring experience (AI "Draft with AI" prompt + structured JD form +
 *     submit-to-finance), reusing the shared PostRole component with the HM shell as its chrome.
 * Loading / empty / error states throughout.
 */
import { useState } from 'react';
import type { Role } from '@artpark/shared-types';
import { useRoles } from '../../hooks/useRoles.js';
import { PostRole } from '../PostRole.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { I_Plus, I_Briefcase } from '../../ui/index.js';
import { workModeLabel, experienceLabel } from '../../ui/labels.js';
import { HiringManagerShell, type HmView } from './HiringManagerShell.js';

interface HiringManagerPortalProps {
  onSignOut: () => void;
}

export function HiringManagerPortal({ onSignOut }: HiringManagerPortalProps) {
  const [view, setView] = useState<HmView>('roles');

  if (view === 'post') {
    // Reuse the shared PostRole authoring screen, wrapped in the HM shell.
    return (
      <PostRole
        onNav={() => setView('roles')}
        onSubmitted={() => setView('roles')}
        renderChrome={({ title, breadcrumb, action, children }) => (
          <HiringManagerShell
            active="post"
            onNav={(v) => setView(v)}
            onSignOut={onSignOut}
            title={title}
            breadcrumb={breadcrumb}
            action={action}
          >
            {children}
          </HiringManagerShell>
        )}
      />
    );
  }

  return (
    <HiringManagerShell
      active="roles"
      onNav={(v) => setView(v)}
      onSignOut={onSignOut}
      title="My Roles"
      breadcrumb="Hiring Manager"
      action={
        <button className="btn btn-primary btn-sm" onClick={() => setView('post')}>
          <I_Plus size={14} /> Post a role
        </button>
      }
    >
      <MyRoles onPost={() => setView('post')} />
    </HiringManagerShell>
  );
}

function MyRoles({ onPost }: { onPost: () => void }) {
  const roles = useRoles();

  if (roles.isLoading) {
    return (
      <div className="p-8 max-w-[900px] space-y-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="bg-white border rounded-xl p-5 animate-pulse"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="h-4 w-1/3 rounded mb-3" style={{ background: 'var(--bg-soft)' }} />
            <div className="h-3 w-2/3 rounded" style={{ background: 'var(--bg-soft)' }} />
          </div>
        ))}
      </div>
    );
  }
  if (roles.isError) {
    return (
      <div className="p-8 max-w-[900px]">
        <div
          className="bg-white border rounded-xl p-8 text-center"
          style={{ borderColor: 'var(--tone-red-border)' }}
          role="alert"
        >
          <div
            className="font-display text-[15px] font-semibold"
            style={{ color: 'var(--tone-red-text)' }}
          >
            Couldn’t load your roles
          </div>
          <button className="btn btn-ghost btn-sm mt-3" onClick={() => void roles.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const items = roles.data ?? [];
  if (items.length === 0) {
    return (
      <div className="p-8 max-w-[900px]">
        <div
          className="bg-white border rounded-xl p-12 text-center"
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className="w-11 h-11 rounded-full mx-auto mb-3 flex items-center justify-center"
            style={{ background: 'var(--bg-soft)', color: 'var(--text-soft)' }}
          >
            <I_Briefcase size={22} />
          </div>
          <div className="font-display text-[16px] mb-1" style={{ color: 'var(--art-black)' }}>
            No roles yet
          </div>
          <p className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
            Draft your first role — with AI or from scratch — and publish it to the ARTPARK careers
            portal.
          </p>
          <button className="btn btn-primary btn-sm" onClick={onPost}>
            <I_Plus size={14} /> Post a role
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-[900px]">
      <div className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
        <span className="font-semibold" style={{ color: 'var(--text)' }}>
          {items.length}
        </span>{' '}
        {items.length === 1 ? 'role' : 'roles'}
      </div>
      <div className="space-y-3">
        {items.map((role) => (
          <RoleRow key={role.id} role={role} />
        ))}
      </div>
    </div>
  );
}

function RoleRow({ role }: { role: Role }) {
  const returned = role.latestApproval?.decision === 'changes_requested' && role.status === 'draft';
  return (
    <div className="bg-white border rounded-xl p-5" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <h3 className="font-display text-[15px] font-semibold" style={{ color: 'var(--text)' }}>
          {role.title}
        </h3>
        <StatusBadge status={role.status} />
        {returned && (
          <span className="text-[11px]" style={{ color: 'var(--tone-red-text)' }}>
            · changes requested
          </span>
        )}
      </div>
      <div className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
        {role.team ? `${role.team} · ` : ''}
        {role.location ?? 'Bangalore'} · {workModeLabel(role.workMode)} ·{' '}
        {experienceLabel(role.experience)}
      </div>
      {returned && role.latestApproval?.financeComments && (
        <div
          className="mt-3 text-[12.5px] px-3 py-2 rounded-md"
          style={{
            background: 'var(--tone-red-bg)',
            color: 'var(--tone-red-text)',
            border: '1px solid var(--tone-red-border)',
          }}
        >
          Note: {role.latestApproval.financeComments}
        </div>
      )}
      {role.status === 'approved' && (
        <div className="mt-2 text-[12px]" style={{ color: 'var(--text-soft)' }}>
          Approved — HR now owns the JD edits and publishing.
        </div>
      )}
    </div>
  );
}
