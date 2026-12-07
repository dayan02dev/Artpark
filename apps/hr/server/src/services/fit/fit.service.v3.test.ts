/**
 * FIT v3 DETERMINISTIC scorer — exhaustive, table-driven unit tests.
 *
 * v3 is a NEW, PARALLEL scorer (`version: 'fit-v3'`); v1 stays frozen and is not exercised here.
 * These tests pin the SEVEN deterministic dimensions (skills 18 · experience 9 · salary 7 ·
 * practical_fit 7 · environment_background 6 · family_tags 5 · profile_signal 3 = 55) and assert the
 * FOUR AI dimensions are emitted as pending placeholders (earned 0, real max), so the /100 structure
 * is visible. Expected point values are DERIVED from `DIMENSION_MAX_V3` + the documented formulas
 * (not magic literals), so a config weight change can't silently drift the tests off the scorer.
 *
 * Coverage:
 *   • fuzzy skill matching — case-insensitivity + EVERY alias; required-weighting; the concave
 *     denominator-capped coverage curve; the neutral (no-list) credit; work-history-only credit
 *   • salary LINEAR taper boundaries (band.max→full, +30%→0, below-min→full) + unknown→neutral
 *   • the SMOOTH experience curve at / inside / outside the band (both directions)
 *   • practical_fit composition (mode 3 + location 2 + notice 2 = 7)
 *   • environment_background: Tier-A / Tier-B / corroboration bonus / cap / ABSENT→neutral
 *   • family tags with mis-ticks FORGIVEN; the profile-signal completeness combinations
 *   • the deterministic subtotal CAPS at deterministicMax (55); AI dims pending at 0; version fit-v3
 */
import { describe, expect, it } from 'vitest';
import type { FitDimension } from '@artpark/shared-types';
import { scoreCandidateV3, FIT_CONFIG_V3, DIMENSION_MAX_V3, AI_DIMENSIONS_V3 } from './index.js';
import type { ScorableProfileV3, ScorableRoleV3 } from './index.js';

// ---------------------------------------------------------------------------
// Builders. exactOptionalPropertyTypes is ON → OMIT optional keys we don't set.
// ---------------------------------------------------------------------------

const FAMILY = 'Software, AI & Computational Engineering' as ScorableRoleV3['jobFamily'];
const SUBFAMILY = 'Software Engineering' as NonNullable<ScorableRoleV3['subFamily']>;
const OTHER_FAMILY = 'Design, Human Factors & User Experience' as ScorableRoleV3['jobFamily'];

// Config-derived maxima — the tests read these so a weight change never leaves a literal stale.
const SKILLS_MAX = DIMENSION_MAX_V3['skills']; // 18
const NICE_MAX = Math.round(SKILLS_MAX * (2 / 9)); // 4 — must mirror the scorer
const REQUIRED_MAX = SKILLS_MAX - NICE_MAX; // 14
const SKILLS_NEUTRAL = Math.round(SKILLS_MAX * (2 / 3)); // 12
const SALARY_MAX = DIMENSION_MAX_V3['salary']; // 7
const SALARY_NEUTRAL = Math.round(SALARY_MAX * 0.6); // 4
const EXP_MAX = DIMENSION_MAX_V3['experience']; // 9
const PRACTICAL_MAX = DIMENSION_MAX_V3['practical_fit']; // 7
const ENV_MAX = DIMENSION_MAX_V3['environment_background']; // 6
const ENV_NEUTRAL = Math.round(ENV_MAX / 2); // 3
const FAMILY_MAX = DIMENSION_MAX_V3['family_tags']; // 5
const SIGNAL_MAX = DIMENSION_MAX_V3['profile_signal']; // 3

/** A role with a fixed family/subfamily/workmode/experience band; no salary or skills unless set. */
function role(over: Partial<ScorableRoleV3> = {}): ScorableRoleV3 {
  return {
    jobFamily: FAMILY,
    subFamily: SUBFAMILY,
    workMode: 'on_site',
    experience: '3_6',
    ...over,
  };
}

