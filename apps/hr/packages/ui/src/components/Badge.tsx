import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn.js';
import type { ToneName } from '../tokens.js';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /** One of the 6 canonical tones — maps to the verbatim v8 `.badge-*` class. */
  tone?: ToneName;
  /** Render a leading `.badge-dot` in the tone's text color. */
  dot?: boolean;
  children?: ReactNode;
}

const TONE_CLASS: Record<ToneName, string> = {
  slate: 'badge-slate',
  amber: 'badge-amber',
  purple: 'badge-purple',
  green: 'badge-green',
  blue: 'badge-blue',
  red: 'badge-red',
};

/**
 * ARTPARK OS badge/chip. Renders the canonical `.badge` + tone classes from the v8 CSS.
 * When `dot` is set, a `.badge-dot` inherits `currentColor` so it matches the tone text.
 */
export function Badge({ tone = 'slate', dot = false, className, children, ...rest }: BadgeProps) {
  return (
    <span className={cn('badge', TONE_CLASS[tone], className)} {...rest}>
      {dot && (
        <span className="badge-dot" style={{ background: 'currentColor' }} aria-hidden="true" />
      )}
      {children}
    </span>
  );
}
