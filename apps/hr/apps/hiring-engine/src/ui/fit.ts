/**
 * FIT presentation helpers — the label + colour layer for rendering a `FitBreakdown` the API
 * returns. This is a PRESENTATION layer only: it maps the contract's dimension CODE keys to the v8
 * display labels and picks a colour from the score/points. It NEVER computes or alters a score
 * (invariant #3) — `earned`/`max`/`reason`/`score` are rendered verbatim from the API.
 *
 * The dimension labels mirror the v8 CandidateModal's `computeMatch()` labels (Job Family match,
 * Sub-Family precise, …); the code→label map is the single edge translation.
 */
import type { FitDimension } from '@artpark/shared-types';

/** Contract dimension key → display label. Covers the v1 keys + the FIT v3 keys (1.5.0 + 1.9.0). */
export const DIMENSION_LABELS: Record<FitDimension['dimension'], string> = {
  // v1 dimensions
  job_family: 'Job Family match',
  sub_family: 'Sub-Family precise',
  track: 'Open to ARTPARK track',
  work_mode: 'Work mode fit',
  experience: 'Experience level',
  salary: 'Salary fit',
  culture: 'Culture fit',
  notice: 'Notice period',
  location: 'Location fit',
  // v3 dimensions
  skills: 'Skills match',
  logistics: 'Logistics fit', // retained for historical stored breakdowns; superseded by practical_fit
  practical_fit: 'Practical fit',
  environment_background: 'Environment background',
  family_tags: 'Job family fit',
  profile_signal: 'Profile completeness',
  work_relevance: 'Work relevance (AI)',
  project_impact: 'Projects & impact (AI)',
  culture_environment: 'Culture & initiative (AI)',
  education_relevance: 'Education relevance (AI)',
};

export const dimensionLabel = (d: FitDimension['dimension']): string => DIMENSION_LABELS[d] ?? d;

/**
 * The v8 score colour ramp (DISPLAY only): ≥80 green, ≥60 blue, else muted. Note this is a visual
 * emphasis ramp and is DISTINCT from the contract's `matched` threshold of 70 — a score of 72 is
 * "Matched" (chip shown) yet still rendered in blue here, exactly as v8 did.
 */
export function scoreColor(score: number): string {
  if (score >= 80) return 'var(--art-green)';
  if (score >= 60) return 'var(--art-blue)';
  return 'var(--text-muted)';
}

/** A dimension's bar/label colour by how much of its max it earned (full → green, partial → blue). */
export function dimensionColor(earned: number, max: number): string {
  if (max > 0 && earned >= max) return 'var(--art-green)';
  if (earned > 0) return 'var(--art-blue)';
  return 'var(--text-soft)';
}

/** The tick glyph v8 shows beside a dimension in the compact list (✓ full / ~ partial / · none). */
export function dimensionTick(earned: number, max: number): string {
  if (max > 0 && earned >= max) return '✓';
  if (earned > 0) return '~';
  return '·';
}

/** The Matched threshold (contract): a FIT score ≥ 70 shows the "Matched" chip. */
export const MATCHED_THRESHOLD = 70;

/**
 * Which scoring-state panel an application's FIT should render (V3.4). Distinct from
 * `fit.profileIncomplete` (no profile to score at all) — this is about the FIT-v3 AI layer's progress:
 *   • `scored`      — the score is final (`complete`); render the normal breakdown + (if ≥70) Matched.
 *   • `provisional` — the deterministic layer is in, the AI layer is still computing; show "AI scoring
 *                     in progress" over the deterministic subtotal (/60), NEVER a Matched chip.
 *   • `failed`      — the AI layer gave up (provider outage); show the calm "AI evaluation unavailable"
 *                     copy over the deterministic subtotal (/60), NEVER a Matched chip.
 * `profileIncomplete` still takes precedence over all of these (handled separately by the caller).
 */
export type FitScoringState = 'scored' | 'provisional' | 'failed';

/** Map the contract `scoringStatus` to the render state. Absent/`complete` → `scored`. */
export function fitScoringState(scoringStatus?: string): FitScoringState {
  if (scoringStatus === 'provisional') return 'provisional';
  if (scoringStatus === 'failed') return 'failed';
  return 'scored';
}

/** The FIT v3 AI-evidence dimension keys — pending (earned 0) while a v3 application is not yet scored. */
const AI_DIMENSION_KEYS: ReadonlySet<string> = new Set([
  'work_relevance',
  'project_impact',
  'culture_environment',
  'education_relevance',
]);

/** True for a dimension whose points come from the AI-evidence layer (0 while provisional/failed). */
export const isAiDimension = (dimension: string): boolean => AI_DIMENSION_KEYS.has(dimension);

/**
 * The dimensions to RENDER for a given scoring state. While provisional/failed the AI dimensions are
 * still `earned: 0` placeholders — showing them as `0/40` bars reads as "scored zero on projects", the
 * exact weak-score misread this feature prevents — so they are OMITTED until the score is `scored`. The
 * deterministic dimensions (which actually sum to the /60) always render. Never mutates the input.
 */
export function visibleDimensions<T extends { dimension: string }>(
  breakdown: readonly T[],
  state: FitScoringState,
): T[] {
  if (state === 'scored') return breakdown.slice();
  return breakdown.filter((d) => !isAiDimension(d.dimension));
}

/**
 * The deterministic denominator shown while a v3 application is provisional/failed — the AI layer's
 * 45 pts are not yet counted, so the score is out of the deterministic maximum (55), not 100. This is a
 * DISPLAY constant mirroring `fit.config.v3.json`'s `deterministicMax`; the UI never computes a score.
 */
export const DETERMINISTIC_MAX_V3 = 55;

/** Human copy for a non-`scored` FIT panel. `null` for `scored` (the normal breakdown renders instead). */
export function scoringStateCopy(state: FitScoringState): { eyebrow: string; body: string } | null {
  if (state === 'provisional') {
    return {
      eyebrow: 'AI SCORING IN PROGRESS',
      body: `Profile facts scored — the AI evaluation of work, projects, culture and education is still running.`,
    };
  }
  if (state === 'failed') {
    return {
      eyebrow: 'AI EVALUATION UNAVAILABLE',
      body: `Score based on profile facts; the AI evaluation couldn’t be completed.`,
    };
  }
  return null;
}
