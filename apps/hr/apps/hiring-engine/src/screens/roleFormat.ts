/**
 * Small presentation helpers for the finance portal (FIN.4). Pure formatters — no data mutation,
 * no recompute of anything the API owns.
 */
import type { SalaryBand } from '@artpark/shared-types';

/** Render a salary band as "INR 24–38 LPA" (or an em dash when absent). */
export function bandLabel(band: SalaryBand | undefined | null): string {
  if (!band) return '—';
  return `INR ${band.min}–${band.max} LPA`;
}

/** A band's midpoint (rough annual cost signal), or null. */
export function bandMid(band: SalaryBand | undefined | null): number | null {
  if (!band) return null;
  return Math.round(((band.min + band.max) / 2) * 10) / 10;
}

/** Format an ISO timestamp as an absolute date, e.g. "24 Jul 2026". */
export function formatDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Format an ISO timestamp as date + time, e.g. "24 Jul 2026, 3:40 pm". */
export function formatDateTime(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Compare a proposed band to an edited band → a human delta string, or null when unchanged/absent.
 * e.g. "+2 LPA on the ceiling", "band unchanged". Used for the finance diff.
 */
export function bandDelta(
  proposed: SalaryBand | undefined | null,
  edited: SalaryBand | undefined | null,
): string | null {
  if (!proposed || !edited) return null;
  const dMin = edited.min - proposed.min;
  const dMax = edited.max - proposed.max;
  if (dMin === 0 && dMax === 0) return null;
  const parts: string[] = [];
  if (dMin !== 0) parts.push(`${dMin > 0 ? '+' : ''}${dMin} on the floor`);
  if (dMax !== 0) parts.push(`${dMax > 0 ? '+' : ''}${dMax} on the ceiling`);
  return parts.join(', ');
}
