/**
 * FIT-match orchestration (2.A.3) — the two "who fits what" reads that layer the ACTIVE (fit-v3) scorer
 * over the live data. NO SQL here (repos own it) and NO HTTP wiring (routes handle status/validation).
 *
 *   • `listMatchedRoles`     — candidate Browse: every live role scored against the caller's live
 *                              profile, sorted highest-FIT first, each with the top "why this matches
 *                              you" reasons. Requires a live profile (422 otherwise).
 *   • `listSuggestedMatches` — HR: pool candidates suggested for a role who have NOT already applied
 *                              (hide-from enforced server-side, invariant #6).
 *
 * SCORING (fixed 2026-08-04): both use the SAME v3 path the applications list uses — `scoreCandidateV3Cached`
 * (11 dimensions, /100, threshold from the v3 config, identical breakdown shape). It is a two-stage,
 * cache-anchored flow, NOT a synchronous LLM call:
 *   • STAGE 1 (here, sync + free): score the deterministic 7 dims now; merge the AI 4 dims from the
 *     ai_evidence_cache IF a real score exists for the (candidate, role, fit-v3, profileVersion) pair.
 *     Rank by score, take the top N (SUGGESTED_MATCHES_TOP_N).
 *   • STAGE 2 (the CALLER's route/service kicks it off in the background): fire the AI-evidence layer for
 *     the still-provisional top N, cached forever — the usual provisional→complete lifecycle, so a later
 *     read renders the real /100. A `complete` and a `provisional` score are NEVER compared as equals:
 *     the `scoringStatus` rides on each item and the Matched chip is only for `complete` rows.
 *
 * The UI renders the scorer's output verbatim (invariant #3). These reads write no audit rows.
 */
import type { MatchedRole, SuggestedMatch, CandidateProfile } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { rowToPublicRole } from '../db/role-mappers.js';
import { rowToRole } from '../db/role-mappers.js';
import { rowToCandidateSummary } from '../db/candidate-mappers.js';
import { listLiveRoles, findRoleById, type RoleRowWithCounts } from '../repositories/roles.repo.js';
import {
  findCandidateById,
  listLiveCandidatesNotHiddenFrom,
  isImportScoped,
} from '../repositories/candidates.repo.js';
import { findApplicantCandidateIdsForRole } from '../repositories/applications.repo.js';
import { findUserById } from '../repositories/users.repo.js';
import { scoreCandidateV3Cached, activeMatchedThreshold, type CachedV3Score } from './fit/index.js';
import { computeFlags, hasBlocker } from './flags.service.js';

/**
 * How many pool candidates suggested-matches ranks + surfaces per role. Stage-1 (deterministic) scores
 * EVERY eligible pool candidate for free, then we take the top N by score — so the AI layer (Stage 2)
 * only ever runs for N candidates per role (bounded cost, cached forever). Rank-and-take-top-N adapts to
 * the cohort; we deliberately do NOT gate on a fixed deterministic score (that magic number would go
 * stale like the old hardcoded 70s did).
 */
export const SUGGESTED_MATCHES_TOP_N = Number(process.env['SUGGESTED_MATCHES_TOP_N']) || 15;

/**
 * Candidate Browse (FIT-sorted). Scores every LIVE role against the caller's live profile with the v3
 * scorer and returns them highest-FIT first, each with the top reasons. 422 if the caller has no live
 * profile. A public-view role shape is returned (no salary band leaks to the candidate), but salary IS
 * scored (the candidate's expectedCtc vs the role band); we read the full role row for the band, then
 * return the public projection. AI dims come from cache when present, else the role scores provisional.
 */
export function listMatchedRoles(db: Db, candidateId: string): MatchedRole[] {
  const candidateRow = findCandidateById(db, candidateId);
  if (!candidateRow) throw ApiError.notFound('Profile not found');
  if (candidateRow.status !== 'live') {
    throw ApiError.unprocessable('Make your profile live to see matched roles', 'PROFILE_NOT_LIVE');
  }
  const profile = JSON.parse(candidateRow.profile_json) as CandidateProfile;

  const { items } = listLiveRoles(db, { limit: 100, offset: 0 });

  const matched: MatchedRole[] = items.map((roleRow) => {
    // Re-read with counts so the scorer can see the HR-only salary band (listLiveRoles omits it).
    const full = findRoleById(db, roleRow.id) as RoleRowWithCounts;
    const scored = scoreCandidateV3Cached(db, candidateId, profile, rowToRole(full));
    return { ...rowToPublicRole(roleRow), fit: scored.fit };
  });

  // Highest FIT first; stable tie-break by title so the order is deterministic.
  matched.sort((a, b) => b.fit.score - a.fit.score || a.title.localeCompare(b.title));
  return matched;
}