/** A "cold" profile: no optional signals; every optional-signal dimension earns its floor. */
function coldProfile(over: Partial<ScorableProfileV3> = {}): ScorableProfileV3 {
  return {
    jobFamilies: [],
    subFamilies: [],
    workModes: [],
    ...over,
  };
}

/** Find a dimension row by its v3 key (cast around the narrower contract enum). */
function dim(breakdown: FitDimension[], key: string): FitDimension {
  const found = breakdown.find((d) => (d.dimension as string) === key);
  if (!found) throw new Error(`dimension "${key}" not found in breakdown`);
  return found;
}

/** Earned points on one dimension. */
function earned(profile: ScorableProfileV3, r: ScorableRoleV3, key: string): number {
  return dim(scoreCandidateV3(profile, r).breakdown, key).earned;
}

/** The scorer's concave, denominator-capped coverage credit (mirrors fit.service.v3.ts). */
const COVERAGE_DENOM_CAP = 5;
function coverage(matched: number, total: number): number {
  if (total <= 0 || matched <= 0) return 0;
  if (matched >= total) return 1;
  return Math.sqrt(Math.min(1, matched / Math.min(total, COVERAGE_DENOM_CAP)));
}

// ===========================================================================
// SKILLS (18) — required-weighted fuzzy match.
// ===========================================================================

