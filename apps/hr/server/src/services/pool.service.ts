/**
 * HR candidate-pool orchestration (2.C.3) — the "browse all candidates" reads behind the v8
 * CandidatePool screen. NO SQL here (candidates.repo owns it) and NO HTTP wiring (routes handle
 * status/validation). Two reads:
 *
 *   • `searchPool`       — GET /candidates: LIVE, non-hidden candidates for the reader's org, filtered
 *                          by free-text `q` (name/tagline/skills), job family, and search status, then
 *                          paginated. Returns redacted `CandidateSummary` cards (no CTC — invariant on
 *                          the pool projection) plus a `total` for the filtered set.
 *   • `getPoolCandidate` — GET /candidates/{id}: one pool card, hide-from enforced. A candidate hidden
 *                          from the reader's org (or not live) resolves to 404 (never confirming
 *                          existence, per the contract).
 *
 * hide-from is enforced server-side on EVERY path (invariant #6) via the reader's org, exactly as the
 * suggested-matches read does. Reads write no audit rows (a read is not a state change).
 */
import type { CandidateSummary } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { rowToCandidateSummary } from '../db/candidate-mappers.js';
import {
  listPoolCandidates,
  findPoolCandidateById,
  isImportScoped,
  candidateIdsAppliedToOwnerRoles,
} from '../repositories/candidates.repo.js';
import { findUserById } from '../repositories/users.repo.js';

/** A page of pool candidates plus the total size of the filtered set (for the "N candidates" count). */
export interface PoolPage {
  items: CandidateSummary[];
  total: number;
}

/**
 * The structured + free-text pool filters (all optional) plus pagination. `jobFamily`/`searchStatus`
 * are `string` here — the route validates them against the frozen taxonomy / enum before this layer,
 * so only well-formed codes reach us; keeping them `string` avoids a redundant cast at the boundary.
 */
export interface PoolQuery {
  q?: string | undefined;
  jobFamily?: string | undefined;
  searchStatus?: string | undefined;
  limit: number;
  offset: number;
}

/**
 * Resolve the reader's org for the hide-from filter. A staff user always has an org in v1 (seeded);
 * default to a sentinel that matches nothing so a mis-seeded null org can't silently disable the
 * filter (invariant #6 fails closed) — identical to the suggested-matches path.
 */
function readerOrg(db: Db, actorUserId: string): string {
  const user = findUserById(db, actorUserId);
  return user?.org ?? '__no_org__';
}

/**
 * Does a summary match the free-text query? Case-insensitive substring over name, tagline and skills —
 * the fields the v8 pool card surfaces. An empty/whitespace query matches everything.
 */
function matchesQuery(summary: CandidateSummary, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (needle === '') return true;
  const haystacks = [summary.name ?? '', summary.tagline ?? '', ...(summary.skills ?? [])];
  return haystacks.some((h) => h.toLowerCase().includes(needle));
}

/**
 * Search the candidate pool (HR). Structured filters (jobFamily/searchStatus) + hide-from are applied
 * in SQL; the free-text `q` is applied to the mapped summaries here (name/tagline/skills live in
 * `profile_json`), so `total`/pagination reflect the fully-filtered set. Deterministic order (repo
 * orders by id).
 */
export function searchPool(
  db: Db,
  actorUserId: string,
  query: PoolQuery,
  /**
   * TIR pool isolation: when set (a TIR's user id), the pool is restricted to candidates who applied
   * to a role that TIR owns. undefined (HR) = the full org pool.
   */
  ownerScope?: string,
): PoolPage {
  const org = readerOrg(db, actorUserId);
  const rows = listPoolCandidates(db, {
    org,
    ...(query.jobFamily !== undefined ? { jobFamily: query.jobFamily } : {}),
    ...(query.searchStatus !== undefined ? { searchStatus: query.searchStatus } : {}),
  });

  let candidateRows = rows;
  if (ownerScope) {
    // A TIR's pool = exactly the candidates who applied to their roles. This set legitimately
    // INCLUDES import-scoped applicants (they applied to the TIR's role), so it overrides the general
    // import-scoped exclusion below — a TIR sees their own applicants, nobody else's.
    const mine = candidateIdsAppliedToOwnerRoles(db, ownerScope);
    candidateRows = rows.filter((r) => mine.has(r.id));
  } else {
    // General pool (HR): import-scoped candidates are NOT browsable here — they applied to one role
    // and didn't opt into platform-wide discovery (they show on that role's Applications tab).
    candidateRows = rows.filter((r) => !isImportScoped(r));
  }

  let summaries = candidateRows.map(rowToCandidateSummary);
  if (query.q !== undefined && query.q.trim() !== '') {
    const q = query.q;
    summaries = summaries.filter((s) => matchesQuery(s, q));
  }

  const total = summaries.length;
  const items = summaries.slice(query.offset, query.offset + query.limit);
  return { items, total };
}

/**
 * Read one pool candidate (HR). hide-from enforced; a hidden/non-live/unknown id → 404 (never 403 for
 * a hidden candidate, so existence is never confirmed — per the contract).
 */
export function getPoolCandidate(
  db: Db,
  actorUserId: string,
  candidateId: string,
  ownerScope?: string,
): CandidateSummary {
  const org = readerOrg(db, actorUserId);
  const row = findPoolCandidateById(db, candidateId, org);
  if (!row) throw ApiError.notFound('Candidate not found');
  if (ownerScope) {
    // A TIR may read a pool candidate ONLY if they applied to one of the TIR's roles (else 404).
    const mine = candidateIdsAppliedToOwnerRoles(db, ownerScope);
    if (!mine.has(row.id)) throw ApiError.notFound('Candidate not found');
    return rowToCandidateSummary(row);
  }
  // General pool (HR): an import-scoped candidate is application-scoped, not a general-pool member → 404.
  if (isImportScoped(row)) throw ApiError.notFound('Candidate not found');
  return rowToCandidateSummary(row);
}
