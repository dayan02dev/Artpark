/**
 * Candidate CONTEXT flags (TASK 4). Evidence-backed notes for HR — salary/mode/location/experience
 * mismatches, tenure/notice cautions, data-quality notes — in three tiers:
 *   • BLOCKER (red)  — a hard practical mismatch; demotes in SUGGESTED-MATCH ordering only (never in the
 *                      applications list), and shows a badge.
 *   • CAUTION (amber)— worth a closer look; shown prominently, no demotion.
 *   • CONTEXT (blue) — informational / data-quality.
 *
 * NON-NEGOTIABLE GUARDRAILS (asserted in tests):
 *   1. A flag NEVER changes the FIT score. This module is pure + read-only; it returns flags, it does not
 *      touch `fit_score`/`fit_breakdown_json`. The 11 dimensions stay pure evidence-of-fit.
 *   2. Every flag states its EVIDENCE — the actual number or a verbatim quote.
 *   3. NO inference about age, gender, caste, religion, marital/family status, health, or politics. This
 *      engine reads only structural fields (CTC, mode, band, notice, dates); it never emits free-text about
 *      a person. (The one AI flag — résumé-contradicts-claims — is guardrailed separately, see flags-ai.)
 *   4. NO employment-gap flags — deliberately omitted (a gap is not a fit signal and skews against carers).
 *   5. Phrasing is always "worth exploring in interview", never a verdict.
 *
 * Deterministic + snapshot-stable: computed from the application's immutable `profileSnapshot` + the role,
 * so one apply → one stable flag set. The AI flag (résumé contradicts claims) lives in flags-ai.service.ts.
 */
import type { CandidateFlag, CandidateProfile, Role, SalaryBand } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { experienceYears, bandYears } from './fit/fit.service.v3.js';
import { findRoleById } from '../repositories/roles.repo.js';
import { findDuplicateCandidateEmails } from '../repositories/candidates.repo.js';
import { rowToRole } from '../db/role-mappers.js';
import type { ApplicationRow } from '../repositories/applications.repo.js';

/** Tolerance (years) above the band max before "overqualified" trips — a small buffer, not the band edge. */
const OVERQUALIFIED_TOLERANCE_YEARS = 3;
/** CTC-over-band thresholds (fraction of band.max). ≥30% → blocker, 15–30% → caution. */
const CTC_BLOCKER_OVER = 0.3;
const CTC_CAUTION_OVER = 0.15;
/** Average tenure (years) below which frequent-moves is worth exploring (only with ≥3 dated roles). */
const SHORT_TENURE_YEARS = 1.5;
const SHORT_TENURE_MIN_ROLES = 3;

/** What the flags engine needs — kept explicit so the caller passes exactly this (no hidden DB reads). */
export interface FlagInputs {
  profile: CandidateProfile & {
    expectedCtc?: number;
    currentCtc?: number;
    workModes?: string[];
    resumeUploaded?: boolean;
    relocate?: string;
    remote?: string;
  };
  role: Pick<Role, 'workMode' | 'experience' | 'location' | 'jobFamily'> & {
    salaryBand?: SalaryBand;
  };
  /** The application's scoring status — drives the `scoring_incomplete` context flag. */
  scoringStatus?: 'complete' | 'provisional' | 'failed';
  /**
   * Other live candidate ids that appear to be the SAME person under a different email (matched on
   * name+phone by the caller — the flags engine does not query the DB). Non-empty → duplicate flag.
   */
  duplicateEmails?: string[];
}

function flag(
  kind: CandidateFlag['kind'],
  tier: CandidateFlag['tier'],
  title: string,
  detail: string,
  evidence?: string,
): CandidateFlag {
  return { kind, tier, title, detail, ...(evidence ? { evidence } : {}) };
}

/** Round a LPA number for display without trailing noise. */
function lpa(n: number): string {
  return `${Math.round(n * 10) / 10} LPA`;
}