describe('v3 skills (18) — fuzzy, required-weighted, concave coverage curve', () => {
  it('awards the NEUTRAL credit when the role has NO required and NO nice-to-have skills', () => {
    const d = dim(scoreCandidateV3(coldProfile(), role()).breakdown, 'skills');
    expect(d.earned).toBe(SKILLS_NEUTRAL);
    expect(d.max).toBe(SKILLS_MAX);
    expect(d.reason).toMatch(/neutral/i);
  });

  it('full max when every required + nice-to-have skill matches exactly', () => {
    const r = role({ requiredSkills: ['Python', 'Kubernetes'], niceToHaveSkills: ['Go'] });
    const p = coldProfile({ skills: ['Python', 'Kubernetes', 'Go'] });
    expect(earned(p, r, 'skills')).toBe(SKILLS_MAX);
  });

  it('required skills weigh MORE: all-required-none-nice → REQUIRED_MAX; none-required-all-nice → NICE_MAX', () => {
    const rAllReq = role({
      requiredSkills: ['Python', 'Docker'],
      niceToHaveSkills: ['Rust', 'Go'],
    });
    const pReqOnly = coldProfile({ skills: ['Python', 'Docker'] });
    expect(earned(pReqOnly, rAllReq, 'skills')).toBe(REQUIRED_MAX); // 2/2 req, 0/2 nice

    const pNiceOnly = coldProfile({ skills: ['Rust', 'Go'] });
    expect(earned(pNiceOnly, rAllReq, 'skills')).toBe(NICE_MAX); // 0/2 req, 2/2 nice
  });

  it('partial required credit is CONCAVE (1 of 2 required → sqrt(1/2)*REQUIRED_MAX)', () => {
    const r = role({ requiredSkills: ['Python', 'Rust'] });
    const p = coldProfile({ skills: ['Python'] });
    expect(earned(p, r, 'skills')).toBe(Math.round(coverage(1, 2) * REQUIRED_MAX));
  });

  // Table: every alias must match its variant, case-insensitively.
  const aliasTable: Array<{ role: string; cand: string }> = [
    { role: 'PyTorch', cand: 'pytorch' },
    { role: 'pytorch', cand: 'PyTorch' },
    { role: 'ROS2', cand: 'ros 2' },
    { role: 'ros 2', cand: 'ROS2' },
    { role: 'Node.js', cand: 'nodejs' },
    { role: 'nodejs', cand: 'Node.js' },
    { role: 'JS', cand: 'JavaScript' },
    { role: 'JavaScript', cand: 'js' },
    { role: 'TS', cand: 'TypeScript' },
    { role: 'TypeScript', cand: 'ts' },
    { role: 'ML', cand: 'Machine Learning' },
    { role: 'Machine Learning', cand: 'ml' },
    { role: 'k8s', cand: 'Kubernetes' },
    { role: 'Kubernetes', cand: 'K8S' },
  ];
  it.each(aliasTable)(
    'fuzzy alias: role "$role" matches candidate "$cand" → full required credit',
    (row) => {
      const r = role({ requiredSkills: [row.role] });
      const p = coldProfile({ skills: [row.cand] });
      // Single required skill, no nice list → 1/1 required → REQUIRED_MAX.
      expect(earned(p, r, 'skills')).toBe(REQUIRED_MAX);
    },
  );

  it('a skill named only in a work-history description (not skills[]) still counts', () => {
    const r = role({ requiredSkills: ['Kubernetes'] });
    const p = coldProfile({
      skills: [],
      workHistory: [
        { title: 'SRE', description: 'Ran production Kubernetes clusters for 3 years.' },
      ],
    });
    expect(earned(p, r, 'skills')).toBe(REQUIRED_MAX);
  });

  it('zero required matches → 0 required part', () => {
    const r = role({ requiredSkills: ['Haskell', 'Erlang'] });
    const p = coldProfile({ skills: ['Python'] });
    expect(earned(p, r, 'skills')).toBe(0);
  });

  it('strong-but-partial overlap against a LONG required list earns MOST of the cap (3 of 8)', () => {
    const eight = ['Python', 'PyTorch', 'TensorFlow', 'Kubernetes', 'Docker', 'Go', 'Rust', 'C++'];
    const r = role({ requiredSkills: eight });
    const p = coldProfile({ skills: ['Python', 'PyTorch', 'TensorFlow'] });
    const expected = Math.round(coverage(3, 8) * REQUIRED_MAX);
    expect(earned(p, r, 'skills')).toBe(expected);
    expect(earned(p, r, 'skills')).toBeGreaterThanOrEqual(Math.round(REQUIRED_MAX * 0.7));
  });

  it('endpoints preserved: full match of a long list = full required credit, no match = 0', () => {
    const eight = ['Python', 'PyTorch', 'TensorFlow', 'Kubernetes', 'Docker', 'Go', 'Rust', 'C++'];
    const rFull = role({ requiredSkills: eight });
    expect(earned(coldProfile({ skills: eight }), rFull, 'skills')).toBe(REQUIRED_MAX);
    expect(earned(coldProfile({ skills: ['Figma', 'Sketch'] }), rFull, 'skills')).toBe(0);
  });

  it('MONOTONIC: matching MORE required skills never earns FEWER points (0..8 of an 8-item list)', () => {
    const eight = ['Python', 'PyTorch', 'TensorFlow', 'Kubernetes', 'Docker', 'Go', 'Rust', 'C++'];
    const r = role({ requiredSkills: eight });
    let prev = -1;
    for (let n = 0; n <= eight.length; n += 1) {
      const got = earned(coldProfile({ skills: eight.slice(0, n) }), r, 'skills');
      expect(got).toBeGreaterThanOrEqual(prev);
      prev = got;
    }
    expect(earned(coldProfile({ skills: eight }), r, 'skills')).toBe(REQUIRED_MAX);
  });
});

// ===========================================================================
// SALARY (7) — linear taper, boundaries EXACTLY.
// ===========================================================================

describe('v3 salary (7) — linear taper from band.max to band.max*1.30', () => {
  const BAND = { min: 20, max: 30 };
  const r = role({ salaryBand: BAND });

  const table: Array<{ ctc: number; expected: number; label: string }> = [
    { ctc: 15, expected: SALARY_MAX, label: 'below band.min → full' },
    { ctc: 25, expected: SALARY_MAX, label: 'inside band → full' },
    { ctc: 30, expected: SALARY_MAX, label: 'exactly band.max → full' },
    { ctc: 34.5, expected: Math.round(SALARY_MAX * 0.5), label: '+15% (30*1.15) → half' },
    { ctc: 39, expected: 0, label: '+30% (30*1.30) → 0' },
    { ctc: 39.03, expected: 0, label: 'just over +30% → 0' },
    { ctc: 50, expected: 0, label: 'far beyond → 0' },
  ];
  it.each(table)('$label', ({ ctc, expected }) => {
    expect(earned(coldProfile({ expectedCtc: ctc }), r, 'salary')).toBe(expected);
  });

  it('unknown expectedCtc → neutral', () => {
    expect(earned(coldProfile(), r, 'salary')).toBe(SALARY_NEUTRAL);
  });

  it('no salary band → neutral', () => {
    expect(earned(coldProfile({ expectedCtc: 25 }), role(), 'salary')).toBe(SALARY_NEUTRAL);
  });
});

