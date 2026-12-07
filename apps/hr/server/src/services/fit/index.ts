/**
 * Public surface of the FIT service. Consumers (applications service, roles/matched, /fit/config)
 * import from here, not the individual files.
 */
// fit-v1 scorer. Exported under an EXPLICIT `V1` name so it can never be imported by accident where the
// ACTIVE scorer (fit-v3) is meant — it is used ONLY for: historical fit-v1 application rows, the
// `activeScoringMode()==='v1'` fallback, the demo seed fixtures, the narrative, and the v3 calibration
// comparison. The active-scorer path is `scoreCandidateV3` / `scoreCandidateV3Cached`. Do NOT add a new
// caller of this without a deliberate reason (see the "one active scorer" note in matches.service.ts).
export { scoreCandidate as scoreCandidateV1 } from './fit.service.js';
export type {
  ScorableProfile as ScorableProfileV1,
  ScorableRole as ScorableRoleV1,
} from './fit.service.js';
export { FIT_CONFIG_V1, DIMENSION_MAX, toContractFitConfig } from './fit.config.js';
export type { FitConfigV1 } from './fit.config.js';

// FIT v3 — NEW, PARALLEL deterministic scorer (task V3.2). Additive; v1 exports above are unchanged.
export { scoreCandidateV3 } from './fit.service.v3.js';
export type { ScorableProfileV3, ScorableRoleV3, FitBreakdownV3 } from './fit.service.v3.js';
export {
  FIT_CONFIG_V3,
  DIMENSION_MAX_V3,
  DIMENSION_KIND_V3,
  AI_DIMENSIONS_V3,
} from './fit.config.v3.js';
import { FIT_CONFIG_V3 } from './fit.config.v3.js';

/**
 * The ACTIVE "Matched" threshold — the single source of truth for "is this application matched?" across
 * the app (suggested-matches, the dashboard matched-count, the roles-list matched-count). Reads the
 * active scoring config so a threshold change lands in ONE place. Since the scorer is fit-v3, this is
 * the v3 config's `matchedThreshold` (74 — the project/ownership-evidence cut from the real People &
 * Culture Lead cohort; calibrated on ONE homogeneous cohort, re-check on a 2nd real cohort before
 * treating as universal. See docs/plans/FIT_V3_REAL_CALIBRATION.md). Old fit-v1 rows keep their stored
 * `matched` boolean (immutable); this bar governs NEW v3 scores + counts.
 */
export function activeMatchedThreshold(): number {
  return FIT_CONFIG_V3.matchedThreshold;
}
export type {
  FitConfigV3,
  FitDimensionConfigV3,
  DimensionV3,
  DeterministicDimensionV3,
  AiDimensionV3,
  DimensionKindV3,
} from './fit.config.v3.js';

// FIT v3 AI-evidence layer (task V3.3) — the LLM-scored half (work_relevance/project_impact/
// education_relevance). Injectable + cached; never touches the deterministic 60.
export { scoreAiEvidence } from './fit.ai-evidence.service.js';
export type {
  AiEvidenceResult,
  AiEvidenceFailureReason,
  AiEvidenceDimension,
  AiEvidenceProfile,
  AiEvidenceRole,
  ScoreAiEvidenceInput,
  SafeAiEvidenceProfile,
  SafeAiEvidenceRole,
} from './fit.ai-evidence.service.js';
export {
  buildAiEvidencePrompt,
  toSafeAiEvidenceProfile,
  toSafeAiEvidenceRole,
  AI_EVIDENCE_SYSTEM_PROMPT,
} from './fit.ai-evidence.service.js';

// FIT v3 AI-scoring runner/finalizer (task V3.4) — bridges the AI-evidence service to the applications
// table. Called by the on-apply setImmediate and the catch-up sweep. Never throws; deterministic anchor
// is absolute (the merge only fills the 3 AI dims).
export {
  scoreAiEvidenceAndFinalize,
  sweepProvisionalApplications,
  redriveFailedApplications,
  scoreCandidateV3Cached,
  scoreSuggestedMatchesAi,
} from './ai-scoring-runner.js';
export type {
  AiScoringOutcome,
  SweepResult,
  RedriveResult,
  CachedV3Score,
} from './ai-scoring-runner.js';
