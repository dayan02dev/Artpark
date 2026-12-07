import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn.js';

export type ButtonVariant = 'primary' | 'dark' | 'ghost' | 'destructive' | 'green' | 'violet';

export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual variant — maps to the verbatim v8 `.btn-*` class. */
  variant?: ButtonVariant;
  /** `sm` adds the `.btn-sm` class (tighter padding, 12px). */
  size?: ButtonSize;
  children?: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  dark: 'btn-dark',
  ghost: 'btn-ghost',
  destructive: 'btn-destructive',
  green: 'btn-green',
  violet: 'btn-violet',
};

/**
 * ARTPARK OS button. Renders the canonical `.btn` + variant classes from the v8 CSS
 * (`@artpark/ui/styles.css`); the component only maps props → classnames. Defaults to
 * `type="button"` so it never accidentally submits a form.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cn('btn', VARIANT_CLASS[variant], size === 'sm' && 'btn-sm', className)}
      {...rest}
    >
      {children}
    </button>
  );
}
