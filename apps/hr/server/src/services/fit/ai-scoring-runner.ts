/**
 * FIT v3 AI-scoring runner/finalizer (task V3.4) — the BRIDGE between the pure V3.3 AI-evidence
 * service (`fit.ai-evidence.service.ts`) and the `applications` table. It is the unit that BOTH the
 * on-apply `setImmediate` and the catch-up sweep call: it resolves a provisional application's role +
 * profile, asks the AI layer to score the three AI dimensions, and — on a real LLM result — MERGES
 * those three dims into the stored breakdown, recomputes the total, and finalizes the row.
 *
 * HARD RULES (invariants this module upholds):
 *   • It NEVER throws to its caller and NEVER crashes the process — every path is inside one try/catch;
 *     an unexpected error is logged, an attempt is recorded, and the function returns a status string.
 *   • The DETERMINISTIC anchor is absolute: the merge only ever fills the 3 AI rows (earned/reason/
 *     evidence). The 6 deterministic rows are copied through UNTOUCHED. The AI layer can contribute at
 *     most its own ≤40 pts.
 *   • Idempotent: `finalizeAiScore`/`recordAiAttempt` are WHERE `scoring_status='provisional'` guarded
 *     at the repo, and this module ALSO re-reads the row and bails early if it is no longer provisional
 *     (the setImmediate-vs-sweep race guard — belt AND braces).
 *   • Dormancy: a row whose `scoring_version` is not `fit-v3` must NEVER be AI-scored (a v1 row should
 *     not be provisional at all) — it is logged and skipped, never mutated.
 *   • Audit is EVENT-ONLY: the finalize/fail audit payloads carry {roleId, score/attempts, source,
 *     model, reason} — NEVER the prompt or the quoted evidence text.
 *   • No magic numbers: the merge reuses the v3 config's `matchedThreshold`/`deterministicMax`.
 */
import type { CandidateProfile, FitBreakdown, FitDimension } from '@artpark/shared-types';
import type { Db } from '../../db/index.js';
import { writeAudit } from '../../audit/audit-log.js';
import { logError, logInfo } from '../../logger.js';
import { nowIso } from '../../db/ids.js';
import { rowToRole } from '../../db/role-mappers.js';
import { findRoleById } from '../../repositories/roles.repo.js';
import {
  findApplicationById,
  finalizeAiScore,
  recordAiAttempt,
  findProvisionalApplicationsUnderCap,
  resetFailedApplication,
  findFailedApplicationIds,
  AI_SCORING_MAX_ATTEMPTS,
  type ApplicationRow,
} from '../../repositories/applications.repo.js';
import { llmClient, type LlmClient } from '../../integrations/llm/llm-client.js';
import { findCachedAiEvidence } from '../../repositories/ai-evidence.repo.js';
import { FIT_CONFIG_V3, AI_DIMENSIONS_V3, type AiDimensionV3 } from './fit.config.v3.js';
import { scoreCandidateV3, type ScorableProfileV3, type FitBreakdownV3 } from './fit.service.v3.js';
import {
  scoreAiEvidence,
  AI_EVIDENCE_CACHE_VERSION,
  type AiEvidenceProfile,
  type AiEvidenceRole,
  type AiEvidenceDimension,
} from './fit.ai-evidence.service.js';

/**
 * A stored breakdown row may carry an extra `evidence` quote on the AI dimensions (V3.4). The contract
 * `FitDimension` doesn't declare it; we widen it locally for the stored JSON (the field is purely
 * informational — HR renders it, nothing re-scores off it, so it stays out of the strict contract shape).
 */
type FitDimensionWithEvidence = FitDimension & { evidence?: string };

/** The stored breakdown, whose AI rows may carry an `evidence` quote. */
type StoredFitBreakdown = Omit<FitBreakdown, 'breakdown'> & {
  breakdown: FitDimensionWithEvidence[];
};

/** The scoring version a row MUST carry to be eligible for AI finalization. */
const FIT_V3_VERSION = FIT_CONFIG_V3.version; // 'fit-v3'

/** The set of AI dimension keys, for a fast "is this an AI row?" test during the merge. */
const AI_DIMENSION_SET: ReadonlySet<string> = new Set<string>(AI_DIMENSIONS_V3);

