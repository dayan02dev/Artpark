/**
 * HiringManagerShell (CS3.2) — the hiring-manager portal chrome. A distinct, violet-accented shell in
 * the same ARTPARK OS design system as the HR/Finance portals. Sidebar: My Roles + Post a Role; user
 * footer + sign-out. Self-contained (HM has no access to the HR dashboard/pool/pipeline endpoints).
 */
import type { ReactNode } from 'react';
import { useAuth } from '../../auth/authContext.js';
import { I_Briefcase, I_Plus, I_LogOut, I_ChevR } from '../../ui/index.js';

export type HmView = 'roles' | 'post';

interface HiringManagerShellProps {
  active: HmView;
  onNav: (view: HmView) => void;
  onSignOut: () => void;
  title: string;
  breadcrumb?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}

const HM_VIOLET = '#6B5CFF';

export function HiringManagerShell({
  active,
  onNav,
  onSignOut,
  title,
  breadcrumb,
  action,
  children,
}: HiringManagerShellProps) {
  const { user } = useAuth();
  if (!user) return null;

  const items: { id: HmView; label: string; icon: typeof I_Briefcase; primary?: boolean }[] = [
    { id: 'roles', label: 'My Roles', icon: I_Briefcase },
    { id: 'post', label: 'Post a Role', icon: I_Plus, primary: true },
  ];

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--bg-app)' }}>
      <aside
        className="w-[240px] shrink-0 bg-white border-r min-h-screen flex flex-col"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="px-6 py-5 border-b" style={{ borderColor: 'var(--border-soft)' }}>
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              onNav('roles');
            }}
            className="flex items-center gap-2"
          >
            <img
              src="https://images.squarespace-cdn.com/content/v1/656da8a33674465c6ee4de76/34780872-16e8-4322-ad17-3a1c84a0668a/ARTPARK+with+IISc+Logo+%281%29.png?format=500w"
              alt="ARTPARK"
              style={{ height: '32px' }}
            />
          </a>
          <div className="text-[11px] font-bold tracking-[0.2em] mt-3" style={{ color: HM_VIOLET }}>
            HIRING MANAGER
          </div>
        </div>
        <nav className="flex-1 py-4">
          {items.map((it) => {
            const activeItem = active === it.id;
            const ItIcon = it.icon;
            return (
              <a
                key={it.id}
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  onNav(it.id);
                }}
                aria-current={activeItem ? 'page' : undefined}
                className={`sidebar-item ${activeItem ? 'active' : ''} relative flex items-center gap-3 px-6 py-2.5 text-[13.5px] transition`}
                style={{ color: activeItem ? HM_VIOLET : 'var(--text)' }}
              >
                <ItIcon size={17} stroke={activeItem ? 2 : 1.7} />
                <span className="flex-1">{it.label}</span>
                {it.primary && (
                  <span
                    className="text-[10px] font-bold tracking-wider"
                    style={{ color: HM_VIOLET }}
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
            style={{ background: HM_VIOLET }}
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

      <main className="flex-1 min-w-0">
        <div
          className="sticky top-0 z-10 bg-white border-b px-8 py-4 flex items-center justify-between"
          style={{ borderColor: 'var(--border)' }}
        >
          <div>
            {breadcrumb && (
              <div
                className="text-[11px] font-semibold tracking-wider mb-1 flex items-center gap-1"
                style={{ color: 'var(--text-soft)' }}
              >
                {breadcrumb}
              </div>
            )}
            <h1 className="font-display text-[20px] font-semibold" style={{ color: 'var(--text)' }}>
              {title}
            </h1>
          </div>
          {action && <div className="flex items-center gap-2">{action}</div>}
        </div>
        {children}
      </main>
    </div>
  );
}

/** A breadcrumb chevron helper for the HM topbar. */
export function HmCrumb({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-1">
      {children}
      <I_ChevR size={12} />
    </span>
  );
}