// ===========================================================================
// EXPERIENCE (9) — smooth curve.
// ===========================================================================

describe('v3 experience (9) — smooth curve, not step buckets', () => {
  // Role band 3_6 → [3,6] yrs. Candidate level→years: student 0, 0-1→1, 2-3→3, 4-6→5, 7-10→8, 10+→11.
  // Full marks inside the band; 1 pt lost per year of gap on the nearer edge, floored at 0.
  const r = role({ experience: '3_6' });
  const table: Array<{
    level: NonNullable<ScorableProfileV3['experience']>;
    years: number;
    note: string;
  }> = [
    { level: '2-3', years: 3, note: 'lower edge (3) inside band → full' },
    { level: '4-6', years: 5, note: 'mid band (5) → full' },
    { level: '0-1', years: 1, note: '2 yrs below min (3)' },
    { level: 'student', years: 0, note: '3 yrs below min' },
    { level: '7-10', years: 8, note: '2 yrs above max (6)' },
    { level: '10+', years: 11, note: '5 yrs above max' },
  ];
  it.each(table)('$note', ({ level, years }) => {
    const inBand = years >= 3 && years <= 6;
    const gap = years < 3 ? 3 - years : years - 6;
    const expected = inBand ? EXP_MAX : Math.max(0, Math.round(EXP_MAX - gap));
    expect(earned(coldProfile({ experience: level }), r, 'experience')).toBe(expected);
  });

  it('a role with no band never punishes experience (wide-open → full)', () => {
    const p = coldProfile({ experience: '4-6' });
    const r2 = { jobFamily: FAMILY, workMode: 'on_site' } as unknown as ScorableRoleV3;
    expect(earned(p, r2, 'experience')).toBe(EXP_MAX);
  });
});

// ===========================================================================
// PRACTICAL FIT (7) = mode 3 + location 2 + notice 2.
// ===========================================================================

describe('v3 practical_fit (7) — mode 3 + location 2 + notice 2 (renamed from logistics)', () => {
  it('perfect: mode match + Bangalore + immediate → the full max', () => {
    const p = coldProfile({ workModes: ['on_site'], city: 'Bangalore', notice: 'immediate' });
    expect(earned(p, role({ workMode: 'on_site' }), 'practical_fit')).toBe(PRACTICAL_MAX);
    expect(
      dim(scoreCandidateV3(p, role({ workMode: 'on_site' })).breakdown, 'practical_fit').reason,
    ).toMatch(/Practical fit/i);
  });

  it('worst: no mode + elsewhere + long notice → low but non-negative', () => {
    const p = coldProfile({ workModes: ['remote_india'], city: 'Delhi', notice: '90' });
    const got = earned(p, role({ workMode: 'on_site' }), 'practical_fit');
    expect(got).toBeGreaterThanOrEqual(0);
    expect(got).toBeLessThan(PRACTICAL_MAX);
  });

  it('mode match dominates: mode + Bangalore + 30-day notice beats no-mode + Bangalore + immediate', () => {
    const withMode = coldProfile({ workModes: ['on_site'], city: 'Bangalore', notice: '30' });
    const noMode = coldProfile({
      workModes: ['remote_india'],
      city: 'Bangalore',
      notice: 'immediate',
    });
    expect(earned(withMode, role({ workMode: 'on_site' }), 'practical_fit')).toBeGreaterThan(
      earned(noMode, role({ workMode: 'on_site' }), 'practical_fit'),
    );
  });
});

