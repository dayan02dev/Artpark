/**
 * RoleSwitcher — the "SWITCH ROLE" menu for a hiring member who also holds an apply.artpark.in staff
 * role (leadership, reviewer, admin, founder): the same switcher the apply portals show, with this
 * portal as the current entry. Renders nothing when the member has no apply portal.
 *
 * The menu renders into document.body with fixed positioning so no sticky/positioned page element
 * can sit over it and swallow clicks.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Persona } from '@artpark/shared-types';
import { useAuth } from '../../auth/authContext.js';
import { useApplyPortals } from '../../hooks/useApplyPortals.js';
import { APPLY_BASE_URL } from '../../lib/apiClient.js';

// Jury stays out while the apply Jury Portal is closed for the round (as on apply's own switcher).
const APPLY_PORTALS = [
  { key: 'leadership', label: 'Leadership' },
  { key: 'reviewer', label: 'Reviewer' },
  { key: 'admin', label: 'Admin' },
  { key: 'founder', label: 'Founder' },
] as const;

const PERSONA_LABEL: Partial<Record<Persona, string>> = {
  hiring_manager: 'Hiring Manager',
  hr: 'HR',
  finance: 'Finance',
};

export function RoleSwitcher() {
  const { user } = useAuth();
  const portals = useApplyPortals(user?.userId);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const open = menuPos !== null;

  // A fixed menu would drift from its button on scroll/resize; close it instead.
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setMenuPos(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  const held = portals.data ?? [];
  const others = APPLY_PORTALS.filter((p) => held.includes(p.key));
  if (!user || others.length === 0) return null;

  const toggle = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    setMenuPos(
      open || !rect ? null : { top: rect.bottom + 8, right: window.innerWidth - rect.right },
    );
  };

  const items = [
    ...others.map((p) => ({ key: p.key, label: p.label, current: false })),
    { key: 'hiring', label: PERSONA_LABEL[user.persona] ?? 'Hiring', current: true },
  ];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Switch role"
        className="inline-flex items-center gap-1.5 px-3.5 py-2 border rounded-sm bg-white text-[12px] font-bold uppercase tracking-[0.08em] whitespace-nowrap hover:bg-gray-50"
        style={{ borderColor: 'var(--border)', color: 'var(--art-black)' }}
      >
        Switch role{' '}
        <span className="text-[9px]" style={{ color: 'var(--text-soft)' }}>
          ▾
        </span>
      </button>
      {open &&
        createPortal(
          <>
            <div
              className="fixed inset-0"
              style={{ zIndex: 2147483646 }}
              onClick={() => setMenuPos(null)}
            />
            <div
              role="menu"
              className="fixed min-w-[220px] bg-white border rounded-sm p-1.5 shadow-lg"
              style={{
                top: menuPos.top,
                right: menuPos.right,
                zIndex: 2147483647,
                borderColor: 'var(--border)',
              }}
            >
              <div
                className="px-3 py-2 mb-1 border-b text-[11px] uppercase tracking-[0.1em]"
                style={{ color: 'var(--text-soft)', borderColor: 'var(--border-soft)' }}
              >
                Switch role
              </div>
              {items.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuPos(null);
                    if (!it.current) window.location.assign(`${APPLY_BASE_URL}/${it.key}`);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-left text-[13px] ${
                    it.current ? 'font-semibold cursor-default' : 'font-medium hover:bg-gray-50'
                  }`}
                  style={{
                    color: it.current ? user.avatarColor : 'var(--text)',
                    background: it.current ? 'var(--bg-tint)' : undefined,
                  }}
                >
                  <span
                    className="w-[7px] h-[7px] rounded-full shrink-0"
                    style={{ background: it.current ? user.avatarColor : 'var(--border)' }}
                  />
                  <span>{it.label}</span>
                  {it.current && (
                    <span className="ml-auto font-bold" style={{ color: user.avatarColor }}>
                      ✓
                    </span>
                  )}
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
