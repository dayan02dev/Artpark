/**
 * FIT v1 config loader. The frozen config lives in `fit.config.v1.json` (the single source of
 * truth per CLAUDE.md and the contract's `GET /fit/config`); this module imports it, freezes it, and
 * exposes it typed. Nothing recomputes the maxima — the scorer and the config endpoint both read this
 * one object so they can never drift.
 *
 * The JSON carries one field beyond the public `FitConfig` contract shape: `statusNudge` (the
 * internal `exploring` penalty). It is part of the frozen scoring rules but not surfaced by
 * `GET /fit/config`, so `toContractFitConfig()` strips it to the exact contract shape for the wire.
 */
import type { FitConfig } from '@artpark/shared-types';
import configJson from './fit.config.v1.json' with { type: 'json' };

/** The v1 config as stored on disk: the public `FitConfig` plus the internal status nudge. */
export type FitConfigV1 = FitConfig & {
  statusNudge: {
    notes?: string;
    /** Points added to the total for a candidate whose searchStatus is `exploring` (negative). */
    exploring: number;
  };
};

/** The frozen v1 FIT config (internal shape). `Object.freeze` makes the exported value immutable. */
export const FIT_CONFIG_V1: FitConfigV1 = Object.freeze(configJson as FitConfigV1);

/** Convenience: dimension → max points, taken from the config (never hard-coded elsewhere). */
export const DIMENSION_MAX: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(FIT_CONFIG_V1.dimensions.map((d) => [d.dimension, d.max])),
);

/** The exact public `FitConfig` shape returned by `GET /fit/config` — internal `statusNudge` removed. */
export function toContractFitConfig(): FitConfig {
  const { version, matchedThreshold, dimensions } = FIT_CONFIG_V1;
  return { version, matchedThreshold, dimensions };
}
