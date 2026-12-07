/**
 * External wizard "category" → WTW `JobFamily` mapping (candidate go-live derivation).
 *
 * The v8 talent wizard (step 3) asks candidates which broad AREAS interest them, from a short
 * public-facing list — NOT the ~10 internal WTW families HR posts roles against:
 *
 *   EXT_CATEGORIES = ['Engineering', 'Research', 'Product & Design',
 *                     'Operations & Business', 'Leadership']
 *   (docs/prototypes/ARTPARK_Talent_Engine_Demo_v8.html, `Step3`, EXT_CATEGORIES)
 *
 * FIT scores a candidate's `jobFamilies` (WTW codes) against a role's `job_family`, so at go-live
 * the server must translate those external categories into WTW families. The v8 prototype ships NO
 * such mapping — the seed candidates carry hand-authored `jobFamilies`. This map is therefore a
 * Session-A DESIGN JUDGEMENT (flagged to the human), not a port. It is intentionally BROAD: a
 * candidate who picks "Engineering" is a plausible match for every engineering family, so we widen
 * to all of them rather than guess a single one — FIT's other dimensions (sub-family, track,
 * experience, culture) do the fine-grained ranking. Widening avoids false-negative exclusions,
 * which invariant #2 (never auto-reject) favours.
 *
 * Sub-families are NOT derived here: the wizard never collects sub-family granularity, so go-live
 * leaves `subFamilies` empty (the FIT sub-family dimension simply earns 0 for wizard-built profiles
 * until a future step captures it — additive, non-breaking).
 *
 * Keep this list in lockstep with `EXT_CATEGORIES` in the v8 talent wizard. The compile-time guard
 * below and `category-map.test.ts` fail if a mapped family drifts from the taxonomy.
 */
import type { JobFamily } from './api-types.js';
import { ALL_JOB_FAMILIES, isJobFamily } from './taxonomy.js';

/** The five external areas offered by the v8 wizard (step 3). Verbatim from the prototype. */
export const EXTERNAL_CATEGORIES = [
  'Engineering',
  'Research',
  'Product & Design',
  'Operations & Business',
  'Leadership',
] as const;

/** One of the wizard's external area labels. */
export type ExternalCategory = (typeof EXTERNAL_CATEGORIES)[number];

/**
 * External area → the WTW families it plausibly spans. Broad by design (see file header). Each
 * value is a subset of `ALL_JOB_FAMILIES`; the guard below asserts every entry is a real family.
 */
export const CATEGORY_TO_FAMILIES: Readonly<Record<ExternalCategory, readonly JobFamily[]>> = {
  Engineering: [
    'Software, AI & Computational Engineering',
    'Systems, Hardware & Advanced Engineering',
    'Manufacturing, Supply Chain & Deployment Engineering',
    'Productization & Technology Development',
  ],
  Research: [
    'Applied Research & Scientific Development',
    'Software, AI & Computational Engineering',
  ],
  'Product & Design': [
    'Design, Human Factors & User Experience',
    'Productization & Technology Development',
    'Program, Portfolio & R&D Operations',
  ],
  'Operations & Business': [
    'People, Finance & Innovation Enablement',
    'Customer Discovery, Partnerships & Technical Advisory',
    'Program, Portfolio & R&D Operations',
  ],
  Leadership: ['Executive Leadership, Strategy & Venture Creation'],
};

/**
 * Derive the WTW `JobFamily[]` for a candidate from their chosen wizard categories. Unknown/foreign
 * category strings are ignored (defensive — the wizard constrains input, but go-live must not throw
 * on stale drafts). Result is de-duplicated and returned in `ALL_JOB_FAMILIES` order for stability.
 */
export function deriveJobFamilies(categories: readonly string[]): JobFamily[] {
  const chosen = new Set<JobFamily>();
  for (const c of categories) {
    const families = CATEGORY_TO_FAMILIES[c as ExternalCategory];
    if (families) for (const f of families) chosen.add(f);
  }
  return ALL_JOB_FAMILIES.filter((f) => chosen.has(f));
}

// Compile-time guard: every mapped family must be a real WTW family. Runs at module load so a typo
// in CATEGORY_TO_FAMILIES fails the build/first-import, not silently at runtime.
for (const families of Object.values(CATEGORY_TO_FAMILIES)) {
  for (const f of families) {
    const family: string = f;
    if (!isJobFamily(family)) {
      throw new Error(`CATEGORY_TO_FAMILIES maps to unknown JobFamily "${family}"`);
    }
  }
}
