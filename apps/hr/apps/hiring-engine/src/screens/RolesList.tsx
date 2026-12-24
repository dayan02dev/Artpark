/**
 * RolesList (Jobs Posted / MyRoles) — the HR list of roles + the entry point into RoleDetail. As of
 * 3.C.2 it has status filter pills (All / Live / Draft / Paused / Closed, with counts) and per-row
 * lifecycle actions (Pause / Resume / Close) driven by `POST /roles/:id/transition`.
 *
 * Pausing or closing a live role sets its status ≠ `live`; both the public Browse (`/public/roles`)
 * and the candidate matched Browse (`/roles/matched`) filter `status = 'live'` server-side, so a
 * paused/closed role vanishes from both IMMEDIATELY on the next fetch — no extra client work (invariant:
 * the API is the source of truth for what's visible). The mutation invalidates the roles + dashboard
 * queries so this list and the tiles refresh.
 */
import { useEffect, useRef, useState } from 'react';
import type { Role, RoleStatus } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useRoles, useTransitionRole, useDeleteRole } from '../hooks/useRoles.js';
import { StatusBadge, I_Sparkles, I_ChevR, I_Globe } from '../ui/index.js';
import { workModeLabel, experienceLabel } from '../ui/labels.js';
import { careersUrl } from '../lib/apiClient.js';
import { useAuth } from '../auth/authContext.js';
import { ExportApplicantsButton } from '../components/applications/ExportApplicantsButton.js';

interface RolesListProps {
  onNav: (view: View) => void;
  onOpenRole: (roleId: string) => void;
}

type Filter = 'all' | RoleStatus;

const FILTERS: readonly { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'draft', label: 'Draft' },
  { key: 'paused', label: 'Paused' },
  { key: 'closed', label: 'Closed' },
];

