/**
 * FIT scoring service v1 — the authoritative port of the v8 hiring file's `computeMatch()`
 * (docs/prototypes/ARTPARK_Hiring_Engine_Full_v8.html, lines 542–632). v8 wins on every rule; see
 * docs/plans/PHASE2_STATE.md §"2.A.1 deviations" for the differences from CLAUDE.md's summary and the
 * enum-code translation (v8 matched free-text display strings; our data carries contract codes).
 *
 * The 9 dimensions total 100 before an `exploring` status nudge (−5) and a final 0–100 clamp:
 *   job_family 20 · sub_family 10 · track 10 · work_mode 10 · experience 10 ·
 *   salary 15 · culture 15 · notice 5 · location 5.
 *
 * Output is exactly the contract's `FitBreakdown` — the UI renders it and NEVER recomputes
 * (invariant #3). Every dimension emits a human-readable `reason` sentence for BOTH the earned and
 * the not-earned case; `topReasons` are the highest-signal earned reasons for the "why this matches
 * you" chips. The maxima come from the frozen config, never hard-coded here.
 */
import type {
  FitBreakdown,
  FitDimension,
  CandidateProfile,
  Role,
  ExperienceLevel,
  ExperienceBand,
  NoticePeriod,
} from '@artpark/shared-types';
import { FIT_CONFIG_V1, DIMENSION_MAX } from './fit.config.js';

/** The role fields FIT reads. Works for both the HR `Role` and the public `PublicRole` shape. */
export type ScorableRole = Pick<Role, 'jobFamily' | 'subFamily' | 'workMode' | 'experience'> & {
  /** HR-only salary band (absent on `PublicRole`). When absent, salary scores the "unknown" credit. */
  salaryBand?: Role['salaryBand'];
};

/** The candidate profile fields FIT reads. A subset of the canonical `CandidateProfile`. */
export type ScorableProfile = Pick<
  CandidateProfile,
  | 'jobFamilies'
  | 'subFamilies'
  | 'tracks'
  | 'workModes'
  | 'experience'
  | 'expectedCtc'
  | 'cultureFit'
  | 'notice'
  | 'city'
  | 'searchStatus'
>;

const V = FIT_CONFIG_V1.version;

/**
 * Candidate `ExperienceLevel` code → an approximate years-of-experience number, matching the v8
 * `computeMatch()` intent: PhD/senior candidates read as ~7 years, students as 0. v8 did this by
 * string-parsing free text (`'PhD'→7`, `'Student'→0`, else `parseInt`); we map the contract's coded
 * bands to representative midpoints so the same band-vs-years buckets fire. Flagged as our mapping in
 * PHASE2_STATE.md (v8 had no codes to port literally).
 */
function experienceYears(level: ExperienceLevel | undefined): number {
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
      // No level captured → v8's `parseInt(...) || 3` fallback (a mid-career default).
      return 3;
  }
}

/**
 * Experience points from the role band vs the candidate's years — a faithful port of the v8
 * `expFit` IIFE (which switched on role experience *strings*). Mapped to the contract `ExperienceBand`
 * codes: student_0_1 ⇢ v8 "Student"/"0–1"; 2_4 & 3_6 ⇢ v8 "2–4"/"3–6"; 5_9 ⇢ v8 "4–7"/"5–9";
 * 7_plus ⇢ v8's fallback branch (no explicit case → 7).
 */
function experienceFit(roleBand: ExperienceBand | undefined, candYears: number): number {
  switch (roleBand) {
    case 'student_0_1':
      return candYears <= 2 ? 10 : candYears <= 4 ? 5 : 0;
    case '2_4':
    case '3_6':
      return candYears >= 2 && candYears <= 7 ? 10 : 5;
    case '5_9':
      return candYears >= 4 ? 10 : 3;
    case '7_plus':
    default:
      // v8: role experience that matched none of the branches earns the mid credit of 7.
      return 7;
  }
}

/** Notice points: immediate→5, '30'→4, everything longer (60/90/unemployed/student)→3 (v8 rule). */
function noticeFit(notice: NoticePeriod | undefined): number {
  if (notice === 'immediate') return 5;
  if (notice === '30') return 4;
  return 3;
}

/** Human-readable notice phrase for the reason sentence. */
function noticePhrase(notice: NoticePeriod | undefined): string {
  switch (notice) {
    case 'immediate':
      return 'available immediately';
    case '30':
      return 'a 30-day notice period';
    case '60':
      return 'a 60-day notice period';
    case '90':
      return 'a 90-day notice period';
    case 'unemployed':
      return 'currently between roles';
    case 'student':
      return 'a student availability';
    default:
      return 'an unspecified notice period';
  }
}

