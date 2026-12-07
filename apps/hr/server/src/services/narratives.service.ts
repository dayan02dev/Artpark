/**
 * Narrative service (WS2 step 6) — the recruiter-facing "why this candidate fits this role" text for
 * the CandidateModal AI summary. NO SQL here (repos own it) and NO HTTP wiring.
 *
 * HARD RULES (contract 1.1.0):
 *   • DECORATIVE ONLY — this never computes or alters a FIT score or ranking. It EXPLAINS an
 *     already-computed deterministic breakdown; the frozen scorer stays the sole ranking authority.
 *   • The prompt is built from ONLY the FIT breakdown + role JD + non-sensitive profile fields
 *     (tagline, families, skills, city). It NEVER includes salary/CTC, hide_from, email, or phone.
 *   • Fallback-safe: no key or a provider error/timeout → the deterministic template rationale
 *     (`source: 'template'`), never an error to the caller.
 *   • Cached per (candidate, role, scoring_version, profile_version) — a pair is never re-generated.
 *   • Every LLM CALL writes an audit row (event only, no payload).
 */
import type { CandidateProfile, FitBreakdown, Role } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { rowToRole } from '../db/role-mappers.js';
import { findRoleById, type RoleRowWithCounts } from '../repositories/roles.repo.js';
import { findCandidateById } from '../repositories/candidates.repo.js';
import { findApplicationByCandidateAndRole } from '../repositories/applications.repo.js';
import { findCachedNarrative, upsertNarrative } from '../repositories/narratives.repo.js';
import { scoreCandidateV1, type ScorableRoleV1 } from './fit/index.js';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';

// The llm-client defaults (3s timeout, 200 max_tokens) are tuned for a fast non-reasoning model and
// are too tight for a REASONING model (e.g. GLM 5.3 Flash), which "thinks" before emitting the
// narrative — 3s aborts and 200 tokens is spent on reasoning. Give the narrative generous, env-tunable
// room so it degrades to the template ONLY on a genuine failure, not on reasoning overhead.
const NARRATIVE_TIMEOUT_MS = Math.min(
  120_000,
  Math.max(3_000, Number(process.env['LLM_NARRATIVE_TIMEOUT_MS']) || 30_000),
);
const NARRATIVE_MAX_TOKENS = Math.min(
  16_000,
  Math.max(200, Number(process.env['LLM_NARRATIVE_MAX_TOKENS']) || 2_000),
);

export interface NarrativeResult {
  narrative: string;
  source: 'llm' | 'template';
  model?: string;
  cached?: boolean;
}

/** Narrow a role row to the FIT-scorable fields (for a pool candidate with no application yet). */
function roleToScorable(role: Role): ScorableRoleV1 {
  return {
    jobFamily: role.jobFamily,
    workMode: role.workMode,
    experience: role.experience,
    ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
    ...(role.salaryBand !== undefined ? { salaryBand: role.salaryBand } : {}),
  };
}

/**
 * The SAFE, non-sensitive projection of a candidate profile the prompt may see. Deliberately OMITS
 * salary/CTC (expectedCtc/currentCtc), hide_from, email, phone, and LinkedIn — a curated allow-list,
 * not a redaction, so a new sensitive field can never leak by default.
 */
export interface SafeProfileForPrompt {
  tagline?: string;
  city?: string;
  experience?: string;
  jobFamilies?: string[];
  subFamilies?: string[];
  skills?: string[];
  looking?: string;
}

/** Build the safe projection — ONLY the allow-listed fields. */
export function toSafeProfile(
  profile: CandidateProfile & { skills?: string[] },
): SafeProfileForPrompt {
  return {
    ...(profile.tagline ? { tagline: profile.tagline } : {}),
    ...(profile.city ? { city: profile.city } : {}),
    ...(profile.experience ? { experience: profile.experience } : {}),
    ...(profile.jobFamilies ? { jobFamilies: profile.jobFamilies } : {}),
    ...(profile.subFamilies ? { subFamilies: profile.subFamilies } : {}),
    ...(profile.skills ? { skills: profile.skills } : {}),
    ...(profile.looking ? { looking: profile.looking } : {}),
  };
}

/** The system prompt — pins the model to a recruiter voice and the decorative, factual remit. */
const SYSTEM_PROMPT =
  'You are an ARTPARK recruiting assistant. In 3–4 concise sentences, explain to a hiring manager ' +
  'WHY this candidate fits this role, grounded ONLY in the FIT breakdown and facts provided. Be ' +
  'specific and factual; do not invent experience, do not mention salary, and do not speculate about ' +
  'protected attributes. Write in plain professional English.';

/**
 * Sanitize a dimension's reason before it enters the prompt. The `salary` dimension's reason embeds
 * the candidate's expected/current CTC (e.g. "Expected 42 LPA sits inside the band") — sensitive data
 * we must NOT send to the LLM. We keep the dimension + its points (so the model sees salary is a
 * strong/weak signal) but replace the CTC-bearing sentence with a generic one.
 */
function safeReason(dimension: string, earned: number, max: number, reason: string): string {
  if (dimension === 'salary') {
    return earned >= max
      ? 'Compensation expectations align with the role.'
      : earned > 0
        ? 'Compensation expectations are close to the role.'
        : 'Compensation expectations may be a stretch for the role.';
  }
  return reason;
}