/** Parse a work-history `dates` free-text into [startYear, endYear] if possible; else null. */
function parseDateRange(dates: string | undefined): { start: number; end: number } | null {
  if (!dates) return null;
  const now = new Date().getUTCFullYear();
  const years = [...dates.matchAll(/(19|20)\d{2}/g)].map((m) => Number(m[0]));
  const present = /present|current|now|till date|ongoing/i.test(dates);
  if (years.length === 0) return null;
  const start = Math.min(...years);
  const end = present ? now : Math.max(...years);
  if (end < start) return null;
  return { start, end };
}

// ---------------------------------------------------------------------------
// Individual flag rules — each returns a CandidateFlag or null.
// ---------------------------------------------------------------------------

/** Salary demand vs the role's approved band. ≥30% over → blocker; 15–30% → caution; unknown → context. */
function ctcFlags(inputs: FlagInputs): CandidateFlag[] {
  const { expectedCtc } = inputs.profile;
  const band = inputs.role.salaryBand;
  const out: CandidateFlag[] = [];

  if (expectedCtc === undefined || expectedCtc === null || expectedCtc <= 0) {
    out.push(
      flag(
        'ctc_unknown',
        'context',
        'Expected salary not provided',
        'Salary expectation is unknown or unparseable — worth confirming in a first call.',
        'expectedCtc not set',
      ),
    );
    return out; // can't compute the over-band flags without a number
  }
  if (band && band.max > 0) {
    const overFrac = (expectedCtc - band.max) / band.max;
    if (overFrac >= CTC_BLOCKER_OVER) {
      out.push(
        flag(
          'ctc_above_band_blocker',
          'blocker',
          'Salary demand well above band',
          `Strong fit, but expected salary is >30% above the approved band — worth exploring whether the number is flexible.`,
          `expected ${lpa(expectedCtc)} vs band max ${lpa(band.max)} (+${Math.round(overFrac * 100)}%)`,
        ),
      );
    } else if (overFrac >= CTC_CAUTION_OVER) {
      out.push(
        flag(
          'ctc_above_band_caution',
          'caution',
          'Salary above band',
          `Expected salary is 15–30% above the approved band — worth exploring in interview.`,
          `expected ${lpa(expectedCtc)} vs band max ${lpa(band.max)} (+${Math.round(overFrac * 100)}%)`,
        ),
      );
    }
  }
  // Current > expected — a common data-entry error worth a sanity check (context).
  const { currentCtc } = inputs.profile;
  if (typeof currentCtc === 'number' && currentCtc > expectedCtc) {
    out.push(
      flag(
        'current_ctc_above_expected',
        'context',
        'Current CTC exceeds expected',
        'Current salary is higher than the expected salary — likely a data-entry slip; worth confirming.',
        `current ${lpa(currentCtc)} > expected ${lpa(expectedCtc)}`,
      ),
    );
  }
  return out;
}

/** Cannot work the required mode (candidate's acceptable modes don't include the role's mode). */
function workModeFlag(inputs: FlagInputs): CandidateFlag | null {
  const modes = inputs.profile.workModes ?? [];
  if (modes.length === 0) return null; // no preference stated → not a mismatch
  if (modes.includes(inputs.role.workMode)) return null;
  return flag(
    'cannot_work_mode',
    'blocker',
    'Work mode mismatch',
    `The role is ${inputs.role.workMode.replace('_', '-')}, which is not among the candidate's acceptable modes — worth confirming availability.`,
    `candidate modes: ${modes.join(', ')} · role: ${inputs.role.workMode}`,
  );
}

/**
 * Normalize a city string to a comparable token: lowercase, drop everything after a dash/comma (roles
 * often read "Bengaluru — ARTGarage Campus"), collapse spaces, and fold the Bangalore/Bengaluru spelling
 * variants (incl. common truncations/typos) to one token so the same city never reads as a mismatch.
 */
function cityToken(s: string | undefined): string {
  let t = (s ?? '')
    .toLowerCase()
    .split(/[—,–\-|(]/)[0]! // "bengaluru — artgarage campus" → "bengaluru "
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    /^beng?al/.test(t) ||
    /^bang?al/.test(t) ||
    t.includes('bengaluru') ||
    t.includes('bangalore')
  ) {
    t = 'bangalore'; // fold bengaluru/bangalore/bengalore/bangal → one token
  }
  return t;
}