// ===========================================================================
// ENVIRONMENT BACKGROUND (6) — the deterministic half of culture-as-evidence.
// ===========================================================================

describe('v3 environment_background (6) — ecosystem evidence, Tier-A/B + corroboration', () => {
  it('ABSENT data (no environments, no affiliation, no work history) → NEUTRAL 3/6', () => {
    const d = dim(scoreCandidateV3(coldProfile(), role()).breakdown, 'environment_background');
    expect(d.earned).toBe(ENV_NEUTRAL);
    expect(d.max).toBe(ENV_MAX);
    expect(d.reason).toMatch(/neutral/i);
  });

  it('Tier-A ecosystem declared (Research Institute) → 4', () => {
    const p = coldProfile({ ecosystemExposure: ['Research Institute'] });
    expect(earned(p, role(), 'environment_background')).toBe(4);
  });

  it('Tier-A + corroborated by work history → 6 (the cap)', () => {
    const p = coldProfile({
      ecosystemExposure: ['Venture Builder'],
      workHistory: [
        { title: 'Program Lead', description: 'Worked at a venture builder / incubator.' },
      ],
    });
    expect(earned(p, role(), 'environment_background')).toBe(ENV_MAX);
  });

  it('only Tier-B (generic Startup/Corporate) → 2', () => {
    const p = coldProfile({ environments: ['Startup', 'Corporate'] });
    expect(earned(p, role(), 'environment_background')).toBe(2);
  });

  it('Tier-B declared + corroborating work history → 4 (Tier-B base 2 + corroboration 2)', () => {
    const p = coldProfile({
      environments: ['Startup'],
      workHistory: [{ title: 'HR', description: 'Set up HR at a research institute.' }],
    });
    expect(earned(p, role(), 'environment_background')).toBe(4);
  });

  it('an ARTPARK-ecosystem affiliation alone (no form answers) reads as ecosystem evidence → 4', () => {
    const p = coldProfile({ affiliation: 'artpark' });
    expect(earned(p, role(), 'environment_background')).toBe(4);
  });

  it('data present but NO ecosystem signal (plain corporate work history) → neutral, not 0', () => {
    const p = coldProfile({
      environments: [],
      workHistory: [{ title: 'Accountant', description: 'Corporate finance role at a bank.' }],
      affiliation: 'none',
    });
    expect(earned(p, role(), 'environment_background')).toBe(ENV_NEUTRAL);
  });
});

// ===========================================================================
// FAMILY TAGS (5) — mis-ticks forgiven.
// ===========================================================================

describe('v3 family_tags (5) — mis-ticks forgiven (declared OR inferred)', () => {
  it('declared family hit → full', () => {
    const p = coldProfile({ jobFamilies: [FAMILY] });
    expect(earned(p, role(), 'family_tags')).toBe(FAMILY_MAX);
  });

  it('FORGIVEN: declared families MISS but a work-history keyword infers the family → still full', () => {
    const p = coldProfile({
      jobFamilies: [OTHER_FAMILY],
      workHistory: [{ title: 'Backend Software Engineer', description: 'Built Python services.' }],
    });
    const d = dim(scoreCandidateV3(p, role()).breakdown, 'family_tags');
    expect(d.earned).toBe(FAMILY_MAX);
    expect(d.reason).toMatch(/inferred from work history/i);
  });

  it('category-derived path: categories=[Engineering] derives the Software family → full', () => {
    const p = coldProfile({ jobFamilies: [], categories: ['Engineering'] });
    expect(earned(p, role(), 'family_tags')).toBe(FAMILY_MAX);
  });

  it('sub-family-only partial: family tag missed but the sub-family matches → 3', () => {
    const p = coldProfile({ jobFamilies: [OTHER_FAMILY], subFamilies: [SUBFAMILY] });
    expect(earned(p, role(), 'family_tags')).toBe(3);
  });

  it('no family, no sub-family, no inferable work history → 0', () => {
    const p = coldProfile({ jobFamilies: [OTHER_FAMILY] });
    expect(earned(p, role(), 'family_tags')).toBe(0);
  });
});