/** Build the user prompt from the SAFE fields + the (salary-sanitized) breakdown + the role JD. */
export function buildPrompt(role: Role, safe: SafeProfileForPrompt, fit: FitBreakdown): string {
  const dims = fit.breakdown
    .map(
      (d) =>
        `- ${d.dimension}: ${d.earned}/${d.max} — ${safeReason(d.dimension, d.earned, d.max, d.reason)}`,
    )
    .join('\n');
  const jd = role.jd?.summary ?? role.title;
  return [
    `ROLE: ${role.title} (${role.jobFamily}${role.subFamily ? ` / ${role.subFamily}` : ''})`,
    `ROLE SUMMARY: ${jd}`,
    ``,
    `CANDIDATE (non-sensitive facts only):`,
    safe.tagline ? `- Tagline: ${safe.tagline}` : '',
    safe.city ? `- City: ${safe.city}` : '',
    safe.experience ? `- Experience level: ${safe.experience}` : '',
    safe.jobFamilies?.length ? `- Job families: ${safe.jobFamilies.join(', ')}` : '',
    safe.skills?.length ? `- Skills: ${safe.skills.join(', ')}` : '',
    safe.looking ? `- Looking for: ${safe.looking}` : '',
    ``,
    `DETERMINISTIC FIT BREAKDOWN (score ${fit.score}/100, ${fit.matched ? 'MATCHED' : 'not matched'}):`,
    dims,
    ``,
    `Write the 3–4 sentence narrative now.`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** The deterministic template fallback — the top FIT reasons stitched into a sentence. */
function templateNarrative(candidateName: string, fit: FitBreakdown): string {
  const reasons = (fit.topReasons ?? []).slice(0, 3);
  if (reasons.length === 0) {
    return `${candidateName} scores ${fit.score}/100 against this role on the deterministic FIT breakdown.`;
  }
  return (
    `${candidateName} scores ${fit.score}/100 against this role. ` +
    `Key strengths: ${reasons.join('; ')}.`
  );
}

/**
 * Resolve the candidate's FIT breakdown for a role: the stored breakdown if they applied, else a
 * fresh deterministic score for a live pool candidate. Returns the breakdown + the profile +
 * profileVersion (part of the cache key). 404 if the candidate or role is unknown / not scorable.
 */
function resolveFit(
  db: Db,
  roleRow: RoleRowWithCounts,
  candidateId: string,
): { fit: FitBreakdown; profile: CandidateProfile; profileVersion: number; name: string } {
  const candRow = findCandidateById(db, candidateId);
  if (!candRow) throw ApiError.notFound('Candidate not found');
  const role = rowToRole(roleRow);

  const application = findApplicationByCandidateAndRole(db, candidateId, roleRow.id);
  if (application) {
    // Use the STORED breakdown (what HR sees) so the narrative explains exactly that.
    const fit = JSON.parse(application.fit_breakdown_json) as FitBreakdown;
    const profile = JSON.parse(application.profile_snapshot_json) as CandidateProfile;
    return {
      fit,
      profile,
      profileVersion: profile.profileVersion ?? candRow.profile_version ?? 0,
      name: nameOf(profile),
    };
  }

  // A pool candidate who hasn't applied: they must be live to have a scorable profile.
  if (candRow.status !== 'live') {
    throw ApiError.notFound('No FIT breakdown available for this candidate and role');
  }
  const profile = JSON.parse(candRow.profile_json) as CandidateProfile;
  const fit = scoreCandidateV1(profile, roleToScorable(role));
  return {
    fit,
    profile,
    profileVersion: candRow.profile_version ?? profile.profileVersion ?? 0,
    name: nameOf(profile),
  };
}

function nameOf(profile: CandidateProfile): string {
  const n = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim();
  return n || 'This candidate';
}

/**
 * Get the narrative for (role, candidate). Cache-first; on a miss, try the LLM over the SAFE prompt;
 * on any LLM failure, return the deterministic template (not cached, so it retries later). A real LLM
 * generation is cached and audited. `client` is injectable for tests (defaults to the process client).
 */
export async function getCandidateNarrative(
  db: Db,
  actorUserId: string | null,
  roleId: string,
  candidateId: string,
  client: LlmClient = llmClient,
): Promise<NarrativeResult> {
  const roleRow = findRoleById(db, roleId);
  if (!roleRow) throw ApiError.notFound('Role not found');

  const { fit, profile, profileVersion, name } = resolveFit(db, roleRow, candidateId);
  const scoringVersion = fit.version;
  const key = { candidateId, roleId, scoringVersion, profileVersion };

  // 1. Cache hit → return it (never re-generate a paid narrative).
  const cached = findCachedNarrative(db, key);
  if (cached) {
    return {
      narrative: cached.narrative,
      source: cached.source,
      cached: true,
      ...(cached.model ? { model: cached.model } : {}),
    };
  }

  // 2. Try the LLM over the SAFE prompt (only when a key is wired).
  if (client.enabled) {
    const role = rowToRole(roleRow);
    const safe = toSafeProfile(profile);
    const result = await client.complete({
      system: SYSTEM_PROMPT,
      user: buildPrompt(role, safe, fit),
      maxTokens: NARRATIVE_MAX_TOKENS,
      timeoutMs: NARRATIVE_TIMEOUT_MS,
    });
    // Audit the CALL itself (event only, no payload) regardless of outcome.
    writeAudit(db, {
      actorId: actorUserId,
      persona: 'hr',
      action: 'narrative.generated',
      entityType: 'candidate',
      entityId: candidateId,
      payload: { roleId, ok: result.ok, model: client.model },
    });
    if (result.ok) {
      upsertNarrative(db, key, { narrative: result.text, model: result.model });
      return { narrative: result.text, source: 'llm', model: result.model, cached: false };
    }
  }

  // 3. Fallback: the deterministic template (NOT cached, so a later call retries the LLM).
  return { narrative: templateNarrative(name, fit), source: 'template', cached: false };
}
