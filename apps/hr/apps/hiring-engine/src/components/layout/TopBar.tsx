/**
 * TopBar — ported verbatim from the v8 hiring prototype. The search input is presentational in v1
 * (global search is a later task); it keeps the exact v8 markup for parity.
 */
import type { ReactNode } from 'react';
import { I_Search, I_Bell, I_Menu } from '../../ui/index.js';
import { RoleSwitcher } from './RoleSwitcher.js';

interface TopBarProps {
  title: string;
  breadcrumb?: ReactNode;
  action?: ReactNode;
  /** Open the mobile nav drawer (shown only below lg). */
  onOpenMenu?: () => void;
}

export function TopBar({ title, breadcrumb, action, onOpenMenu }: TopBarProps) {
  return (
    <div
      className="bg-white border-b sticky top-0 z-10"
      style={{ borderColor: 'var(--border-soft)' }}
    >
      <div className="px-4 sm:px-6 lg:px-8 py-3 lg:py-4 flex items-center gap-3 sm:gap-6">
        {/* Hamburger — opens the nav drawer on phones/tablets; hidden on desktop (sidebar is static). */}
        <button
          type="button"
          onClick={onOpenMenu}
          className="lg:hidden p-2 -ml-1 rounded-md hover:bg-gray-100 shrink-0"
          aria-label="Open menu"
        >
          <I_Menu size={20} />
        </button>
        <div className="flex-1 min-w-0">
          {breadcrumb && (
            <div className="text-[12px] mb-1 truncate" style={{ color: 'var(--text-muted)' }}>
              {breadcrumb}
            </div>
          )}
          <h1
            className="font-display text-[18px] sm:text-[22px] truncate"
            style={{ color: 'var(--art-black)' }}
          >
            {title}
          </h1>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Search is hidden on phones (space) — it's presentational in v1 anyway. */}
          <div className="relative hidden md:block">
            <I_Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-soft)' }}
            />
            <input
              placeholder="Search candidates, roles..."
              className="pl-9 pr-3 py-2 text-[13px] border rounded-md w-[200px] lg:w-[280px] bg-gray-50 focus:bg-white focus:border-gray-400 focus:outline-none"
              style={{ borderColor: 'var(--border)' }}
            />
          </div>
          <button
            className="p-2 rounded-md hover:bg-gray-100 relative hidden sm:block"
            title="Notifications"
          >
            <I_Bell size={17} stroke={1.7} />
            <span
              className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full"
              style={{ background: 'var(--art-coral)' }}
            />
          </button>
          {action}
          <RoleSwitcher />
        </div>
      </div>
    </div>
  );
}
