/**
 * Sidebar — ported from the v8 hiring prototype (logo, portal label, `.sidebar-item` active rail,
 * count badges, user footer, sign-out). Ported markup/classes verbatim; the item LIST is driven by
 * the server capability model (invariant #8: the UI mirrors the CAN map, never replaces it).
 *
 * v1 scope: only the `hr` persona is enabled, and only HR-reachable v1 screens appear. The v1.1-only
 * HR menu entries in v8 (Role Approvals, Interview Requests, Interviews, Offers & Onboarding) are
 * omitted — their capabilities are not granted in v1. Adding a persona/screen later is additive:
 * grant the capability + list the item.
 */
import type { ComponentType } from 'react';
import type { AuthUser, Capability } from '../../auth/authContext.js';
import type { View } from '../../navigation.js';
import {
  I_Home,
  I_Briefcase,
  I_FileText,
  I_Users,
  I_TrendUp,
  I_Megaphone,
  I_Settings,
  I_LogOut,
  I_Plus,
  I_X,
  type IconProps,
} from '../../ui/index.js';

interface NavItem {
  id: View;
  label: string;
  icon: ComponentType<IconProps>;
  /** Capability that gates this item; undefined = always visible (e.g. Dashboard). */
  capability?: Capability;
  /** When true, the item is hidden from TIRs (hiring_manager) — HR-only in the UI. */
  hrOnly?: boolean;
  badge?: number | undefined;
  primary?: boolean;
}

interface SidebarProps {
  view: View;
  onNav: (view: View) => void;
  onSignOut: () => void;
  user: AuthUser;
  roleCount?: number | undefined;
  applicationsCount?: number | undefined;
  /** Mobile drawer: whether it's open (ignored on desktop, where the sidebar is always shown). */
  open?: boolean;
  /** Close the mobile drawer (e.g. the ✕ button). */
  onClose?: () => void;
}

export function Sidebar({
  view,
  onNav,
  onSignOut,
  user,
  roleCount,
  applicationsCount,
  open = false,
  onClose,
}: SidebarProps) {
  const allItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: I_Home },
    {
      id: 'roles',
      label: 'Jobs Posted',
      icon: I_Briefcase,
      capability: 'view_roles',
      badge: roleCount,
    },
    {
      id: 'applications',
      label: 'Applications Received',
      icon: I_FileText,
      capability: 'decide_application',
      badge: applicationsCount,
    },
    { id: 'candidates', label: 'Candidate Pool', icon: I_Users, capability: 'view_pool' },
    { id: 'pipeline', label: 'Pipeline', icon: I_TrendUp, capability: 'manage_pipeline' },
    // Marketing is hidden from TIRs for now (hrOnly) — only HR sees it. (Capability stays granted
    // server-side; this is a UI-visibility choice, flip hrOnly to restore it for TIRs.)
    {
      id: 'marketing',
      label: 'Marketing',
      icon: I_Megaphone,
      capability: 'market_role',
      hrOnly: true,
    },
    { id: 'settings', label: 'Settings', icon: I_Settings, capability: 'view_fit_config' },
    // "Post a Role" is authoring — gated by `create_role`, which only the TIR holds (HR does not),
    // so it appears for TIRs and is hidden for HR.
    { id: 'post', label: 'Post a Role', icon: I_Plus, capability: 'create_role' },
  ];
  const isTir = user.persona === 'hiring_manager';
  const items = allItems.filter(
    (it) =>
      (it.capability === undefined || user.capabilities.includes(it.capability)) &&
      !(it.hrOnly && isTir),
  );

  return (
    <aside
      className={`w-[240px] shrink-0 bg-white border-r min-h-screen flex flex-col z-40
        fixed inset-y-0 left-0 transition-transform duration-200 lg:static lg:translate-x-0
        ${open ? 'translate-x-0' : '-translate-x-full'}`}
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="px-6 py-5 border-b" style={{ borderColor: 'var(--border-soft)' }}>
        <div className="flex items-center justify-between">
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              onNav('dashboard');
            }}
            className="flex items-center gap-2"
          >
            <img
              src="https://images.squarespace-cdn.com/content/v1/656da8a33674465c6ee4de76/34780872-16e8-4322-ad17-3a1c84a0668a/ARTPARK+with+IISc+Logo+%281%29.png?format=500w"
              alt="ARTPARK"
              style={{ height: '32px' }}
            />
          </a>
          {/* Close button — mobile drawer only. */}
          <button
            type="button"
            onClick={onClose}
            className="lg:hidden p-1.5 -mr-1.5 rounded hover:bg-gray-100"
            aria-label="Close menu"
          >
            <I_X size={18} />
          </button>
        </div>
        <div
          className="text-[11px] font-bold tracking-[0.2em] mt-3"
          style={{ color: user.avatarColor }}
        >
          {user.persona === 'hiring_manager' ? 'TIR PORTAL' : 'HR PORTAL'}
        </div>
      </div>
      <nav className="flex-1 py-4">
        {items.map((it) => {
          const active = view === it.id || (it.id === 'roles' && view === 'role-detail');
          const ItIcon = it.icon;
          return (
            <a
              key={it.id}
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onNav(it.id);
              }}
              className={`sidebar-item ${active ? 'active' : ''} relative flex items-center gap-3 px-6 py-2.5 text-[13.5px] transition`}
              style={{ color: active ? user.avatarColor : 'var(--text)' }}
            >
              <ItIcon size={17} stroke={active ? 2 : 1.7} />
              <span className="flex-1">{it.label}</span>
              {it.badge !== undefined && (
                <span
                  className="text-[11px] px-1.5 py-0.5 rounded font-semibold"
                  style={{
                    background: active ? user.avatarColor : 'var(--bg-tint)',
                    color: active ? 'white' : user.avatarColor,
                  }}
                >
                  {it.badge}
                </span>
              )}
              {it.primary && (
                <span
                  className="text-[10px] font-bold tracking-wider"
                  style={{ color: user.avatarColor }}
                >
                  NEW
                </span>
              )}
            </a>
          );
        })}
      </nav>
      <div
        className="px-6 py-4 border-t flex items-center gap-3"
        style={{ borderColor: 'var(--border-soft)' }}
      >
        <div
          className="w-9 h-9 rounded-full flex items-center justify-center text-white font-semibold text-[13px] shrink-0"
          style={{ background: user.avatarColor }}
        >
          {user.avatarInitials}
        </div>
        <div className="flex-1 min-w-0">
          <div
            className="text-[13px] font-semibold leading-tight truncate"
            style={{ color: 'var(--text)' }}
          >
            {user.name}
          </div>
          <div className="text-[11px] truncate" style={{ color: 'var(--text-soft)' }}>
            {user.role}
          </div>
        </div>
        <button className="opacity-50 hover:opacity-100" title="Sign out" onClick={onSignOut}>
          <I_LogOut size={15} />
        </button>
      </div>
    </aside>
  );
}
