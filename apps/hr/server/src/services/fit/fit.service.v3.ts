/**
 * FIT scoring service v3 — the DETERMINISTIC layer (task V3.2). A NEW, PARALLEL scorer alongside the
 * frozen v1 (`fit.service.ts`, untouched). `version = 'fit-v3'`.
 *
 * This module computes the SEVEN deterministic dimensions (55 pts) and emits the FOUR AI dimensions as
 * PENDING placeholders (earned 0, real max) so the /100 structure is visible in the breakdown. The AI
 * layer fills the AI dims via the async flow — `scoreCandidateV3()` therefore returns the
 * deterministic result now, and its `deterministicSubtotal` (≤55) is the cap a caller can read.
 *
 *   skills 18 · experience 9 · salary 7 · practical_fit 7 · environment_background 6 · family_tags 5 ·
 *   profile_signal 3  = 55
 *   work_relevance 18 · project_impact 13 · culture_environment 9 · education_relevance 5 (AI, pending) = 45
 *
 * Pure and deterministic: same inputs → same `FitBreakdown`. Never throws on missing optional
 * fields; absent data degrades to the documented neutral credit, never a crash. Every dimension
 * emits a human `reason` sentence for BOTH the earned and not-earned case, like v1.
 */
import type {
  FitBreakdown,
  FitDimension,
  CandidateProfile,
  Role,
  ExperienceLevel,
  ExperienceBand,
  JobFamily,
} from '@artpark/shared-types';
import { deriveJobFamilies } from '@artpark/shared-types';
import {
  FIT_CONFIG_V3,
  DIMENSION_MAX_V3,
  AI_DIMENSIONS_V3,
  type DimensionV3,
} from './fit.config.v3.js';

/** Role fields the v3 scorer reads. Works for HR `Role`; salary/skills absent on public shapes. */
export type ScorableRoleV3 = Pick<Role, 'jobFamily' | 'subFamily' | 'workMode' | 'experience'> & {
  salaryBand?: Role['salaryBand'];
  requiredSkills?: Role['requiredSkills'];
  niceToHaveSkills?: Role['niceToHaveSkills'];
};

/** Candidate profile fields the v3 scorer reads. A subset of the canonical `CandidateProfile`. */
export type ScorableProfileV3 = Pick<
  CandidateProfile,
  | 'jobFamilies'
  | 'subFamilies'
  | 'workModes'
  | 'experience'
  | 'expectedCtc'
  | 'notice'
  | 'city'
  | 'skills'
  | 'workHistory'
  | 'categories'
  | 'resumeUploaded'
  | 'projectLinks'
  | 'projectFiles'
  | 'tagline'
  | 'affiliation'
  | 'environments'
  | 'ecosystemExposure'
>;

/** The full v3 result: the contract `FitBreakdown` plus the deterministic-only subtotal (≤55). */
export interface FitBreakdownV3 extends FitBreakdown {
  /** Sum of the deterministic dimensions' earned points. Never exceeds `FIT_CONFIG_V3.deterministicMax` (55). */
  deterministicSubtotal: number;
}

const V = FIT_CONFIG_V3.version;

// ---------------------------------------------------------------------------
// Skills — fuzzy, alias-normalized matching.
// ---------------------------------------------------------------------------

/**
 * Alias table → a canonical token. Both sides of each pair (and every listed variant) normalize to
 * the same canonical string, so PyTorch/pytorch, ROS2/"ros 2", Node.js/nodejs, JS/JavaScript,
 * TS/TypeScript, ML/"Machine Learning", k8s/Kubernetes all match. Extend as new roles need it —
 * this is intentionally small and hand-curated, not a thesaurus.
 */