export function RolesList({ onNav, onOpenRole }: RolesListProps) {
  // Fetch the full list once (no status query) and filter client-side so the pill counts stay stable.
  const rolesQ = useRoles();
  const { can } = useAuth();
  const roles = rolesQ.data ?? [];
  const [filter, setFilter] = useState<Filter>('all');

  const countFor = (f: Filter) =>
    f === 'all' ? roles.length : roles.filter((r) => r.status === f).length;
  const visible = filter === 'all' ? roles : roles.filter((r) => r.status === filter);

  return (
    <Layout
      view="roles"
      onNav={onNav}
      title="Jobs Posted"
      breadcrumb="Dashboard"
      // CS3: HR no longer authors — the "Post a role" action moved to the hiring manager portal.
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1100px]">
        {/* Status filter pills */}
        <div
          className="flex flex-wrap gap-2 mb-5"
          role="tablist"
          aria-label="Filter roles by status"
        >
          {FILTERS.map((f) => {
            const count = countFor(f.key);
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.key)}
                className="px-3 py-1.5 rounded text-[12.5px] font-semibold border transition"
                style={{
                  background: active ? 'var(--art-blue)' : 'white',
                  color: active ? 'white' : 'var(--text)',
                  borderColor: active ? 'var(--art-blue)' : 'var(--border-strong)',
                }}
              >
                {f.label} · {count}
              </button>
            );
          })}
        </div>

        {rolesQ.isError ? (
          <Panel>
            <div className="font-display text-[16px] mb-1" style={{ color: 'var(--art-black)' }}>
              Couldn’t load roles.
            </div>
          </Panel>
        ) : rolesQ.isLoading ? (
          <div className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
            Loading roles…
          </div>
        ) : roles.length === 0 ? (
          <Panel>
            <div className="font-display text-[16px] mb-1" style={{ color: 'var(--art-black)' }}>
              No roles yet.
            </div>
            <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Post your first role to start receiving FIT-ranked applications.
            </p>
          </Panel>
        ) : visible.length === 0 ? (
          <Panel>
            <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              No {filter} roles.
            </div>
          </Panel>
        ) : (
          <div className="space-y-3">
            {visible.map((r) => (
              <RoleRow
                key={r.id}
                role={r}
                onOpen={() => onOpenRole(r.id)}
                canManage={can('transition_role')}
              />
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}

function RoleRow({
  role,
  onOpen,
  canManage,
}: {
  role: Role;
  onOpen: () => void;
  canManage: boolean;
}) {
  const transition = useTransitionRole();
  const del = useDeleteRole();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // v1 legal transitions (mirror of the server LEGAL_TRANSITIONS): what this row can do next.
  const canPause = role.status === 'live';
  const canResume = role.status === 'paused';
  // Closing is a legal lifecycle move from live/paused/draft. Deleting is always available (any status)
  // to the role's owner — both live under the one "Close" menu button.
  const canClose = role.status === 'live' || role.status === 'paused' || role.status === 'draft';

  const act = (to: RoleStatus) => transition.mutate({ roleId: role.id, body: { to } });

  // Close the menu on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const onCloseForNow = () => {
    setMenuOpen(false);
    const live = role.status === 'live';
    const msg = live
      ? `Close "${role.title}"? It will be removed from the live careers site and archived under Closed. You can reopen it later.`
      : `Close "${role.title}"? It will be archived under Closed. You can reopen it later.`;
    if (window.confirm(msg)) act('closed');
  };

  const onDeleteForever = () => {
    setMenuOpen(false);
    const msg =
      `Permanently DELETE "${role.title}"?\n\n` +
      `This cannot be undone. The role and its applications are removed and it disappears from ` +
      `every view, including the careers site. To keep it for later, choose "Close for now" instead.`;
    if (window.confirm(msg)) del.mutate({ roleId: role.id });
  };

  return (
    <div
      className="bg-white border rounded-xl p-4 sm:p-5 hover:shadow-sm transition flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4"
      style={{ borderColor: 'var(--border)' }}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex-1 min-w-0 text-left cursor-pointer"
        aria-label={`Open ${role.title}`}
      >
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <div className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
            {role.title}
          </div>
          <StatusBadge status={role.status} />
          {/* FIN.5: surface a returned role's status so HR sees it needs attention in the list. */}
          {role.latestApproval?.decision === 'changes_requested' && role.status === 'draft' && (
            <span className="text-[11px]" style={{ color: 'var(--tone-red-text)' }}>
              · changes requested
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
          {role.team && (
            <>
              <span>{role.team}</span>
              <span>·</span>
            </>
          )}
          <span>{workModeLabel(role.workMode)}</span>
          <span>·</span>
          <span>{experienceLabel(role.experience)}</span>
        </div>
      </button>

      <div className="flex items-center gap-3 sm:gap-4 shrink-0 flex-wrap">
        <div className="text-center">
          <div className="font-display text-[18px] leading-none" style={{ color: 'var(--text)' }}>
            {role.applicationsCount ?? 0}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-soft)' }}>
            applications
          </div>
        </div>
        <div className="text-center">
          <div
            className="font-display text-[18px] leading-none flex items-center gap-1"
            style={{ color: 'var(--art-amber)' }}
          >
            <I_Sparkles size={13} /> {role.matchesCount ?? 0}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-soft)' }}>
            matched
          </div>
        </div>

        <ExportApplicantsButton
          roleId={role.id}
          roleTitle={role.title}
          applicationsCount={role.applicationsCount ?? 0}
        />

        {/* A live role can be opened on the public careers page (new tab) — so a TIR can confirm it's
            really live. Shown for live roles only. */}
        {role.status === 'live' && (
          <a
            href={careersUrl(`/roles/${role.id}`)}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="btn btn-ghost btn-sm shrink-0"
            title="See this role live on the careers page"
          >
            <I_Globe size={13} /> View live
          </a>
        )}

        {/* Lifecycle actions */}
        {canManage && (
          <div className="flex items-center gap-1.5">
            {/* A saved draft can be reviewed & published — opens the role, where the Publish action +
                band modal live. (Only the author's own draft reaches here; isolation is server-side.) */}
            {role.status === 'draft' && (
              <button
                onClick={onOpen}
                disabled={transition.isPending}
                className="btn btn-primary btn-sm"
              >
                Review &amp; publish
              </button>
            )}
            {canPause && (
              <button
                onClick={() => act('paused')}
                disabled={transition.isPending}
                className="btn btn-ghost btn-sm"
              >
                Pause
              </button>
            )}
            {canResume && (
              <button
                onClick={() => act('live')}
                disabled={transition.isPending}
                className="btn btn-primary btn-sm"
              >
                Resume
              </button>
            )}
            {/* Close → a two-option menu: archive (reversible) OR permanent delete. */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
                disabled={transition.isPending || del.isPending}
                className="btn btn-destructive btn-sm"
              >
                Close
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1.5 bg-white shadow-modal border z-50 min-w-[260px] overflow-hidden rounded-md"
                  style={{ borderColor: 'var(--border)' }}
                >
                  {canClose && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={onCloseForNow}
                      className="block w-full text-left px-4 py-3 hover:bg-gray-50 transition border-b"
                      style={{ borderColor: 'var(--border-soft)' }}
                    >
                      <div className="font-semibold text-[13px]" style={{ color: 'var(--text)' }}>
                        Close for now
                      </div>
                      <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Archive it — off the careers site, reopen anytime.
                      </div>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={onDeleteForever}
                    className="block w-full text-left px-4 py-3 hover:bg-gray-50 transition"
                  >
                    <div
                      className="font-semibold text-[13px]"
                      style={{ color: 'var(--tone-red-text)' }}
                    >
                      Delete permanently
                    </div>
                    <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Remove the role &amp; its applications. Cannot be undone.
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <button type="button" onClick={onOpen} aria-label={`View ${role.title} details`}>
          <I_ChevR size={16} style={{ color: 'var(--text-soft)' }} />
        </button>
      </div>

      {(transition.isError || del.isError) && (
        <div className="text-[11px] shrink-0" style={{ color: 'var(--art-coral)' }}>
          Action failed.
        </div>
      )}
    </div>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center"
      style={{ borderColor: 'var(--border)' }}
    >
      {children}
    </div>
  );
}
