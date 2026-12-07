/**
 * Layout — the app chrome (Sidebar + TopBar + main). Ported from v8's `Layout`. Sidebar count
 * badges come from the cached dashboard stats + roles queries (TanStack Query dedupes, so this is
 * free when the Dashboard has already loaded them).
 */
import { useState, type ReactNode } from 'react';
import { useAuth } from '../../auth/authContext.js';
import type { View } from '../../navigation.js';
import { useDashboardStats, useRoles } from '../../hooks/useRoles.js';
import { Sidebar } from './Sidebar.js';
import { TopBar } from './TopBar.js';

interface LayoutProps {
  view: View;
  onNav: (view: View) => void;
  title: string;
  breadcrumb?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}

export function Layout({ view, onNav, title, breadcrumb, action, children }: LayoutProps) {
  const { user, signOut } = useAuth();
  const stats = useDashboardStats();
  const liveRoles = useRoles('live');
  // On a phone the sidebar is an off-canvas drawer toggled from the TopBar; on desktop (lg+) it's a
  // permanent column and this state is irrelevant (the drawer classes are lg:static).
  const [menuOpen, setMenuOpen] = useState(false);

  if (!user) return null;

  const navAndClose = (v: View) => {
    setMenuOpen(false);
    onNav(v);
  };

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--bg-app)' }}>
      {/* Mobile backdrop — only when the drawer is open and below lg. */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
        />
      )}
      <Sidebar
        view={view}
        onNav={navAndClose}
        onSignOut={() => {
          setMenuOpen(false);
          signOut();
          onNav('signin');
        }}
        user={user}
        roleCount={liveRoles.data?.length}
        applicationsCount={stats.data?.totalApplications}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />
      <main className="flex-1 min-w-0">
        <TopBar
          title={title}
          breadcrumb={breadcrumb}
          action={action}
          onOpenMenu={() => setMenuOpen(true)}
        />
        {children}
      </main>
    </div>
  );
}
