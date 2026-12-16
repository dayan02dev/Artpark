/**
 * Candidate profile orchestration — the 6-step wizard draft + "Make my profile live". NO SQL here
 * (candidates.repo owns it) and NO HTTP wiring (routes handle status/validation). This layer merges
 * per-step patches into the canonical `profile_json`, derives the FIT inputs at go-live, drives the
 * draft→live lifecycle, and writes audit rows (invariant #7).
 *
 * Two go-live derivations are Session-A DESIGN JUDGEMENTS, not v8 ports (the v8 talent prototype is
 * a pure client demo — its "Make my profile live" just navigates; it computes neither). Both are
 * flagged to the human:
 *   1. jobFamilies — derived from the wizard's external categories via
 *      `@artpark/shared-types/deriveJobFamilies` (see category-map.ts). subFamilies stay empty (the
 *      wizard collects no sub-family granularity).
 *   2. cultureFit — a 0–100 heuristic over the wizard's org-type matrix + comp philosophy (see
 *      `computeCultureFit`). FIT scales it ×15/100 for the culture dimension (2.A.1).
 *
 * Invariants: parsed résumé data is only persisted via an explicit step patch after the candidate
 * confirms on screen (#4) — this layer never auto-submits it; the UI gates the confirm. RBAC (#8)
 * and self-scoping (a candidate only ever touches their own row) are enforced by the route + the
 * `candidateId` from the principal — this layer is always called with the caller's own id.
 */
import type { CandidateProfile, OrgPreference } from '@artpark/shared-types';
import { deriveJobFamilies } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import {
  findCandidateById,
  updateCandidate,
  type CandidateRow,
} from '../repositories/candidates.repo.js';
import { rowToCandidateProfile, type StoredCandidateProfile } from '../db/candidate-mappers.js';
import { rescoreOpenApplicationsForCandidate } from './applications.service.js';

/** The DPDP consent + optional identity fields captured when a draft is started. */
export interface DraftCreateInput {
  consent: boolean;
  firstName?: string | undefined;
  lastName?: string | undefined;
  email?: string | undefined;
}

/**
 * Start (or complete) the candidate's draft after email verification. First sign-in already minted a
 * shell row (status `draft`, consent 0); this records DPDP consent + any identity fields onto it.
 * `consent` MUST be true (400 otherwise). Idempotency: a row that already captured consent — i.e. a
 * draft already properly started, or a live profile — returns 409 (contract's "profile already
 * exists"). Writes an audit row. Returns the profile.
 */
export function startDraft(db: Db, candidateId: string, input: DraftCreateInput): CandidateProfile {
  const row = mustFind(db, candidateId);
  if (input.consent !== true) {
    throw ApiError.badRequest('DPDP consent is required to start a profile', 'CONSENT_REQUIRED');
  }
  if (row.consent === 1) {
    throw ApiError.conflict('A profile already exists for this candidate', 'PROFILE_EXISTS');
  }

  const profile = rowToCandidateProfile(row);
  const next: StoredCandidateProfile = {
    ...profile,
    consent: true,
    ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
    ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
  };

  const saved = updateCandidate(db, candidateId, {
    consent: 1,
    profile_json: JSON.stringify(next),
  })!;
  writeAudit(db, {
    actorId: candidateId,
    persona: 'candidate',
    action: 'candidate.draft_started',
    entityType: 'candidate',
    entityId: candidateId,
    payload: { consent: true },
  });
  return rowToCandidateProfile(saved);
}

/** The caller's own profile. 404 if the row is gone. */
export function getMyProfile(db: Db, candidateId: string): CandidateProfile {
  return rowToCandidateProfile(mustFind(db, candidateId));
}

/**
 * The writable field set for one wizard step. Fields map 1:1 to the v8 steps; the route validates
 * the shape and this map decides which fields a given step number may write, so a patch can only
 * touch its own step's fields (a step-3 patch can't smuggle in a go-live-only field). Unknown fields
 * are rejected by the route's strict schema before reaching here.
 */
const STEP_FIELDS: Readonly<Record<number, readonly (keyof StoredCandidateProfile)[]>> = {
  1: ['firstName', 'lastName', 'email', 'linkedin', 'phone', 'searchStatus', 'affiliation'],
  2: ['city', 'relocate', 'remote', 'workModes', 'notice', 'workAuth'],
  3: ['tracks', 'categories', 'jobTypes', 'experience', 'qualification'],
  4: [
    'expPath',
    'resumeUploaded',
    'resumeFile',
    'skills',
    'workHistory',
    'education',
    'resumeSummary',
  ],
  5: ['orgMatrix', 'compPhilosophy', 'currentCtc', 'expectedCtc', 'ctcFirm', 'stipendOk'],
  6: ['tagline', 'looking', 'proud', 'projectLinks', 'projectFiles'],
} as const;