const SKILL_ALIASES: Readonly<Record<string, string>> = {
  pytorch: 'pytorch',
  torch: 'pytorch',
  ros2: 'ros2',
  'ros 2': 'ros2',
  ros: 'ros',
  'node.js': 'node',
  nodejs: 'node',
  node: 'node',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  ml: 'machinelearning',
  'machine learning': 'machinelearning',
  k8s: 'kubernetes',
  kubernetes: 'kubernetes',
  tensorflow: 'tensorflow',
  tf: 'tensorflow',
  'c++': 'cpp',
  cpp: 'cpp',
  'c plus plus': 'cpp',
};

/**
 * Normalize one skill token: lowercase, collapse whitespace, then map through the alias table. A
 * token not in the table normalizes to its lowercased/trimmed self (so exact-but-different-case
 * still matches). Punctuation is preserved only where it distinguishes tokens the alias table keys
 * on (e.g. "node.js"); everything else trims to a stable comparable key.
 */
function normalizeSkill(raw: string): string {
  const lowered = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (SKILL_ALIASES[lowered]) return SKILL_ALIASES[lowered];
  // Try a punctuation-stripped variant against the alias table (e.g. "ros-2" → "ros 2" key form).
  const spaced = lowered
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (SKILL_ALIASES[spaced]) return SKILL_ALIASES[spaced];
  // Fall back to a whitespace/punctuation-free key so "Node JS" ≈ "nodejs" ≈ "node.js".
  const collapsed = lowered.replace(/[\s._-]+/g, '');
  return SKILL_ALIASES[collapsed] ?? collapsed;
}

/** Build the set of normalized skill tokens a candidate demonstrably has. */
function candidateSkillSet(profile: ScorableProfileV3): Set<string> {
  const set = new Set<string>();
  for (const s of profile.skills ?? []) {
    if (s && s.trim()) set.add(normalizeSkill(s));
  }
  // Skills mentioned in work-history descriptions count too. We match role skills AGAINST the
  // free text (substring of the normalized description), so we don't tokenize the prose here — see
  // matchedProportion(), which also scans workHistory text.
  return set;
}

/** The concatenated, normalized work-history free text (titles + descriptions), for substring scans. */
function workHistoryText(profile: ScorableProfileV3): string {
  return (profile.workHistory ?? [])
    .map((w) => `${w.title ?? ''} ${w.description ?? ''}`)
    .join(' • ')
    .toLowerCase();
}

/**
 * Proportion (0–1) of `roleSkills` the candidate matches, fuzzily. A role skill counts as matched
 * when its normalized token is in the candidate's normalized skill set, OR when its normalized
 * whitespace-free form appears as a substring of the normalized work-history text (so a skill named
 * in a job description earns credit even if not ticked in skills[]).
 */
function matchedProportion(
  roleSkills: readonly string[],
  candSet: Set<string>,
  whText: string,
): { matched: number; total: number } {
  const total = roleSkills.length;
  if (total === 0) return { matched: 0, total: 0 };
  let matched = 0;
  const whCollapsed = whText.replace(/[\s._-]+/g, '');
  for (const rs of roleSkills) {
    const norm = normalizeSkill(rs);
    if (candSet.has(norm)) {
      matched += 1;
      continue;
    }
    // Substring scan against work-history text (both normalized/whitespace-free).
    if (norm.length >= 2 && whCollapsed.includes(norm)) {
      matched += 1;
    }
  }
  return { matched, total };
}

/**
 * Concave, denominator-capped "coverage" credit in [0,1] for `matched` of `total` role skills.
 *
 * Two problems the old raw `matched/total` had: (1) a long LLM-expanded required list (8+ items)
 * DILUTED a candidate who clearly has the core competency — 3/8 gave 0.375; (2) it was purely
 * linear, so strong-but-partial overlap was under-rewarded. This fixes both:
 *   • CAP the effective denominator at `COVERAGE_DENOM_CAP` (5) so an 8-item list can't dilute — a
 *     candidate covering the first ~5 core skills reads as full coverage;
 *   • apply a CONCAVE `sqrt` shape so partial coverage reaches most of the credit fast (diminishing
 *     returns), reflecting that the first few core-skill matches carry most of the signal.
 *
 * Properties (all required by the re-tune): 0 matches → 0; matching the full list → 1 (full credit
 * preserved); strictly MONOTONIC in `matched` (more matches never earn fewer points). Worked example:
 * 3 matches of an 8-item required list → effective 3/min(8,5)=0.6 → sqrt(0.6)=0.775 → 0.775×15 ≈
 * 11.6/15 (vs the old 3/8×15 ≈ 5.6/15).
 */