/**
 * Per-attempt backoff (SECONDS), indexed by the row's CURRENT `ai_scoring_attempts` count. Attempt 0
 * (never tried) is due immediately; each subsequent retry waits longer, capping at 2h. The sweep reads
 * this in JS against `ai_last_attempt_at` (small volumes; clearer than a `julianday` ladder in SQL).
 */
const BACKOFF_SECONDS: readonly number[] = [0, 60, 300, 1800, 7200];

/** The runner's outcome for one application. */
export type AiScoringOutcome = 'completed' | 'provisional' | 'failed' | 'skipped';

// ---------------------------------------------------------------------------
// Single-application finalizer.
// ---------------------------------------------------------------------------

/**
 * Score the AI dimensions for ONE provisional application and finalize it. The unit BOTH the on-apply
 * `setImmediate` and the sweep call. Wrapped end-to-end in try/catch — it NEVER throws.
 *
 * Returns:
 *   'completed'   — a real LLM score merged in and the row finalized to `complete`.
 *   'provisional' — the LLM was unavailable/failed; an attempt was recorded, still under the cap.
 *   'failed'      — this attempt hit the retry cap; the row is now terminally `failed`.
 *   'skipped'     — nothing to do: row missing, already finalized/failed (race), or not a fit-v3 row.
 */
export async function scoreAiEvidenceAndFinalize(
  db: Db,
  applicationId: string,
  client: LlmClient = llmClient,
): Promise<AiScoringOutcome> {
  try {
    // 1. Load the row.
    const row = findApplicationById(db, applicationId);
    if (!row) return 'skipped';

    // 2. Idempotency guard — a racing writer already finalized/failed it.
    if (row.scoring_status !== 'provisional') return 'skipped';

    // 3. Dormancy guard — a non-fit-v3 row must never be AI-scored. Log and leave it untouched.
    if (row.scoring_version !== FIT_V3_VERSION) {
      logInfo(
        `ai-scoring-runner: skipping application ${row.id} — scoring_version ` +
          `'${row.scoring_version}' is not '${FIT_V3_VERSION}' (dormant; not AI-scorable)`,
      );
      return 'skipped';
    }

    // 4. Resolve the role + profile → build the AI-evidence inputs (mirrors narratives.service).
    const inputs = buildAiInputs(db, row);
    if (!inputs) {
      // The role is missing/unresolvable — treat as a transient failure (record an attempt).
      logError(
        'ai-scoring-runner: role unresolvable',
        `application ${row.id} role ${row.role_id} could not be resolved`,
      );
      return recordAttemptAndClassify(db, row.id, 'api_error', row.role_id);
    }

    // 5. Ask the AI layer (system-driven → no actor).
    const result = await scoreAiEvidence(
      db,
      { profile: inputs.profile, role: inputs.role, actorUserId: null },
      client,
    );

    // 6. Real LLM result → merge + finalize.
    if (result.source === 'llm') {
      const merged = mergeAiDimensions(inputs.provisionalBreakdown, result.dimensions);
      const finalized = finalizeAiScore(db, row.id, {
        fitBreakdownJson: JSON.stringify(merged.breakdown),
        fitScore: merged.score,
        scoringStatus: 'complete',
      });
      // A racing writer finalized it between our guard and here → no-op, no audit.
      if (!finalized) return 'skipped';

      writeAudit(db, {
        actorId: null,
        persona: null,
        action: 'application.ai_scored',
        entityType: 'application',
        entityId: row.id,
        // Event-only — NO evidence/quote text.
        payload: {
          roleId: row.role_id,
          score: merged.score,
          source: 'llm',
          ...(result.model ? { model: result.model } : {}),
        },
      });
      return 'completed';
    }

    // 7. Provisional (LLM unavailable/failed) → record the attempt, classify by whether the cap hit.
    const reason = result.reason ?? 'api_error';
    return recordAttemptAndClassify(db, row.id, reason, row.role_id);
  } catch (err) {
    // The runner must NEVER throw. Log, record an attempt (best-effort), and swallow.
    logError('ai-scoring-runner: unexpected error', err);
    try {
      recordAiAttempt(db, applicationId, nowIso());
    } catch (inner) {
      logError('ai-scoring-runner: failed to record attempt after error', inner);
    }
    return 'provisional';
  }
}