/**
 * Autosave one wizard step (1–6): merge the patch's fields into the canonical profile. Only the
 * fields belonging to `step` are applied (extra keys were already rejected by the route). Keeps the
 * denormalized `search_status` column in sync when step 1 sets it (the pool filters on it). Parsed
 * résumé/LinkedIn data arrives here ONLY after the on-screen confirm — this layer persists whatever
 * the confirmed patch contains and never auto-submits (invariant #4). Writes an audit row.
 */
export function patchStep(
  db: Db,
  candidateId: string,
  step: number,
  patch: Record<string, unknown>,
): CandidateProfile {
  const row = mustFind(db, candidateId);
  const allowed = STEP_FIELDS[step];
  if (!allowed) throw ApiError.badRequest(`Unknown wizard step ${step}`, 'INVALID_STEP');

  const profile = rowToCandidateProfile(row);
  const next: StoredCandidateProfile = { ...profile };
  const applied: (keyof StoredCandidateProfile)[] = [];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      // Each field was shape-validated by the route's per-step schema. NOTE: object-valued fields
      // (e.g. step-5 `orgMatrix`) are REPLACED wholesale, not deep-merged — the v8 wizard posts the
      // full object each autosave, so a partial patch would intentionally overwrite.
      (next as Record<string, unknown>)[key] = patch[key];
      applied.push(key);
    }
  }

  // An empty/no-op patch (all-optional schemas accept `{}`) changes nothing — skip the write and the
  // audit row so the trail isn't polluted with no-op autosaves. Return the current profile.
  if (applied.length === 0) return profile;

  const fields = {
    profile_json: JSON.stringify(next),
    // Mirror searchStatus into its column so the HR pool `?searchStatus=` filter stays consistent
    // with the profile even before go-live. Only when THIS patch set it (step 1's field).
    ...(applied.includes('searchStatus') && next.searchStatus !== undefined
      ? { search_status: next.searchStatus }
      : {}),
  };
  const saved = updateCandidate(db, candidateId, fields)!;
  writeAudit(db, {
    actorId: candidateId,
    persona: 'candidate',
    action: 'candidate.step_saved',
    entityType: 'candidate',
    entityId: candidateId,
    payload: { step, fields: applied },
  });
  return rowToCandidateProfile(saved);
}

/**
 * The minimum a profile needs before it can go live. Chosen to match the v8 wizard's `required`
 * fields across steps (name/email in step 1; work + notice in step 2; at least one area + job type +
 * experience in step 3; the org matrix + comp firmness + expected CTC in step 5) without demanding
 * the free-text step-6 prose, which is optional in v8. Missing fields → 422 with the list, so the UI
 * can route the candidate back to the offending step.
 */
function missingForGoLive(p: StoredCandidateProfile): string[] {
  const missing: string[] = [];
  const need = (cond: boolean, name: string) => {
    if (!cond) missing.push(name);
  };
  const nonEmpty = (v: unknown): boolean =>
    typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0 : v != null;

  need(nonEmpty(p.firstName), 'firstName');
  need(nonEmpty(p.email), 'email');
  need(nonEmpty(p.city), 'city');
  need(nonEmpty(p.notice), 'notice');
  need(nonEmpty(p.workModes), 'workModes');
  need(nonEmpty(p.categories), 'categories');
  need(nonEmpty(p.jobTypes), 'jobTypes');
  need(nonEmpty(p.experience), 'experience');
  // orgMatrix (CS2.4) + compPhilosophy (PRE.2) removed from the required set — no longer collected by
  // the wizard. A wizard profile without orgMatrix gets a NEUTRAL cultureFit (see computeCultureFit).
  need(nonEmpty(p.expectedCtc), 'expectedCtc');
  return missing;
}

/**
 * The neutral cultureFit for a wizard profile that carries NO org-matrix (CS2.4). A deliberate,
 * documented mid-value — NOT fabricated high/low — so a candidate who never answered a culture
 * question ranks neither favourably nor unfavourably on the FIT culture dimension (55/100 → ~8/15 pts,
 * essentially the "absent/neutral" band). See BUILD_STATE CS2.4: culture DIFFERENTIATION for new
 * wizard candidates is intentionally reduced until a replacement signal lands (v1.1 candidate — culture
 * questions or LLM inference; do NOT build now).
 */
