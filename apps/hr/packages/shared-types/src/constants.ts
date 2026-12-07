/**
 * Cross-cutting constants shared by the server and both SPAs. Values that also appear in the
 * contract (e.g. the FIT config) must match it; the authoritative FIT config file lands in the
 * FIT service (task 2.A.1) and is exposed via `GET /fit/config`.
 */

/** Scoring config version stamped onto every application (invariant #1). Matches `fit.version`. */
export const SCORING_VERSION = 'fit-v1' as const;

/** FIT score at/above which an application is "Matched" (contract `FitConfig.matchedThreshold`). */
export const MATCHED_THRESHOLD = 70 as const;