/**
 * Record one failed/transient attempt and classify the outcome by reading the row back: if the cap was
 * hit the row is now `failed` (audit the terminal transition); otherwise it is still `provisional`
 * (log the transient miss, no audit — only the terminal transition is audited).
 */
function recordAttemptAndClassify(
  db: Db,
  id: string,
  reason: string,
  roleId: string,
): AiScoringOutcome {
  const after = recordAiAttempt(db, id, nowIso());
  // A racing writer already moved it off 'provisional' → nothing recorded; treat as skipped.
  if (!after) return 'skipped';

  if (after.scoring_status === 'failed') {
    writeAudit(db, {
      actorId: null,
      persona: null,
      action: 'application.ai_scoring_failed',
      entityType: 'application',
      entityId: id,
      payload: { roleId, reason, attempts: after.ai_scoring_attempts },
    });
    logError(
      'AI scoring failed permanently',
      `application ${id} exhausted ${after.ai_scoring_attempts} attempts (reason: ${reason})`,
    );
    return 'failed';
  }

  // Still provisional — diagnosable log, no audit (only the terminal transition is audited).
  logInfo(
    `ai-scoring-runner: transient AI-scoring miss for application ${id} ` +
      `(reason: ${reason}, attempts: ${after.ai_scoring_attempts}/${AI_SCORING_MAX_ATTEMPTS})`,
  );
  return 'provisional';
}

// ---------------------------------------------------------------------------
// Input resolution (mirrors narratives.service role/profile resolution).
// ---------------------------------------------------------------------------

interface ResolvedAiInputs {
  profile: AiEvidenceProfile;
  role: AiEvidenceRole;
  /** The stored provisional breakdown (9 rows: 6 deterministic filled, 3 AI at earned 0). */
  provisionalBreakdown: FitBreakdown;
}

/**
 * Resolve the role + parse the profile snapshot for a provisional application and build the V3.3
 * AI-evidence inputs (an ALLOW-LISTED profile projection + JD/skills role view). Returns null when the
 * role is missing/unresolvable (a transient condition the caller records an attempt for).
 */
/**
 * Build the V3.3 AI-evidence PROFILE projection (allow-listed evidence fields + cache identity) from a
 * candidate profile. Shared by the application finalizer and the on-demand suggested-matches path so the
 * exact same evidence reaches the LLM / the cache key in both. `candidateId`/`profileVersion` are the
 * cache identity; everything else is the allow-listed evidence the prompt may see.
 */
export function buildAiEvidenceProfile(
  candidateId: string,
  profile: CandidateProfile & { profileVersion?: number },
): AiEvidenceProfile {
  return {
    candidateId,
    profileVersion: profile.profileVersion ?? 0,
    ...(profile.skills ? { skills: profile.skills } : {}),
    ...(profile.workHistory ? { workHistory: profile.workHistory } : {}),
    ...(profile.education ? { education: profile.education } : {}),
    ...(profile.projectLinks ? { projectLinks: profile.projectLinks } : {}),
    ...(profile.projectFiles ? { projectFiles: profile.projectFiles } : {}),
    ...(profile.essays ? { essays: profile.essays } : {}),
  };
}

/** Build the V3.3 AI-evidence ROLE view (JD text + skills) from a full role. Shared, see above. */
export function buildAiEvidenceRole(role: ReturnType<typeof rowToRole>): AiEvidenceRole {
  return {
    id: role.id,
    title: role.title,
    jobFamily: role.jobFamily,
    workMode: role.workMode,
    experience: role.experience,
    ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
    ...(role.requiredSkills !== undefined ? { requiredSkills: role.requiredSkills } : {}),
    ...(role.niceToHaveSkills !== undefined ? { niceToHaveSkills: role.niceToHaveSkills } : {}),
    ...(role.jd !== undefined ? { jd: role.jd } : {}),
  };
}