/**
 * Score one candidate profile against one role. Pure and deterministic — the same inputs always
 * yield the same `FitBreakdown`. Never throws on missing optional fields; absent data degrades to the
 * documented default credit (unknown salary → 8, absent culture → 8, etc.), never a crash.
 */
export function scoreCandidate(profile: ScorableProfile, role: ScorableRole): FitBreakdown {
  const breakdown: FitDimension[] = [];
  let score = 0;

  const jobFamilies = profile.jobFamilies ?? [];
  const subFamilies = profile.subFamilies ?? [];
  const tracks = profile.tracks ?? [];
  const workModes = profile.workModes ?? [];

  // 1 + 2. Job family (primary signal) then sub-family. v8 only credits sub-family when the family
  // matched — an unrelated sub-family match is treated as noise.
  const familyMatched = jobFamilies.includes(role.jobFamily);
  if (familyMatched) {
    score += DIMENSION_MAX['job_family']!;
    breakdown.push({
      dimension: 'job_family',
      earned: DIMENSION_MAX['job_family']!,
      max: DIMENSION_MAX['job_family']!,
      reason: `Works in ${role.jobFamily}, the role's job family.`,
    });

    const subMatched = role.subFamily !== undefined && subFamilies.includes(role.subFamily);
    breakdown.push({
      dimension: 'sub_family',
      earned: subMatched ? DIMENSION_MAX['sub_family']! : 0,
      max: DIMENSION_MAX['sub_family']!,
      reason: subMatched
        ? `Precise sub-family match on ${role.subFamily}.`
        : role.subFamily !== undefined
          ? `Right family, but not the ${role.subFamily} sub-family.`
          : 'The role has no specific sub-family to match on.',
    });
    if (subMatched) score += DIMENSION_MAX['sub_family']!;
  } else {
    breakdown.push({
      dimension: 'job_family',
      earned: 0,
      max: DIMENSION_MAX['job_family']!,
      reason: `Candidate's job families don't include ${role.jobFamily}.`,
    });
    breakdown.push({
      dimension: 'sub_family',
      earned: 0,
      max: DIMENSION_MAX['sub_family']!,
      reason: 'Sub-family not scored because the job family did not match.',
    });
  }

  // 3. Track — open to ARTPARK roles.
  const openToArtpark = tracks.includes('artpark');
  breakdown.push({
    dimension: 'track',
    earned: openToArtpark ? DIMENSION_MAX['track']! : 0,
    max: DIMENSION_MAX['track']!,
    reason: openToArtpark
      ? 'Open to working on the ARTPARK track.'
      : 'Not marked as open to the ARTPARK track.',
  });
  if (openToArtpark) score += DIMENSION_MAX['track']!;

  // 4. Work mode — the role's mode must be one the candidate accepts.
  const workModeFit = workModes.includes(role.workMode);
  breakdown.push({
    dimension: 'work_mode',
    earned: workModeFit ? DIMENSION_MAX['work_mode']! : 0,
    max: DIMENSION_MAX['work_mode']!,
    reason: workModeFit
      ? `Accepts the role's ${workModeLabel(role.workMode)} work mode.`
      : `The role is ${workModeLabel(role.workMode)}, which isn't among the candidate's preferred modes.`,
  });
  if (workModeFit) score += DIMENSION_MAX['work_mode']!;

  // 5. Experience — role band vs candidate years.
  const candYears = experienceYears(profile.experience);
  const expFit = experienceFit(role.experience, candYears);
  score += expFit;
  breakdown.push({
    dimension: 'experience',
    earned: expFit,
    max: DIMENSION_MAX['experience']!,
    reason:
      expFit === DIMENSION_MAX['experience']!
        ? `Experience level fits the role's seniority band.`
        : expFit === 0
          ? `Experience level is outside the role's seniority band.`
          : `Experience level partially fits the role's seniority band.`,
  });

  // 6. Salary — expectedCtc vs the role's band. Unknown (no band or no expectedCtc) → mid credit.
  const salary = salaryFit(role.salaryBand, profile.expectedCtc);
  score += salary.earned;
  breakdown.push({
    dimension: 'salary',
    earned: salary.earned,
    max: DIMENSION_MAX['salary']!,
    reason: salary.reason,
  });

  // 7. Culture — pre-computed 0–100 marker scaled ×15/100; absent → mid credit (8).
  const cultureEarned =
    profile.cultureFit !== undefined
      ? Math.round((profile.cultureFit / 100) * DIMENSION_MAX['culture']!)
      : 8;
  score += cultureEarned;
  breakdown.push({
    dimension: 'culture',
    earned: cultureEarned,
    max: DIMENSION_MAX['culture']!,
    reason:
      profile.cultureFit !== undefined
        ? // The scorer renders the value it's given (invariant #3); it can't know whether the value
          // came from explicit markers or a neutral default (a wizard candidate with no org matrix
          // carries the neutral 55 — see candidates.service NEUTRAL_CULTURE_FIT). So the copy states the
          // signal without over-claiming it came from the candidate's answers.
          `Culture-fit signal of ${profile.cultureFit}/100.`
        : 'No culture signal yet — scored at the neutral midpoint.',
  });

  // 8. Notice period.
  const notice = noticeFit(profile.notice);
  score += notice;
  breakdown.push({
    dimension: 'notice',
    earned: notice,
    max: DIMENSION_MAX['notice']!,
    reason: `Candidate is ${noticePhrase(profile.notice)}.`,
  });

  // 9. Location — free-text city test, ported verbatim from v8.
  const loc = locationFit(profile.city);
  score += loc.earned;
  breakdown.push({
    dimension: 'location',
    earned: loc.earned,
    max: DIMENSION_MAX['location']!,
    reason: loc.reason,
  });

  // Status nudge — a small penalty for candidates only passively "exploring". Applied to the total,
  // then the whole thing is clamped to 0–100 (v8 order).
  const nudge = statusNudge(profile.searchStatus);
  const finalScore = Math.max(0, Math.min(100, score + nudge));
  const matched = finalScore >= FIT_CONFIG_V1.matchedThreshold;

  return {
    score: finalScore,
    matched,
    version: V,
    breakdown,
    topReasons: pickTopReasons(breakdown),
  };
}

