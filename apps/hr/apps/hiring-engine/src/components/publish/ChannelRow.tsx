/**
 * ChannelRow — ported from the v8 hiring `ChannelRow`. Renders one syndication channel with its
 * icon, copy, hint, and toggle. Variants: `locked` (ALWAYS ON — the website), and `v11` (a v1.1
 * channel: disabled with a "v1.1" badge). The `v11` variant is this project's v1-scope treatment of
 * the social + job-board rows (social publishing ships in v1.1).
 */
import type { ComponentType } from 'react';
import type { IconProps } from '../../ui/index.js';

interface ChannelRowProps {
  icon: ComponentType<IconProps>;
  iconColor: string;
  title: string;
  subtitle: string;
  hint: string;
  enabled: boolean;
  locked?: boolean;
  /** v1.1-deferred channel — rendered disabled with a "v1.1" badge. */
  v11?: boolean;
}

export function ChannelRow({
  icon,
  iconColor,
  title,
  subtitle,
  hint,
  enabled,
  locked,
  v11,
}: ChannelRowProps) {
  const Ico = icon;
  const disabled = locked || v11;
  return (
    <div
      className={`flex items-center gap-4 p-4 rounded-lg border ${v11 ? 'opacity-70 cursor-default' : 'cursor-default'}`}
      style={{ borderColor: 'var(--border-soft)' }}
    >
      <div
        className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: `${iconColor}15`, color: iconColor }}
      >
        <Ico size={17} stroke={1.8} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <div className="font-semibold text-[14px]" style={{ color: 'var(--text)' }}>
            {title}
          </div>
          {locked && (
            <span
              className="text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded"
              style={{ background: 'var(--art-blue)20', color: 'var(--art-blue)' }}
            >
              ALWAYS ON
            </span>
          )}
          {v11 && (
            <span
              className="text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded"
              style={{ background: 'var(--art-amber)25', color: '#946200' }}
            >
              v1.1
            </span>
          )}
        </div>
        <div className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {subtitle}
        </div>
      </div>
      <div className="text-[11px] text-right shrink-0" style={{ color: 'var(--text-soft)' }}>
        {hint}
      </div>
      <div
        className={`toggle ${enabled && !v11 ? 'on' : ''} ${disabled ? 'opacity-60' : ''}`}
        aria-hidden="true"
      />
    </div>
  );
}