function buildAiInputs(db: Db, row: ApplicationRow): ResolvedAiInputs | null {
  const roleRow = findRoleById(db, row.role_id);
  if (!roleRow) return null;
  const role = rowToRole(roleRow);

  const profileSnapshot = JSON.parse(row.profile_snapshot_json) as CandidateProfile & {
    profileVersion?: number;
  };
  const provisionalBreakdown = JSON.parse(row.fit_breakdown_json) as FitBreakdown;

  return {
    profile: buildAiEvidenceProfile(row.candidate_id, profileSnapshot),
    role: buildAiEvidenceRole(role),
    provisionalBreakdown,
  };
}

// ---------------------------------------------------------------------------
// The merge — fill ONLY the 3 AI rows, recompute the total, never touch the 6 deterministic rows.
// ---------------------------------------------------------------------------

interface MergeResult {
  breakdown: StoredFitBreakdown;
  score: number;
}

/**
 * Merge the AI-evidence dimensions into the stored provisional breakdown:
 *   • For each of the 9 rows: if it is an AI dimension AND the AI layer produced a matching row, replace
 *     its `earned` + `reason` + attach the `evidence` quote. Every deterministic row is copied THROUGH
 *     UNTOUCHED (deterministic anchor is absolute).
 *   • `score = deterministicSubtotal + sum(AI earned)`, clamped to [0, 100].
 *   • `matched = score >= matchedThreshold` (from the v3 config, not a literal).
 *   • `topReasons` recomputed with the same rule as the v3 scorer (earned>0, desc, top 4).
 */
function mergeAiDimensions(
  provisional: FitBreakdown,
  aiDimensions: AiEvidenceDimension[],
): MergeResult {
  const aiByDim = new Map<AiDimensionV3, AiEvidenceDimension>();
  for (const d of aiDimensions) aiByDim.set(d.dimension, d);

  const mergedRows: FitDimensionWithEvidence[] = provisional.breakdown.map((dimRow) => {
    if (!AI_DIMENSION_SET.has(dimRow.dimension)) return dimRow; // deterministic → untouched.
    const ai = aiByDim.get(dimRow.dimension as AiDimensionV3);
    if (!ai) return dimRow; // no AI row produced for this dim → leave the placeholder.
    return {
      dimension: dimRow.dimension,
      earned: ai.earned,
      max: dimRow.max, // keep the config max — never trust the AI's `max`.
      reason: ai.reason,
      ...(ai.evidence ? { evidence: ai.evidence } : {}),
    };
  });

  // deterministicSubtotal = the sum of every NON-AI row's earned (the anchor, recomputed from the rows
  // so we never depend on a possibly-stale stored subtotal).
  const deterministicSubtotal = mergedRows
    .filter((r) => !AI_DIMENSION_SET.has(r.dimension))
    .reduce((sum, r) => sum + r.earned, 0);
  const aiSubtotal = mergedRows
    .filter((r) => AI_DIMENSION_SET.has(r.dimension))
    .reduce((sum, r) => sum + r.earned, 0);

  const rawScore = deterministicSubtotal + aiSubtotal;
  const score = Math.max(0, Math.min(100, rawScore));
  const matched = score >= FIT_CONFIG_V3.matchedThreshold;

  const breakdown: StoredFitBreakdown = {
    ...provisional,
    score,
    matched,
    breakdown: mergedRows,
    topReasons: pickTopReasons(mergedRows),
  };
  return { breakdown, score };
}

/** Highest-signal EARNED reasons, biggest points first, top 4 (same rule as the v3 scorer). */
function pickTopReasons(breakdown: FitDimensionWithEvidence[]): string[] {
  return breakdown
    .filter((d) => d.earned > 0)
    .slice()
    .sort((a, b) => b.earned - a.earned)
    .slice(0, 4)
    .map((d) => d.reason);
}

// ---------------------------------------------------------------------------
// Off-application v3 scoring — for reads that score a (candidate, role) pair with NO application row
// (suggested-matches). Same scorer, same scale, same threshold, same breakdown as the apply path; the
// only difference is the ANCHOR is the ai_evidence_cache, not an application row.
// ---------------------------------------------------------------------------