const COVERAGE_DENOM_CAP = 5;
function coverageCredit(matched: number, total: number): number {
  if (total <= 0) return 0;
  if (matched <= 0) return 0;
  // A candidate who matches the WHOLE declared list always earns full credit, even if the list is
  // shorter than the cap — never let the cap penalise a fully-covered short list.
  if (matched >= total) return 1;
  const denom = Math.min(total, COVERAGE_DENOM_CAP);
  const effective = Math.min(1, matched / denom);
  return Math.sqrt(effective);
}

/**
 * Skills dimension (20). Required matches fill up to REQUIRED_MAX (15), nice-to-have up to
 * NICE_MAX (5). Each contribution uses a CONCAVE, denominator-capped "coverage" curve
 * (`coverageCredit`) rather than a raw linear proportion, so a candidate with strong-but-partial
 * overlap against a long (LLM-expanded) required list can still earn most of the cap. If the role
 * declares NEITHER list, award a NEUTRAL score (12/20) — a role that hasn't set skills yet isn't a
 * signal against the candidate.
 */
function skillsFit(
  role: ScorableRoleV3,
  profile: ScorableProfileV3,
): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['skills'];
  // Nice-to-have fills ~2/9 of the max; required fills the remainder. Neutral (no lists) ~2/3. Scaled
  // off `max` so a config change to the skills weight never leaves these literals stale (18 → req 14,
  // nice 4, neutral 12).
  const NICE_MAX = Math.round(max * (2 / 9));
  const REQUIRED_MAX = max - NICE_MAX;
  const NEUTRAL = Math.round(max * (2 / 3));
  const required = role.requiredSkills ?? [];
  const nice = role.niceToHaveSkills ?? [];

  if (required.length === 0 && nice.length === 0) {
    return {
      earned: NEUTRAL,
      reason: `Role has no required or nice-to-have skills set yet — scored at a neutral ${NEUTRAL}/${max}.`,
    };
  }

  const candSet = candidateSkillSet(profile);
  const whText = workHistoryText(profile);
  const req = matchedProportion(required, candSet, whText);
  const nth = matchedProportion(nice, candSet, whText);

  // A role with no required list (only nice-to-haves) shouldn't lose the required points — award them
  // in full so the candidate isn't penalised for a list the role never set (mirrors the nice=0 branch).
  const reqPoints =
    req.total > 0 ? coverageCredit(req.matched, req.total) * REQUIRED_MAX : REQUIRED_MAX;
  const nicePoints = nth.total > 0 ? coverageCredit(nth.matched, nth.total) * NICE_MAX : 0;
  const earned = Math.round(reqPoints + nicePoints);

  const parts: string[] = [];
  if (req.total > 0) parts.push(`${req.matched}/${req.total} required skills`);
  if (nth.total > 0) parts.push(`${nth.matched}/${nth.total} nice-to-have skills`);
  const summary = parts.join(' and ');
  const allMatched =
    (req.total === 0 || req.matched === req.total) &&
    (nth.total === 0 || nth.matched === nth.total);
  const noneMatched = req.matched === 0 && nth.matched === 0;
  const reason = allMatched
    ? `Matches all of the role's skills (${summary}).`
    : noneMatched
      ? `Matches none of the role's skills (${summary}).`
      : `Matches ${summary} — strong overlap on the core, credited generously.`;
  return { earned, reason };
}

// ---------------------------------------------------------------------------
// Experience — smooth curve.
// ---------------------------------------------------------------------------

