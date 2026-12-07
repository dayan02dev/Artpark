/**
 * FIT v3 config loader (task V3.2). Mirrors the v1 pattern (`fit.config.ts`): the frozen point split
 * lives in `fit.config.v3.json`; this module imports, freezes, and exposes it typed. Nothing
 * recomputes the maxima — the v3 scorer reads this one object so the split can never drift.
 *
 * v3 is a NEW, PARALLEL scorer (`scoring_version = 'fit-v3'`). It does NOT reuse the v1 nine
 * dimensions; it has SEVEN deterministic dimensions (skills 18 · experience 9 · salary 7 ·
 * practical_fit 7 · environment_background 6 · family_tags 5 · profile_signal 3 = 55) plus FOUR AI
 * dimensions (work_relevance 18 · project_impact 13 · culture_environment 9 · education_relevance 5
 * = 45) → 100 total. `practical_fit` was renamed from `logistics`; `environment_background` (det) +
 * `culture_environment` (AI) are the two halves of the culture-as-EVIDENCE dimension (15 pts total).
 *
 * The v3 dimension keys are declared as a v3-LOCAL string-union here and mirrored in the contract's
 * `FitDimension.dimension` enum, so the emitted breakdown is fully contract-conformant (shape AND
 * vocabulary). The old `logistics` key stays in the contract enum (historical stored breakdowns still
 * carry it) but is no longer emitted by the v3 scorer.
 */
import configJson from './fit.config.v3.json' with { type: 'json' };

/** The v3 deterministic dimension keys (55 pts). */
export type DeterministicDimensionV3 =
  | 'skills'
  | 'experience'
  | 'salary'
  | 'practical_fit'
  | 'environment_background'
  | 'family_tags'
  | 'profile_signal';

/** The v3 AI dimension keys (45 pts) — scored by the AI-evidence layer; emitted as pending placeholders. */
export type AiDimensionV3 =
  'work_relevance' | 'project_impact' | 'culture_environment' | 'education_relevance';

/** Every v3 dimension key. */
export type DimensionV3 = DeterministicDimensionV3 | AiDimensionV3;

/** `deterministic` = scored now; `ai_pending` = emitted at earned 0, filled by a later task. */
export type DimensionKindV3 = 'deterministic' | 'ai_pending';

/** One dimension entry as stored in `fit.config.v3.json`. */
export interface FitDimensionConfigV3 {
  dimension: DimensionV3;
  max: number;
  kind: DimensionKindV3;
  notes: string;
}

/** The v3 config as stored on disk. */
export interface FitConfigV3 {
  version: 'fit-v3';
  matchedThreshold: number;
  /** The sum of the deterministic dimensions' maxima (the ≤60 cap this task can compute). */
  deterministicMax: number;
  dimensions: FitDimensionConfigV3[];
}

/** The frozen v3 FIT config. `Object.freeze` makes the exported value immutable. */
export const FIT_CONFIG_V3: FitConfigV3 = Object.freeze(configJson as FitConfigV3);

/** dimension → max points, taken from the config (never hard-coded in the scorer). */
export const DIMENSION_MAX_V3: Readonly<Record<DimensionV3, number>> = Object.freeze(
  Object.fromEntries(FIT_CONFIG_V3.dimensions.map((d) => [d.dimension, d.max])) as Record<
    DimensionV3,
    number
  >,
);

/** dimension → kind, so the scorer knows which to compute vs emit as a pending placeholder. */
export const DIMENSION_KIND_V3: Readonly<Record<DimensionV3, DimensionKindV3>> = Object.freeze(
  Object.fromEntries(FIT_CONFIG_V3.dimensions.map((d) => [d.dimension, d.kind])) as Record<
    DimensionV3,
    DimensionKindV3
  >,
);

/** The AI dimension keys, in config order — the placeholders the scorer emits at earned 0. */
export const AI_DIMENSIONS_V3: readonly AiDimensionV3[] = FIT_CONFIG_V3.dimensions
  .filter((d) => d.kind === 'ai_pending')
  .map((d) => d.dimension as AiDimensionV3);