/** A suggested match plus the fields the caller needs for Stage 2 + honest complete/provisional display. */
export interface SuggestedMatchScored extends SuggestedMatch {
  /** `complete` = the AI layer has landed (real /100); `provisional` = deterministic only, AI pending. */
  scoringStatus: 'complete' | 'provisional';
  /** For Stage-2 AI scoring: the candidate id (also on `candidate`, kept explicit for the runner). */
  candidateId: string;
  /** Display group: `clean` (no blocker) first, then `flagged` ("Strong fit, but…"). */
  group: 'clean' | 'flagged';
}

/**
 * HR Suggested Matches for a role — STAGE 1. Scores EVERY eligible pool candidate on the deterministic
 * v3 layer (+ cached AI when present), ranks, and returns the top N. Candidates who already applied are
 * excluded (they're in the Applications list); import-scoped candidates are excluded from OTHER roles
 * (invariant: they didn't opt into platform-wide discovery); hide-from is enforced (invariant #6).
 *
 * Returns items carrying `scoringStatus` so the caller can (a) render provisional rows honestly and
 * (b) fire the Stage-2 AI layer for the still-provisional ones. NOTHING is filtered by the matched
 * threshold here — a provisional score can't reach it, and top-N by rank is the surfacing rule. The
 * Matched chip is applied per-item only when `complete` (via the scorer's own `matched`).
 */
export function listSuggestedMatches(
  db: Db,
  actorUserId: string,
  roleId: string,
  topN: number = SUGGESTED_MATCHES_TOP_N,
): SuggestedMatchScored[] {
  const roleRow = findRoleById(db, roleId);
  if (!roleRow) throw ApiError.notFound('Role not found');
  const role = rowToRole(roleRow);

  // The reader's org drives hide-from. A staff user always has an org in v1 (seeded); default to a
  // sentinel that matches nothing so a mis-seeded null org can't silently disable the filter.
  const user = findUserById(db, actorUserId);
  const org = user?.org ?? '__no_org__';

  const applied = findApplicantCandidateIdsForRole(db, roleId);
  const pool = listLiveCandidatesNotHiddenFrom(db, org);

  const scored: SuggestedMatchScored[] = [];
  for (const candRow of pool) {
    if (applied.has(candRow.id)) continue; // already applied → shown in Applications, not "suggested"
    if (isImportScoped(candRow, roleId)) continue; // import-scoped → only their own role
    const profile = JSON.parse(candRow.profile_json) as CandidateProfile;
    const result: CachedV3Score = scoreCandidateV3Cached(db, candRow.id, profile, role);
    // CONTEXT flags for this candidate-role pair. Blocker flags drive the "Strong fit, but…" grouping
    // below — a demotion in ORDERING ONLY; the FIT score is untouched. (No scoringStatus/duplicate
    // inputs here — a pool candidate has no application row; the blocker-relevant flags are salary/mode/
    // location/experience, all computable from profile + role.)
    const flags = computeFlags({
      profile,
      role,
      ...(result.scoringStatus ? { scoringStatus: result.scoringStatus } : {}),
    });
    const group: 'clean' | 'flagged' = hasBlocker(flags) ? 'flagged' : 'clean';
    scored.push({
      candidate: rowToCandidateSummary(candRow),
      fit: result.fit,
      scoringStatus: result.scoringStatus,
      candidateId: candRow.id,
      ...(flags.length > 0 ? { flags } : {}),
      group,
    });
  }

  // ORDER: clean candidates first (by FIT desc), THEN blocker-flagged ("Strong fit, but…", also by FIT
  // desc). Nothing is hidden and nothing is silently reordered — the group boundary IS the stated reason.
  // Score ties broken by id for determinism. Then take the top N.
  scored.sort(
    (a, b) =>
      groupRank(a.group) - groupRank(b.group) ||
      b.fit.score - a.fit.score ||
      a.candidateId.localeCompare(b.candidateId),
  );
  return scored.slice(0, Math.max(0, topN));
}

/** clean before flagged in the display order. */
function groupRank(group: 'clean' | 'flagged' | undefined): number {
  return group === 'flagged' ? 1 : 0;
}

/** Re-export so callers can reference the active threshold without reaching into the fit barrel. */
export { activeMatchedThreshold };
