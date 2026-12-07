import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn.js';

export interface EyebrowProps extends HTMLAttributes<HTMLParagraphElement> {
  children?: ReactNode;
}

/**
 * ARTPARK OS eyebrow — the small uppercase label above headings. Renders the verbatim
 * v8 `.eyebrow` class.
 */
export function Eyebrow({ className, children, ...rest }: EyebrowProps) {
  return (
    <p className={cn('eyebrow', className)} {...rest}>
      {children}
    </p>
  );
}
