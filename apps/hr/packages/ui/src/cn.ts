import { clsx, type ClassValue } from 'clsx';

/** Conditional classname joiner. Thin wrapper over clsx so primitives share one import. */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