/**
 * Candidate `ExperienceLevel` → representative years. Identical mapping to v1's `experienceYears()`
 * (re-declared here so v3 stays self-contained and never imports from the frozen v1 module). Exported so
 * the flags engine judges experience-vs-band with the EXACT same mapping the scorer uses.
 */
export function experienceYears(level: ExperienceLevel | undefined): number {
  switch (level) {
    case 'student':
      return 0;
    case '0-1':
      return 1;
    case '2-3':
      return 3;
    case '4-6':
      return 5;
    case '7-10':
      return 8;
    case '10+':
      return 11;
    default:
      return 3;
  }
}

/** Role `ExperienceBand` → the [min, max] years it targets. `7_plus` is open-ended (cap at 40). Exported
 *  so the flags engine reuses the exact band mapping (below-band / overqualified checks). */
export function bandYears(band: ExperienceBand | undefined): { min: number; max: number } {
  switch (band) {
    case 'student_0_1':
      return { min: 0, max: 1 };
    case '2_4':
      return { min: 2, max: 4 };
    case '3_6':
      return { min: 3, max: 6 };
    case '5_9':
      return { min: 5, max: 9 };
    case '7_plus':
      return { min: 7, max: 40 };
    default:
      // No band → treat as wide-open so experience never punishes a role that didn't set one.
      return { min: 0, max: 40 };
  }
}

/**
 * Experience dimension (10) — a SMOOTH curve, not v1's step buckets. Full marks inside [min,max];
 * outside, lose 1 point per year of gap on the nearer edge (under- OR over-qualified), floored at 0.
 * A ±10-year gap zeroes it; a 2-year gap costs 2. Rounded to a whole point.
 */
function experienceFit(
  band: ExperienceBand | undefined,
  candYears: number,
): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['experience'];
  const { min, max: hi } = bandYears(band);
  if (candYears >= min && candYears <= hi) {
    return { earned: max, reason: `Experience (~${candYears} yrs) sits inside the role's band.` };
  }
  const gap = candYears < min ? min - candYears : candYears - hi;
  const earned = Math.max(0, Math.round(max - gap));
  const side = candYears < min ? 'below' : 'above';
  return {
    earned,
    reason:
      earned === 0
        ? `Experience (~${candYears} yrs) is far ${side} the role's band.`
        : `Experience (~${candYears} yrs) is ${gap} yr${gap === 1 ? '' : 's'} ${side} the role's band.`,
  };
}

// ---------------------------------------------------------------------------
// Salary — linear taper.
// ---------------------------------------------------------------------------

/**
 * Salary dimension (max). In-band OR below band.min → full. LINEAR taper from full at band.max to 0 at
 * band.max × 1.30 (+30% = 0; beyond = 0). Unknown expectedCtc or no band → neutral (~60% of max).
 */
function salaryFit(
  band: Role['salaryBand'] | undefined,
  expectedCtc: number | undefined,
): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['salary'];
  const neutral = Math.round(max * 0.6);
  if (!band || expectedCtc === undefined) {
    return {
      earned: neutral,
      reason: `Salary expectation unknown — scored at the neutral ${neutral}/${max}.`,
    };
  }
  if (expectedCtc <= band.max) {
    return {
      earned: max,
      reason:
        expectedCtc < band.min
          ? `Expected ${expectedCtc} LPA is below the role's band — full marks.`
          : `Expected ${expectedCtc} LPA sits inside the role's band.`,
    };
  }
  const ceiling = band.max * 1.3;
  if (expectedCtc >= ceiling) {
    return {
      earned: 0,
      reason: `Expected ${expectedCtc} LPA is at or beyond +30% of the band — no salary credit.`,
    };
  }
  // Linear: fraction of the way from band.max (→ max pts) to ceiling (→ 0 pts).
  const frac = (expectedCtc - band.max) / (ceiling - band.max);
  const earned = Math.round(max * (1 - frac));
  return {
    earned,
    reason: `Expected ${expectedCtc} LPA is above the band — tapered to ${earned}/${max}.`,
  };
}

