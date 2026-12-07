/**
 * @artpark/shared-types — the typed mirror of the API contract + the WTW taxonomy.
 *
 * - API types are GENERATED from `docs/openapi.yaml` (`src/generated/openapi.ts`) and surfaced as
 *   clean named aliases in `./api-types` — they match the contract exactly by construction.
 * - The WTW taxonomy (`./taxonomy`) is ported verbatim from the v8 hiring file; it is the source
 *   of truth for the family→sub-family nesting the flat contract enums can't express.
 * - `./constants` holds cross-cutting values (scoring version, matched threshold).
 *
 * Regenerate the API types after any contract change: `npm run gen:types -w @artpark/shared-types`.
 */
export * from './api-types.js';
export * from './taxonomy.js';
export * from './category-map.js';
export * from './constants.js';