/**
 * Location mismatch. Conservative by design: a BLOCKER only when the candidate is in a DIFFERENT city AND
 * has EXPLICITLY said they won't relocate (`relocate === 'no'`). MISSING relocation data is NOT a mismatch
 * (absence of a signal ≠ "won't move") — so the imported cohort, which has no relocate/remote field, is
 * never blocked on location. A relocation/remote signal always clears it.
 */
function locationFlag(inputs: FlagInputs): CandidateFlag | null {
  const city = cityToken(inputs.profile.city);
  const roleLoc = cityToken(inputs.role.location);
  if (!city || !roleLoc) return null; // can't judge without both
  if (city === roleLoc || city.includes(roleLoc) || roleLoc.includes(city)) return null; // same place
  // A relocation/remote signal clears the flag.
  const relocate = inputs.profile.relocate;
  const remote = inputs.profile.remote;
  if (
    relocate === 'india' ||
    relocate === 'bangalore' ||
    remote === 'remote' ||
    remote === 'flex'
  ) {
    return null;
  }
  // Only a POSITIVE "no" relocation trips the blocker; missing data does not.
  if (relocate !== 'no') return null;
  return flag(
    'location_mismatch',
    'blocker',
    'Location mismatch, will not relocate',
    `Candidate is in a different city and has indicated they will not relocate — worth confirming they can be based here.`,
    `candidate: ${inputs.profile.city} · role: ${inputs.role.location}`,
  );
}

/** Experience below the band minimum (blocker) / well above the band max (caution — overqualified). */
function experienceFlags(inputs: FlagInputs): CandidateFlag[] {
  const out: CandidateFlag[] = [];
  const candYears = experienceYears(inputs.profile.experience);
  const band = bandYears(inputs.role.experience);
  if (candYears < band.min) {
    out.push(
      flag(
        'experience_below_band',
        'blocker',
        'Experience below the role band',
        `~${candYears} yrs of experience is below the role's ${band.min}-yr minimum — worth exploring whether the record understates their level.`,
        `candidate ~${candYears} yrs vs band min ${band.min} yrs`,
      ),
    );
  } else if (candYears > band.max + OVERQUALIFIED_TOLERANCE_YEARS && band.max < 40) {
    out.push(
      flag(
        'experience_overqualified',
        'caution',
        'Experience well above the band',
        `~${candYears} yrs is well above the role's ${band.max}-yr ceiling — worth exploring fit, comp, and retention.`,
        `candidate ~${candYears} yrs vs band max ${band.max} yrs`,
      ),
    );
  }
  return out;
}

/** 90-day (or longer / unspecified-long) notice period — a caution for an urgent hire. */
function noticeFlag(inputs: FlagInputs): CandidateFlag | null {
  const notice = inputs.profile.notice;
  if (notice === '90') {
    return flag(
      'long_notice',
      'caution',
      '90-day notice period',
      'A 90-day notice may not suit an urgent hire — worth confirming the real availability date.',
      'notice period: 90 days',
    );
  }
  return null;
}

/** Short average tenure / frequent moves — from parseable work-history dates. Phrased NEUTRALLY. */
function tenureFlag(inputs: FlagInputs): CandidateFlag | null {
  const wh = inputs.profile.workHistory ?? [];
  const spans = wh
    .map((w) => parseDateRange(w.dates))
    .filter((s): s is { start: number; end: number } => s !== null);
  if (spans.length < SHORT_TENURE_MIN_ROLES) return null; // not enough dated roles to judge
  const totalYears = spans.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
  const avg = totalYears / spans.length;
  if (avg >= SHORT_TENURE_YEARS) return null;
  return flag(
    'short_tenure',
    'caution',
    'Frequent moves — worth exploring',
    `Average tenure across ${spans.length} dated roles is ~${Math.round(avg * 10) / 10} yrs — worth exploring the context behind the moves in interview.`,
    `${spans.length} roles, avg ~${Math.round(avg * 10) / 10} yrs each`,
  );
}