// ---------------------------------------------------------------------------
// Practical fit (renamed from "logistics") — mode 3 + location 2 + notice 2 = 7.
// ---------------------------------------------------------------------------

/**
 * Practical-fit dimension (7): the candidate's practical availability & work setup. work mode (3:
 * candidate workModes includes the role's workMode, else 0) + location (2: in Bangalore & not
 * open-to-relocate → 2, open-to-relocate to Bangalore → 1, else 0.5→rounded) + notice (2: immediate
 * → 2, 30-day → 1, longer → 0.5). Sub-points scaled to the 7-pt max; the total is rounded once.
 */
function practicalFit(
  role: ScorableRoleV3,
  profile: ScorableProfileV3,
): { earned: number; reason: string } {
  const workModes = profile.workModes ?? [];
  const modeFit = workModes.includes(role.workMode) ? 3 : 0;

  const city = profile.city ?? '';
  const inBangalore = city.includes('Bangalore');
  const openToRelocate = city.includes('open to');
  const locFit = inBangalore && !openToRelocate ? 2 : inBangalore ? 1.5 : openToRelocate ? 1 : 0.5;
  const locTier = locFit >= 2 ? 3 : locFit >= 1.5 ? 2 : locFit >= 1 ? 1 : 0;

  const notice = profile.notice;
  const noticeFit = notice === 'immediate' ? 2 : notice === '30' ? 1 : 0.5;

  const earned = Math.round(modeFit + locFit + noticeFit);
  const modeWord = modeFit ? 'accepts the work mode' : 'does not list the work mode';
  const locWord =
    locTier === 3
      ? 'in Bangalore'
      : locTier === 2
        ? 'in Bangalore (open to relocate)'
        : locTier === 1
          ? 'open to relocating to Bangalore'
          : 'outside Bangalore';
  const noticeWord =
    noticeFit >= 2 ? 'available immediately' : noticeFit >= 1 ? '30-day notice' : 'longer notice';
  return {
    earned,
    reason: `Practical fit: ${modeWord}, ${locWord}, ${noticeWord}.`,
  };
}

// ---------------------------------------------------------------------------
// Environment background — the DETERMINISTIC half of culture-as-evidence (6).
// ---------------------------------------------------------------------------

/**
 * Tier-A ecosystems (worth more for a deep-tech research park): the "strong advantage" environments
 * the ARTPARK JDs name. Matched case-insensitively against the form answers + a work-history keyword
 * scan. Kept as a general property of the dimension — never branched on the role.
 */
const TIER_A_ENVIRONMENTS: readonly string[] = [
  'deep-tech',
  'deep tech',
  'deeptech',
  'research',
  'incubator',
  'venture builder',
  'venture-builder',
  'technology park',
  'tech park',
  'university',
  'innovation hub',
  'innovation',
  'r&d',
  'r & d',
];

/** Tier-B ecosystems: generic startup / corporate-innovation / consulting — real but lesser signal. */
const TIER_B_ENVIRONMENTS: readonly string[] = ['startup', 'corporate', 'consulting'];

/** Work-history keywords that corroborate an ecosystem background (the fallback evidence source). */
const ENVIRONMENT_KEYWORDS: readonly string[] = [
  'incubator',
  'venture builder',
  'research institute',
  'research lab',
  'deep-tech',
  'deep tech',
  'r&d',
  'technology park',
  'tech park',
  'university',
  'innovation hub',
  'accelerator',
];

/** True if any needle (already lowercase) is a substring of any hay string (lowercased). */
function anyMatch(hay: readonly string[], needles: readonly string[]): boolean {
  const lowered = hay.map((h) => h.toLowerCase());
  return needles.some((n) => lowered.some((h) => h.includes(n)));
}