/** A full-v3 score for a (candidate, role) pair, plus whether the AI layer has landed yet. */
export interface CachedV3Score {
  /** The 11-dimension breakdown. `complete` → real /100; `provisional` → deterministic /55, AI pending. */
  fit: FitBreakdownV3;
  /** `complete` = cached AI merged in; `provisional` = deterministic only, AI not yet scored for this pair. */
  scoringStatus: 'complete' | 'provisional';
}

/**
 * Score a (candidate, role) pair with the FULL v3 scorer, reading the AI layer from cache ONLY — this is
 * SYNCHRONOUS and makes NO LLM call, so it is safe in a read path. It mirrors exactly what the
 * applications list shows:
 *   • deterministic 7 dims computed now (`scoreCandidateV3`, ≤55),
 *   • if the AI-evidence cache HAS a real score for (candidateId, role, fit-v3, profileVersion) →
 *     merge it in → `complete` /100 (identical to a finalized application),
 *   • else → `provisional` (deterministic only; AI dims stay pending 0), NOT eligible for the Matched
 *     chip. The caller can then trigger the background AI layer for these (the usual provisional→complete
 *     lifecycle), and a later read picks up the now-cached score.
 *
 * `matched` is set by the merge only on the `complete` path; a provisional is never `matched`.
 */
export function scoreCandidateV3Cached(
  db: Db,
  candidateId: string,
  profile: ScorableProfileV3 & { profileVersion?: number } & CandidateProfile,
  role: ReturnType<typeof rowToRole>,
): CachedV3Score {
  const deterministic = scoreCandidateV3(profile, {
    jobFamily: role.jobFamily,
    workMode: role.workMode,
    experience: role.experience,
    ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
    ...(role.salaryBand !== undefined ? { salaryBand: role.salaryBand } : {}),
    ...(role.requiredSkills !== undefined ? { requiredSkills: role.requiredSkills } : {}),
    ...(role.niceToHaveSkills !== undefined ? { niceToHaveSkills: role.niceToHaveSkills } : {}),
  });

  const cached = findCachedAiEvidence(db, {
    candidateId,
    roleId: role.id,
    scoringVersion: AI_EVIDENCE_CACHE_VERSION, // rubric-aware key — MUST match what scoreAiEvidence writes
    profileVersion: profile.profileVersion ?? 0,
  });
  if (!cached) {
    // No AI yet for this pair → provisional (deterministic only). Never `matched` (chip needs complete).
    return { fit: { ...deterministic, matched: false }, scoringStatus: 'provisional' };
  }

  // Cache hit → merge the stored AI dims exactly as the finalizer does, yielding the real /100 score.
  const aiDimensions: AiEvidenceDimension[] = cached.dimensions.map((d) => ({
    dimension: d.dimension as AiDimensionV3,
    earned: d.earned,
    max: d.max,
    reason: d.reason,
    evidence: d.evidence,
  }));
  const merged = mergeAiDimensions(deterministic, aiDimensions);
  return {
    fit: {
      ...deterministic,
      ...merged.breakdown,
      deterministicSubtotal: deterministic.deterministicSubtotal,
    },
    scoringStatus: 'complete',
  };
}

/**
 * STAGE 2 for suggested-matches: fire the AI-evidence layer for a set of (candidate, role) pairs that
 * have no cached score, so a subsequent read renders the real /100 (the usual provisional→complete
 * lifecycle, but anchored on the cache since these candidates have NO application row). `scoreAiEvidence`
 * is cache-first + only caches a REAL result, so this is idempotent and safe to re-run; a failure for one
 * pair never throws. Returns the count that produced a real (cached) score. Bounded by the caller to the
 * suggested top-N, and cached forever, so cost is O(N) per role once.
 */
export async function scoreSuggestedMatchesAi(
  db: Db,
  roleId: string,
  candidates: { candidateId: string; profile: CandidateProfile & { profileVersion?: number } }[],
  client: LlmClient = llmClient,
): Promise<number> {
  if (!client.enabled || candidates.length === 0) return 0;
  const roleRow = findRoleById(db, roleId);
  if (!roleRow) return 0;
  const aiRole = buildAiEvidenceRole(rowToRole(roleRow));

  let scored = 0;
  await Promise.all(
    candidates.map(async ({ candidateId, profile }) => {
      try {
        const result = await scoreAiEvidence(
          db,
          {
            profile: buildAiEvidenceProfile(candidateId, profile),
            role: aiRole,
            actorUserId: null,
          },
          client,
        );
        if (result.source === 'llm') scored += 1;
      } catch (err) {
        logError('scoreSuggestedMatchesAi: pair failed', err);
      }
    }),
  );
  return scored;
}