/** No résumé — the score is essay-only and not comparable like-for-like (context). */
function noResumeFlag(inputs: FlagInputs): CandidateFlag | null {
  const has =
    inputs.profile.resumeUploaded === true || (inputs.profile.workHistory?.length ?? 0) > 0;
  if (has) return null;
  return flag(
    'no_resume',
    'context',
    'No résumé — essay-only score',
    'No résumé on file, so the FIT score is essay-based and not directly comparable to résumé-scored candidates.',
    'resumeUploaded = false, no work history',
  );
}

/** Scoring still provisional/failed — the /100 isn't final yet (context). */
function scoringFlag(inputs: FlagInputs): CandidateFlag | null {
  if (inputs.scoringStatus === 'provisional') {
    return flag(
      'scoring_incomplete',
      'context',
      'Scoring in progress',
      'The AI-evidence layer has not finished — this is the deterministic (partial) score; the full score is pending.',
      'scoringStatus = provisional',
    );
  }
  if (inputs.scoringStatus === 'failed') {
    return flag(
      'scoring_incomplete',
      'context',
      'AI scoring unavailable',
      'The AI-evidence layer could not score this candidate — this is the deterministic (partial) score only.',
      'scoringStatus = failed',
    );
  }
  return null;
}

/** Industry / domain switch — the candidate's declared job families don't include the role's family. */
function industrySwitchFlag(inputs: FlagInputs): CandidateFlag | null {
  const fams = inputs.profile.jobFamilies ?? [];
  if (fams.length === 0) return null; // nothing declared → don't guess
  if (fams.includes(inputs.role.jobFamily)) return null;
  return flag(
    'industry_switch',
    'context',
    'Domain switch',
    `The candidate's stated job families don't include this role's family — worth exploring the transferability of their experience.`,
    `candidate: ${fams.join(', ')} · role family: ${inputs.role.jobFamily}`,
  );
}

/** Duplicate application under another email (caller passes the matched emails). */
function duplicateFlag(inputs: FlagInputs): CandidateFlag | null {
  const dups = inputs.duplicateEmails ?? [];
  if (dups.length === 0) return null;
  return flag(
    'duplicate_application',
    'context',
    'Possible duplicate applicant',
    'This person appears to have applied under another email — worth de-duplicating before deciding.',
    `also seen as: ${dups.join(', ')}`,
  );
}

/**
 * Compute the DETERMINISTIC context flags for one application. Pure + side-effect-free. The AI flag
 * (résumé contradicts claims) is added separately by the caller (flags-ai.service.ts) — this function
 * never calls an LLM and never touches the score.
 */
export function computeFlags(inputs: FlagInputs): CandidateFlag[] {
  const flags: (CandidateFlag | null)[] = [
    ...ctcFlags(inputs),
    workModeFlag(inputs),
    locationFlag(inputs),
    ...experienceFlags(inputs),
    noticeFlag(inputs),
    tenureFlag(inputs),
    noResumeFlag(inputs),
    scoringFlag(inputs),
    industrySwitchFlag(inputs),
    duplicateFlag(inputs),
  ];
  return flags.filter((f): f is CandidateFlag => f !== null);
}

/** True if ANY flag is a blocker — used by suggested-match ordering (TASK 5) to demote. */
export function hasBlocker(flags: CandidateFlag[] | undefined): boolean {
  return (flags ?? []).some((f) => f.tier === 'blocker');
}

/**
 * Compute the deterministic flags for an APPLICATION row — resolves the role + duplicate emails from the
 * DB and reads the immutable profile snapshot, then delegates to `computeFlags`. Returns [] if the role
 * is gone (defensive; a flagless application is safe). Read-only; never touches the score.
 */
export function applicationFlags(db: Db, row: ApplicationRow): CandidateFlag[] {
  const roleRow = findRoleById(db, row.role_id);
  if (!roleRow) return [];
  const role = rowToRole(roleRow);
  const profile = JSON.parse(row.profile_snapshot_json) as FlagInputs['profile'];
  const duplicateEmails = findDuplicateCandidateEmails(db, row.candidate_id);
  const status = row.scoring_status;
  return computeFlags({
    profile,
    role,
    ...(status === 'provisional' || status === 'failed' || status === 'complete'
      ? { scoringStatus: status }
      : {}),
    ...(duplicateEmails.length > 0 ? { duplicateEmails } : {}),
  });
}