/**
 * Environment-background dimension (6) — the deterministic half of the culture-as-evidence signal.
 * Reads the profile's `environments[]` + `ecosystemExposure[]` (the direct form answers) plus the
 * `affiliation` and a work-history keyword scan (the fallback). Tier-A ecosystem present → 4; only
 * Tier-B → 2; +2 CORROBORATION bonus when the ecosystem signal appears in BOTH the direct form answer
 * AND the work-history/affiliation evidence; capped at the max (6). ABSENT data (no form answers,
 * affiliation `none`/undefined, no keyword hit) → NEUTRAL 3/6 (missing data is not evidence of a
 * corporate-only background — mirrors salary/skills unknown→neutral).
 */
function environmentBackgroundFit(profile: ScorableProfileV3): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['environment_background'];
  const neutral = Math.round(max / 2); // 3 of 6

  const declared = [...(profile.environments ?? []), ...(profile.ecosystemExposure ?? [])].filter(
    (s) => s && s.trim(),
  );
  const affiliation = profile.affiliation;
  const whText = workHistoryText(profile);
  const affiliationEcosystem =
    affiliation === 'startup' ||
    affiliation === 'tir' ||
    affiliation === 'artpark' ||
    affiliation === 'project';
  const whHasEcosystem = ENVIRONMENT_KEYWORDS.some((k) => whText.includes(k));

  const hasAnyData = declared.length > 0 || affiliation !== undefined || whText.trim().length > 0;
  if (!hasAnyData) {
    return {
      earned: neutral,
      reason: `Environment background not provided — scored at the neutral ${neutral}/${max}.`,
    };
  }

  const declaredTierA = anyMatch(declared, TIER_A_ENVIRONMENTS);
  const declaredTierB = anyMatch(declared, TIER_B_ENVIRONMENTS);
  const evidenceEcosystem = affiliationEcosystem || whHasEcosystem;

  // No positive signal at all despite having SOME data → neutral (don't punish a corporate-only
  // record to 0; absence of an ecosystem tick is weak evidence, not a red mark).
  if (!declaredTierA && !declaredTierB && !evidenceEcosystem) {
    return {
      earned: neutral,
      reason: `No ecosystem environment evidenced — scored at the neutral ${neutral}/${max}.`,
    };
  }

  const base = declaredTierA || (evidenceEcosystem && !declaredTierB) ? 4 : 2;
  const declaredEcosystem = declaredTierA || declaredTierB;
  const corroborated = declaredEcosystem && evidenceEcosystem;
  const earned = Math.min(max, base + (corroborated ? 2 : 0));

  const tierWord =
    base === 4 ? 'a deep-tech / research / incubator ecosystem' : 'a startup / corporate ecosystem';
  const corrWord = corroborated ? ', corroborated by their work history' : '';
  return {
    earned,
    reason: `Worked in ${tierWord}${corrWord}.`,
  };
}

// ---------------------------------------------------------------------------
// Family tags — mis-ticks forgiven (declared OR inferred).
// ---------------------------------------------------------------------------

/**
 * Keyword scan of work-history titles/descriptions → inferred families. Deliberately small and
 * conservative: a hit requires a recognizable domain keyword. Complements `deriveJobFamilies` over
 * declared categories so a candidate who mis-ticked (or never set) families can still match.
 */
const FAMILY_KEYWORDS: ReadonlyArray<{ family: JobFamily; keywords: readonly string[] }> = [
  {
    family: 'Software, AI & Computational Engineering',
    keywords: [
      'software',
      'backend',
      'frontend',
      'full stack',
      'fullstack',
      'machine learning',
      'ml ',
      'data engineer',
      'ai ',
      'developer',
      'programmer',
      'python',
      'engineer, software',
    ],
  },
  {
    family: 'Systems, Hardware & Advanced Engineering',
    keywords: [
      'robotics',
      'hardware',
      'embedded',
      'firmware',
      'electronics',
      'mechanical',
      'avionics',
      'uav',
      'drone',
      'aerospace',
    ],
  },
  {
    family: 'Design, Human Factors & User Experience',
    keywords: ['designer', 'ux', 'ui/ux', 'user experience', 'product design', 'visual design'],
  },
  {
    family: 'Program, Portfolio & R&D Operations',
    keywords: [
      'program manager',
      'project manager',
      'product manager',
      'scrum',
      'delivery manager',
    ],
  },
  {
    family: 'People, Finance & Innovation Enablement',
    keywords: [
      'human resources',
      'hr generalist',
      'recruiter',
      'finance',
      'accountant',
      'facilities',
      'administration',
    ],
  },
  {
    family: 'Customer Discovery, Partnerships & Technical Advisory',
    keywords: [
      'sales',
      'partnerships',
      'business development',
      'devrel',
      'developer relations',
      'marketing',
      'community',
    ],
  },
];

