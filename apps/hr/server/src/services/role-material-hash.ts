/**
 * The re-approval guard's PACKAGE hash (CS3.3 — narrowed from the original FIN.2 "material fields").
 *
 * In the CS3 flow finance approves the compensation PACKAGE only; HR then owns JD/requirements edits and
 * may change the title/family/experience/bullets freely WITHOUT re-approval. So the guard tracks ONLY
 * the salary band: at approval we snapshot a hash of the band; a later edit recomputes it, and if the
 * BAND changed the role reverts to `submitted` (finance must re-approve the money). Any non-band edit —
 * JD wording, title, family, experience, skills — leaves the hash unchanged and never re-triggers.
 *
 * (Was FIN.2: title/family/sub/experience/band/JD bullets. CS3.3 drops everything but the band — the
 * old JD-fields-trigger-reapproval behaviour is fully removed. The type keeps the name `MaterialFields`
 * but now carries only the band, so callers don't need to assemble the wider projection.)
 */
import { createHash } from 'node:crypto';
import type { SalaryBand } from '@artpark/shared-types';

/** The subset of role fields that are MATERIAL for the re-approval guard — CS3.3: the package only. */
export interface MaterialFields {
  salaryBand?: SalaryBand | null;
}

/** Normalize a salary band to just its bounds (the label is cosmetic, not material). */
function normalizeBand(band: SalaryBand | null | undefined): { min: number; max: number } | null {
  if (!band) return null;
  return { min: band.min, max: band.max };
}

/** Canonical, order-stable representation of the package. */
function canonical(fields: MaterialFields): string {
  return JSON.stringify([normalizeBand(fields.salaryBand)]);
}

/** The sha256 hex hash of the package (salary band) — the guard's fingerprint. */
export function materialHash(fields: MaterialFields): string {
  return createHash('sha256').update(canonical(fields)).digest('hex');
}