/** Salary dimension — returns points + a reason. Boundaries are inclusive (≤+15%, ≤+30%). */
function salaryFit(
  band: Role['salaryBand'] | undefined,
  expectedCtc: number | undefined,
): { earned: number; reason: string } {
  const max = DIMENSION_MAX['salary']!;
  if (!band || expectedCtc === undefined) {
    return { earned: 8, reason: 'Salary expectation unknown — scored at the neutral midpoint.' };
  }
  if (expectedCtc >= band.min && expectedCtc <= band.max) {
    return { earned: max, reason: `Expected ${expectedCtc} LPA sits inside the role's band.` };
  }
  if (expectedCtc < band.min) {
    return { earned: max, reason: `Expected ${expectedCtc} LPA is below the role's band.` };
  }
  if (expectedCtc <= band.max * 1.15) {
    return {
      earned: 10,
      reason: `Expected ${expectedCtc} LPA is a slight stretch above the band.`,
    };
  }
  if (expectedCtc <= band.max * 1.3) {
    return { earned: 5, reason: `Expected ${expectedCtc} LPA is well above the role's band.` };
  }
  return { earned: 0, reason: `Expected ${expectedCtc} LPA is far beyond the role's band.` };
}

/** Location dimension — free-text city test, matching v8's `candidate.location` string checks. */
function locationFit(city: string | undefined): { earned: number; reason: string } {
  const value = city ?? '';
  const inBangalore = value.includes('Bangalore');
  const openToRelocate = value.includes('open to');
  if (inBangalore && !openToRelocate) {
    return { earned: 5, reason: 'Based in Bangalore, where the role is located.' };
  }
  if (inBangalore) {
    return { earned: 4, reason: 'Open to relocating to Bangalore for the role.' };
  }
  return {
    earned: 2,
    reason: city ? `Based in ${city}, outside Bangalore.` : 'Location not specified.',
  };
}

/** Status nudge — only `exploring` incurs the penalty; `active`/`open`/absent are neutral. */
function statusNudge(searchStatus: ScorableProfile['searchStatus']): number {
  return searchStatus === 'exploring' ? FIT_CONFIG_V1.statusNudge.exploring : 0;
}

/** WorkMode code → a friendly label for reason sentences. */
function workModeLabel(mode: Role['workMode']): string {
  switch (mode) {
    case 'on_site':
      return 'on-site';
    case 'hybrid':
      return 'hybrid';
    case 'remote_india':
      return 'remote (India)';
    default:
      return mode;
  }
}

/**
 * The "why this matches you" chips: the highest-signal EARNED reasons, biggest points first. We take
 * the four largest fully- or partially-earned dimensions so chips lead with job family / salary /
 * culture rather than a 2-point location. Dimensions that earned nothing are excluded — a chip should
 * never advertise a miss.
 */
function pickTopReasons(breakdown: FitDimension[]): string[] {
  return breakdown
    .filter((d) => d.earned > 0)
    .slice()
    .sort((a, b) => b.earned - a.earned)
    .slice(0, 4)
    .map((d) => d.reason);
}