// ===========================================================================
// PROFILE SIGNAL (3) — completeness hygiene.
// ===========================================================================

describe('v3 profile_signal (3) — deterministic completeness', () => {
  it('thin profile → 0', () => {
    expect(earned(coldProfile(), role(), 'profile_signal')).toBe(0);
  });

  it('all three signals (resume + projects + tagline) → the full max', () => {
    const p = coldProfile({ resumeUploaded: true, projectLinks: ['https://x'], tagline: 'Hi' });
    expect(earned(p, role(), 'profile_signal')).toBe(SIGNAL_MAX);
  });

  it('resume + projects (no tagline) → the full max (the two heavy signals)', () => {
    const p = coldProfile({ workHistory: [{ title: 'X' }], projectLinks: ['https://x'] });
    expect(earned(p, role(), 'profile_signal')).toBe(SIGNAL_MAX);
  });

  it('a single signal earns ~1 (monotonic, never above max)', () => {
    const one = earned(coldProfile({ resumeUploaded: true }), role(), 'profile_signal');
    expect(one).toBeGreaterThanOrEqual(1);
    expect(one).toBeLessThan(SIGNAL_MAX);
  });

  it('a whitespace-only tagline does not count', () => {
    expect(earned(coldProfile({ tagline: '   ' }), role(), 'profile_signal')).toBe(0);
  });
});

// ===========================================================================
// STRUCTURE — subtotal cap, AI placeholders, version.
// ===========================================================================

describe('v3 structure — deterministic subtotal, AI placeholders, version', () => {
  it('emits all 11 dimensions (7 deterministic + 4 AI) with maxima summing to 100', () => {
    const { breakdown } = scoreCandidateV3(coldProfile(), role());
    expect(breakdown).toHaveLength(11);
    expect(breakdown.reduce((s, d) => s + d.max, 0)).toBe(100);
  });

  it('the deterministic maxima sum to deterministicMax (55) and the AI maxima to the rest (45)', () => {
    const { breakdown } = scoreCandidateV3(coldProfile(), role());
    const detSum = breakdown
      .filter((d) => !AI_DIMENSIONS_V3.includes(d.dimension as never))
      .reduce((s, d) => s + d.max, 0);
    const aiSum = breakdown
      .filter((d) => AI_DIMENSIONS_V3.includes(d.dimension as never))
      .reduce((s, d) => s + d.max, 0);
    expect(detSum).toBe(FIT_CONFIG_V3.deterministicMax);
    expect(detSum).toBe(55);
    expect(aiSum).toBe(100 - FIT_CONFIG_V3.deterministicMax);
    expect(aiSum).toBe(45);
  });

  it('culture is 15 points total: environment_background (6, det) + culture_environment (9, AI)', () => {
    expect(
      DIMENSION_MAX_V3['environment_background'] + DIMENSION_MAX_V3['culture_environment'],
    ).toBe(15);
  });

  it('the AI dimensions are emitted as pending placeholders (earned 0, real max)', () => {
    const { breakdown } = scoreCandidateV3(coldProfile(), role());
    for (const aiDim of AI_DIMENSIONS_V3) {
      const d = dim(breakdown, aiDim);
      expect(d.earned).toBe(0);
      expect(d.max).toBe(DIMENSION_MAX_V3[aiDim]);
      expect(d.reason).toMatch(/pending/i);
    }
  });

  it('stamps version fit-v3; the deterministic subtotal caps at deterministicMax; score == det sum', () => {
    const r = role({
      workMode: 'on_site',
      experience: '3_6',
      salaryBand: { min: 20, max: 30 },
      requiredSkills: ['Python'],
      niceToHaveSkills: ['Go'],
    });
    const p = coldProfile({
      jobFamilies: [FAMILY],
      subFamilies: [SUBFAMILY],
      workModes: ['on_site'],
      experience: '4-6',
      expectedCtc: 25,
      notice: 'immediate',
      city: 'Bangalore',
      skills: ['Python', 'Go'],
      resumeUploaded: true,
      projectLinks: ['https://x'],
      tagline: 'Engineer',
      ecosystemExposure: ['Research Institute'],
    });
    const res = scoreCandidateV3(p, r);
    expect(res.version).toBe('fit-v3');
    expect(res.deterministicSubtotal).toBeLessThanOrEqual(FIT_CONFIG_V3.deterministicMax);
    expect(res.score).toBe(res.deterministicSubtotal);
    // score == sum of deterministic dimension earned points (AI = 0).
    const detSum = res.breakdown
      .filter((d) => !AI_DIMENSIONS_V3.includes(d.dimension as never))
      .reduce((s, d) => s + d.earned, 0);
    expect(detSum).toBe(res.score);
  });

  it('a maximal deterministic candidate is NOT matched while the AI layer is unscored (det ≤ 55 < threshold)', () => {
    const r = role({ salaryBand: { min: 20, max: 30 }, requiredSkills: ['Python'] });
    const p = coldProfile({
      jobFamilies: [FAMILY],
      workModes: ['on_site'],
      experience: '4-6',
      expectedCtc: 10,
      notice: 'immediate',
      city: 'Bangalore',
      skills: ['Python'],
      resumeUploaded: true,
      projectLinks: ['https://x'],
      tagline: 'Engineer',
      ecosystemExposure: ['Startup Incubator'],
    });
    const res = scoreCandidateV3(p, r);
    expect(res.deterministicSubtotal).toBeLessThanOrEqual(FIT_CONFIG_V3.deterministicMax);
    expect(res.matched).toBe(false); // det ≤ 55 < the matched threshold until the AI layer lands
  });

  it('every dimension emits a non-empty human reason', () => {
    const { breakdown } = scoreCandidateV3(coldProfile(), role());
    for (const d of breakdown) {
      expect(typeof d.reason).toBe('string');
      expect(d.reason.trim().length).toBeGreaterThan(0);
    }
  });

  it('does NOT emit the retired "logistics" key (renamed to practical_fit)', () => {
    const { breakdown } = scoreCandidateV3(coldProfile(), role());
    expect(breakdown.find((d) => (d.dimension as string) === 'logistics')).toBeUndefined();
    expect(breakdown.find((d) => (d.dimension as string) === 'practical_fit')).toBeDefined();
  });
});