/** Infer families from work-history free text via the keyword table. */
function inferFamiliesFromWorkHistory(profile: ScorableProfileV3): Set<JobFamily> {
  const text = workHistoryText(profile);
  const out = new Set<JobFamily>();
  if (!text.trim()) return out;
  for (const { family, keywords } of FAMILY_KEYWORDS) {
    if (keywords.some((k) => text.includes(k))) out.add(family);
  }
  return out;
}

/**
 * Family-tags dimension (5), mis-ticks forgiven. Full 5 when the role's `jobFamily` is in the
 * candidate's DECLARED `jobFamilies`, OR in the families derived from declared `categories`
 * (`deriveJobFamilies`), OR inferred from work-history keywords. Partial 3 when only the role's
 * sub-family matches (right sub-family, family missed). 0 otherwise.
 */
function familyTagsFit(
  role: ScorableRoleV3,
  profile: ScorableProfileV3,
): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['family_tags'];
  const declared = new Set<JobFamily>(profile.jobFamilies ?? []);
  const fromCategories = deriveJobFamilies(profile.categories ?? []);
  for (const f of fromCategories) declared.add(f);
  const inferred = inferFamiliesFromWorkHistory(profile);

  const declaredHit = declared.has(role.jobFamily);
  const inferredHit = inferred.has(role.jobFamily);

  if (declaredHit || inferredHit) {
    const via = declaredHit ? 'declared/derived families' : 'inferred from work history';
    return { earned: max, reason: `Job family matches (${via}): ${role.jobFamily}.` };
  }

  // Partial: right sub-family even though the family tag missed.
  const subFamilies = profile.subFamilies ?? [];
  const subMatched = role.subFamily !== undefined && subFamilies.includes(role.subFamily);
  if (subMatched) {
    return {
      earned: 3,
      reason: `Sub-family match on ${role.subFamily}, though the family tag was not set.`,
    };
  }
  return { earned: 0, reason: `No family or sub-family match for ${role.jobFamily}.` };
}

// ---------------------------------------------------------------------------
// Profile signal — deterministic (no LLM).
// ---------------------------------------------------------------------------

/**
 * Profile-signal dimension (3), fully deterministic — completeness hygiene. parsed resume present
 * (resumeUploaded OR any work history) → 1.3; projects attached (any project link OR file) → 1.3; a
 * non-empty tagline → 0.4; summed and rounded to the 3-pt max.
 */
function profileSignalFit(profile: ScorableProfileV3): { earned: number; reason: string } {
  const max = DIMENSION_MAX_V3['profile_signal'];
  const hasResume = profile.resumeUploaded === true || (profile.workHistory?.length ?? 0) > 0;
  const hasProjects =
    (profile.projectLinks?.length ?? 0) > 0 || (profile.projectFiles?.length ?? 0) > 0;
  const hasTagline = !!profile.tagline && profile.tagline.trim().length > 0;

  // Weighted so all-three → max (3), resume+projects → 3, either alone → ~1.
  const raw = (hasResume ? 1.3 : 0) + (hasProjects ? 1.3 : 0) + (hasTagline ? 0.4 : 0);
  const earned = Math.min(max, Math.round(raw));
  const have: string[] = [];
  if (hasResume) have.push('a parsed resume');
  if (hasProjects) have.push('attached projects');
  if (hasTagline) have.push('a tagline');
  const reason =
    have.length > 0
      ? `Profile completeness: ${have.join(', ')}.`
      : 'Profile is thin — no resume, projects, or tagline yet.';
  return { earned, reason };
}

