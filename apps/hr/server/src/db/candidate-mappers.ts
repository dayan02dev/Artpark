/**
 * Row → contract shape mappers for candidates. The canonical `CandidateProfile` lives in the
 * `profile_json` column (source of truth); the other columns are denormalized lookup mirrors. The
 * mapper parses the JSON and OVERLAYS the authoritative lifecycle columns (id, status, consent,
 * profileVersion) on top, so the response can never disagree with the row's real state even if a
 * stale draft's JSON lags a column write. The persisted JSON may carry contract-legal extras
 * (`skills`) — `CandidateProfile` has no `additionalProperties: false`, so we widen the return type
 * honestly rather than strip them.
 */
import type { CandidateProfile, CandidateSummary } from '@artpark/shared-types';
import type { CandidateRow } from '../repositories/candidates.repo.js';

/** A stored profile: the contract profile plus contract-legal extras (skills). */
export type StoredCandidateProfile = CandidateProfile & { skills?: string[] };

/**
 * Map a candidate row to its canonical `CandidateProfile`. Authoritative columns win over the JSON
 * body so the returned lifecycle fields always reflect the row (never a stale snapshot). Timestamps
 * come from the columns for the same reason.
 */
export function rowToCandidateProfile(row: CandidateRow): StoredCandidateProfile {
  const parsed = safeParseProfile(row.profile_json);
  return {
    ...parsed,
    id: row.id,
    status: row.status,
    consent: row.consent === 1,
    ...(row.profile_version !== null ? { profileVersion: row.profile_version } : {}),
    ...(row.email !== null ? { email: row.email } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Parse `profile_json` defensively. A row always has valid JSON (we write it), but a hand-seeded or
 * migrated row could be `'{}'`; falling back to an empty object keeps the mapper total. The parsed
 * value is trusted as `StoredCandidateProfile` — the service is the only writer and validates before
 * persisting.
 */
function safeParseProfile(json: string): StoredCandidateProfile {
  try {
    return JSON.parse(json) as StoredCandidateProfile;
  } catch {
    return {} as StoredCandidateProfile;
  }
}

/** Two-letter initials from a name (best-effort), for the pool card avatar when none was stored. */
function initialsFor(firstName?: string, lastName?: string): string | undefined {
  const a = firstName?.trim()?.[0] ?? '';
  const b = lastName?.trim()?.[0] ?? '';
  const initials = `${a}${b}`.toUpperCase();
  return initials.length > 0 ? initials : undefined;
}

/**
 * Map a candidate row to the redacted HR-facing `CandidateSummary` (pool card / list / modal header).
 * This is the shape HR sees — it deliberately OMITS the CTC fields and other private profile data
 * (HR reads expected/current CTC only from an application's `profileSnapshot`, never from the pool
 * summary — see the contract note on `Application.profileSnapshot`). Optional fields are spread in
 * conditionally so an absent field stays absent under `exactOptionalPropertyTypes`.
 */
export function rowToCandidateSummary(row: CandidateRow): CandidateSummary {
  const p = safeParseProfile(row.profile_json);
  const name = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
  const initials = initialsFor(p.firstName, p.lastName);
  return {
    id: row.id,
    status: row.status,
    ...(name ? { name } : {}),
    ...(initials ? { initials } : {}),
    ...(p.tagline ? { tagline: p.tagline } : {}),
    ...(p.city ? { location: p.city } : {}),
    ...(p.notice ? { notice: p.notice } : {}),
    ...(p.experience ? { experience: p.experience } : {}),
    ...(p.searchStatus ? { searchStatus: p.searchStatus } : {}),
    ...(p.jobFamilies ? { jobFamilies: p.jobFamilies } : {}),
    ...(p.subFamilies ? { subFamilies: p.subFamilies } : {}),
    ...(p.workModes ? { workModes: p.workModes } : {}),
    ...(p.tracks ? { tracks: p.tracks } : {}),
    ...(p.skills ? { skills: p.skills } : {}),
    ...(p.cultureTags ? { cultureTags: p.cultureTags } : {}),
  };
}