// ---------------------------------------------------------------------------
// The catch-up sweep.
// ---------------------------------------------------------------------------

/** The tally a sweep returns. */
export interface SweepResult {
  attempted: number;
  completed: number;
  failed: number;
}

/**
 * Sweep every provisional application under the retry cap and finalize the ones whose backoff window
 * has elapsed. Serial (the V3.3 service has its own 3-slot semaphore; serial keeps the sweep ordered +
 * simple). `now` is an injectable ISO string (defaults to `nowIso()`) so tests can pin the backoff
 * clock — the codebase never calls `Date.now()` directly.
 *
 * Backoff: a row is DUE when it has never been attempted (`ai_last_attempt_at` is null) OR at least
 * `BACKOFF_SECONDS[ai_scoring_attempts]` seconds have elapsed since its last attempt.
 */
export async function sweepProvisionalApplications(
  db: Db,
  client: LlmClient = llmClient,
  now: string = nowIso(),
): Promise<SweepResult> {
  const nowMs = Date.parse(now);
  const candidates = findProvisionalApplicationsUnderCap(db);
  const due = candidates.filter((row) => isDue(row, nowMs));

  const tally: SweepResult = { attempted: 0, completed: 0, failed: 0 };
  for (const row of due) {
    tally.attempted += 1;
    const outcome = await scoreAiEvidenceAndFinalize(db, row.id, client);
    if (outcome === 'completed') tally.completed += 1;
    else if (outcome === 'failed') tally.failed += 1;
  }

  logInfo(
    `ai-scoring-runner: sweep finished — attempted ${tally.attempted}, completed ${tally.completed}, ` +
      `failed ${tally.failed} (${due.length}/${candidates.length} rows were due)`,
  );
  return tally;
}

/** True when a provisional row's backoff window has elapsed (or it has never been attempted). */
function isDue(row: ApplicationRow, nowMs: number): boolean {
  if (!row.ai_last_attempt_at) return true; // never attempted → immediately due.
  const idx = Math.min(row.ai_scoring_attempts, BACKOFF_SECONDS.length - 1);
  const waitSeconds = BACKOFF_SECONDS[idx] ?? BACKOFF_SECONDS[BACKOFF_SECONDS.length - 1] ?? 0;
  const lastMs = Date.parse(row.ai_last_attempt_at);
  return nowMs - lastMs >= waitSeconds * 1000;
}

// ---------------------------------------------------------------------------
// Ops re-drive (HR-invisible) — recover `failed` rows after a provider outage.
// ---------------------------------------------------------------------------

/** The result of an ops re-drive: how many `failed` rows were reset, and the sweep tally that followed. */
export interface RedriveResult {
  reset: number;
  sweep: SweepResult;
}

/**
 * OPS-ONLY (never the HR/candidate API): reset `failed` applications back to `provisional` with a clean
 * attempt count, then immediately run a sweep to re-score them. `'failed'` is terminal for the machine
 * (the retry cap stops the loop) but recoverable by a human once the provider is healthy again. Pass a
 * single `applicationId` to re-drive one row, or omit it to re-drive EVERY failed row. Rows not in the
 * `failed` state are left untouched (the repo reset is `WHERE scoring_status='failed'`-guarded).
 */
export async function redriveFailedApplications(
  db: Db,
  applicationId?: string,
  client: LlmClient = llmClient,
): Promise<RedriveResult> {
  const ids = applicationId ? [applicationId] : findFailedApplicationIds(db);
  let reset = 0;
  for (const id of ids) {
    if (resetFailedApplication(db, id)) reset += 1;
  }
  logInfo(`ai-scoring-runner: ops re-drive reset ${reset} failed application(s) → provisional`);
  const sweep = await sweepProvisionalApplications(db, client);
  return { reset, sweep };
}