// ---------------------------------------------------------------------------
// Orchestration.
// ---------------------------------------------------------------------------

/** Push one dimension row (typed on the v3 vocabulary). */
function row(dimension: DimensionV3, earned: number, reason: string): FitDimension {
  return {
    // v3 dimension keys are part of the contract `FitDimension.dimension` enum as of 1.5.0.
    dimension,
    earned,
    max: DIMENSION_MAX_V3[dimension],
    reason,
  };
}

/**
 * Score one candidate against one role with the v3 DETERMINISTIC layer. Returns the contract
 * `FitBreakdown` (version `fit-v3`) with the SEVEN deterministic dimensions scored and the FOUR AI
 * dimensions emitted as pending placeholders (earned 0). `deterministicSubtotal` (≤55) is the cap a
 * caller can read while the async AI flow is not yet wired.
 *
 * `score`/`matched` reflect ONLY what is computed so far (deterministic subtotal, AI = 0). A later
 * task recomputes `score` once the AI dims land; callers must not treat this `matched` as final.
 */
export function scoreCandidateV3(profile: ScorableProfileV3, role: ScorableRoleV3): FitBreakdownV3 {
  const breakdown: FitDimension[] = [];

  const skills = skillsFit(role, profile);
  breakdown.push(row('skills', skills.earned, skills.reason));

  const candYears = experienceYears(profile.experience);
  const exp = experienceFit(role.experience, candYears);
  breakdown.push(row('experience', exp.earned, exp.reason));

  const salary = salaryFit(role.salaryBand, profile.expectedCtc);
  breakdown.push(row('salary', salary.earned, salary.reason));

  const practical = practicalFit(role, profile);
  breakdown.push(row('practical_fit', practical.earned, practical.reason));

  const environment = environmentBackgroundFit(profile);
  breakdown.push(row('environment_background', environment.earned, environment.reason));

  const family = familyTagsFit(role, profile);
  breakdown.push(row('family_tags', family.earned, family.reason));

  const signal = profileSignalFit(profile);
  breakdown.push(row('profile_signal', signal.earned, signal.reason));

  const deterministicSubtotal =
    skills.earned +
    exp.earned +
    salary.earned +
    practical.earned +
    environment.earned +
    family.earned +
    signal.earned;

  // AI dimensions — emitted as pending placeholders (earned 0), a later task fills them.
  for (const aiDim of AI_DIMENSIONS_V3) {
    breakdown.push(
      row(
        aiDim,
        0,
        `${aiLabel(aiDim)} is scored by the AI layer — pending (0 of ${DIMENSION_MAX_V3[aiDim]}).`,
      ),
    );
  }

  // Clamp defensively (rounding can only ever keep us within [0, deterministicMax], but stay safe).
  const score = Math.max(0, Math.min(FIT_CONFIG_V3.deterministicMax, deterministicSubtotal));
  const matched = score >= FIT_CONFIG_V3.matchedThreshold;

  return {
    score,
    matched,
    version: V,
    breakdown,
    deterministicSubtotal: score,
    topReasons: pickTopReasons(breakdown),
  };
}

/** Friendly label for the AI placeholder reasons. */
function aiLabel(dim: DimensionV3): string {
  switch (dim) {
    case 'work_relevance':
      return 'Work relevance';
    case 'project_impact':
      return 'Project impact';
    case 'culture_environment':
      return 'Culture & initiative';
    case 'education_relevance':
      return 'Education relevance';
    default:
      return dim;
  }
}

/** Highest-signal EARNED reasons, biggest points first, top 4. Never advertises a miss. */
function pickTopReasons(breakdown: FitDimension[]): string[] {
  return breakdown
    .filter((d) => d.earned > 0)
    .slice()
    .sort((a, b) => b.earned - a.earned)
    .slice(0, 4)
    .map((d) => d.reason);
}
