/**
 * ID + timestamp helpers.
 *
 * The contract's `Id` is opaque (do not assume numeric/sortable). Runtime inserts (createRole,
 * createCandidateDraft, createApplication in phases 1-2) use `newId(prefix)`; the seed keeps
 * stable human ids ('r01', 'c01', …) so fixtures are recognisable and referenceable. Uses the
 * built-in `crypto.randomUUID` — no dependency.
 */
import { randomUUID } from 'node:crypto';

/** A fresh prefixed opaque id, e.g. `newId('app') → 'app_1f2e…'`. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

/** Current time as an RFC3339 ISO-8601 UTC string — the canonical Timestamp storage format. */
export function nowIso(): string {
  return new Date().toISOString();
}