export const NEUTRAL_CULTURE_FIT = 55;

/**
 * v1 cultureFit heuristic — 0–100 (DESIGN JUDGEMENT, flagged to the human). ARTPARK is a NON-PROFIT
 * research/innovation foundation, so "culture fit" measures alignment with that context.
 *
 * CS2.4: the org-type matrix was removed from the wizard — it was the heuristic's only input. A profile
 * with NO orgMatrix now returns the fixed NEUTRAL value (55), not a fabricated score. When an orgMatrix
 * IS present (seed candidates, or import), the original weighted heuristic still applies, so seeded
 * scores stay varied for the HR demo. (`compPhilosophy` was dropped earlier in PRE.2.)
 *
 * Weighted heuristic (present-orgMatrix path): start at neutral 50, weight each org type by how
 * ARTPARK-like it is (nonprofit/academic/early positive, enterprise negative), `pref`=+w / `ok`=0 /
 * `no`=−w, clamp 0–100. A mission-aligned profile lands ~95, an enterprise-only one <50. This runs only
 * at go-live for wizard/import profiles; seed HARD-CODES cultureFit, so seeded scores and the
 * hand-computed FIT fixtures (which pass cultureFit to the scorer directly) are unaffected.
 */
export function computeCultureFit(p: StoredCandidateProfile): number {
  const matrix = (p.orgMatrix ?? {}) as Partial<Record<string, OrgPreference>>;
  // No org signal at all (the CS2.4 wizard path) → the documented neutral value, not a computed 50.
  if (Object.keys(matrix).length === 0) return NEUTRAL_CULTURE_FIT;

  let score = 50;
  const pts: Record<OrgPreference, number> = { pref: 1, ok: 0, no: -1 };
  const weights: Record<string, number> = {
    nonprofit: 20,
    academic: 14,
    early: 11,
    growth: 3,
    enterprise: -8,
  };
  for (const [type, weight] of Object.entries(weights)) {
    const pref = matrix[type];
    if (pref) score += weight * pts[pref];
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Make the profile live: validate completeness (422 with the missing list), derive `jobFamilies`
 * from the wizard categories, compute `cultureFit`, stamp/increment `profileVersion`, flip status to
 * `live`, and serialize the canonical `profile_json`. Idempotent-ish: re-going-live re-derives and
 * bumps the version (contract: "increments on each re-go-live"). Keeps the denormalized
 * `search_status`/`job_families_json` columns in sync. Writes an audit row.
 */
export function goLive(db: Db, candidateId: string): CandidateProfile {
  const row = mustFind(db, candidateId);
  const profile = rowToCandidateProfile(row);

  const missing = missingForGoLive(profile);
  if (missing.length > 0) {
    throw ApiError.unprocessable(
      `Profile is incomplete; missing: ${missing.join(', ')}`,
      'PROFILE_INCOMPLETE',
    );
  }

  const jobFamilies = deriveJobFamilies(profile.categories ?? []);
  const cultureFit = computeCultureFit(profile);
  const profileVersion = (row.profile_version ?? 0) + 1;

  const live: StoredCandidateProfile = {
    ...profile,
    status: 'live',
    profileVersion,
    jobFamilies,
    // The wizard collects no sub-family granularity — leave empty (additive; FIT sub-family earns 0).
    subFamilies: [],
    cultureFit,
  };

  const saved = updateCandidate(db, candidateId, {
    status: 'live',
    profile_version: profileVersion,
    profile_json: JSON.stringify(live),
    job_families_json: JSON.stringify(jobFamilies),
    ...(live.searchStatus !== undefined ? { search_status: live.searchStatus } : {}),
  })!;
  writeAudit(db, {
    actorId: candidateId,
    persona: 'candidate',
    action: 'candidate.went_live',
    entityType: 'candidate',
    entityId: candidateId,
    payload: { profileVersion, jobFamilies, cultureFit },
  });

  // If this candidate had earlier quick-applied (name + email only), those applications hold a
  // profile-incomplete FIT placeholder. Now that they're live, re-score their still-open applications
  // against the real profile so HR sees a genuine FIT (2.A.2). Decided applications stay frozen.
  rescoreOpenApplicationsForCandidate(db, candidateId);

  return rowToCandidateProfile(saved);
}

/** Load the caller's row or 404. */
function mustFind(db: Db, candidateId: string): CandidateRow {
  const row = findCandidateById(db, candidateId);
  if (!row) throw ApiError.notFound('Profile not found');
  return row;
}