// ===========================================================================
// Representative (candidate, role) pairs.
// ===========================================================================

describe('v3 representative pairs — deterministic subtotals', () => {
  it('a strong software candidate outscores a weak/mismatched one on the deterministic layer', () => {
    const r = role({
      requiredSkills: ['Python', 'Kubernetes'],
      niceToHaveSkills: ['Go'],
      salaryBand: { min: 20, max: 30 },
    });
    const strong = coldProfile({
      jobFamilies: [FAMILY],
      subFamilies: [SUBFAMILY],
      workModes: ['on_site'],
      experience: '4-6',
      expectedCtc: 28,
      notice: 'immediate',
      city: 'Bangalore',
      skills: ['Python', 'Kubernetes', 'Go'],
      resumeUploaded: true,
      workHistory: [
        {
          title: 'Software Engineer',
          description: 'Built Python microservices on k8s at a deep-tech startup.',
        },
      ],
      projectLinks: ['https://github.com/x'],
      tagline: 'Backend engineer',
      environments: ['Deep-Tech', 'Startup'],
    });
    const weak = coldProfile({
      jobFamilies: [OTHER_FAMILY],
      workModes: ['remote_india'],
      experience: 'student',
      expectedCtc: 45,
      notice: '90',
      city: 'Delhi',
      skills: ['Figma'],
    });
    const strongRes = scoreCandidateV3(strong, r);
    const weakRes = scoreCandidateV3(weak, r);
    expect(strongRes.deterministicSubtotal).toBeGreaterThan(weakRes.deterministicSubtotal);
    // The weak candidate zeroes the hard-signal dimensions.
    const wb = weakRes.breakdown;
    expect(dim(wb, 'skills').earned).toBe(0);
    expect(dim(wb, 'salary').earned).toBe(0);
    expect(dim(wb, 'family_tags').earned).toBe(0);
  });
});
