/**
 * FIT v3 AI-evidence service (task V3.3; culture dim added in scoring finalization) — the LLM-scored
 * half of the fit-v3 scorer. Scores the FOUR AI dimensions (work_relevance 18 · project_impact 13 ·
 * culture_environment 9 · education_relevance 5 = 45) for ONE (candidate profile, role) pair. Pairs
 * with the DETERMINISTIC layer in `fit.service.v3.ts`, which emits those four dims as `earned: 0`
 * PENDING placeholders — this module produces their REAL earned points + quoted evidence.
 *
 * MIRRORS `narratives.service.ts`: a curated allow-list projection (never a redaction), cache-first,
 * audit-the-call-only (no content), fallback-safe (a provider failure NEVER throws to the caller), and
 * an injectable `LlmClient` (defaults to the process client). It differs in TWO ways the rubric
 * demands: the response is STRICTLY schema-validated (zod) and MUST carry a non-empty QUOTED evidence
 * string per dimension, and a validation failure retries the call ONCE before falling back to a
 * PROVISIONAL result.
 *
 * HARD RULES:
 *   • ONE LLM call per (candidate, role, profile_version) — plus at most one retry on a bad response.
 *   • temperature 0, 15s timeout, tokens sized for a 4-dimension JSON reply.
 *   • the prompt sees ONLY work history, skills, education, projects (links/files as text), the role
 *     JD and role skills — NEVER name/email/phone/salary/CTC/hideFrom (an ALLOW-LIST, not a redaction).
 *   • each dimension's earned points are CLAMPED to its `DIMENSION_MAX_V3` — the AI layer can never
 *     earn more than its own 45 pts, and can NEVER touch the deterministic 55.
 *   • only a REAL `source:'llm'` result is cached; a provisional is never cached (so it retries later).
 *   • a small concurrency semaphore gates the LLM calls so a catch-up sweep can't fire N at once.
 */
import { z } from 'zod';
import type { Db } from '../../db/index.js';
import { writeAudit } from '../../audit/audit-log.js';
import { llmClient, type LlmClient } from '../../integrations/llm/llm-client.js';
import {
  findCachedAiEvidence,
  upsertAiEvidence,
  type AiEvidenceKey,
  type AiEvidenceDimensionRow,
} from '../../repositories/ai-evidence.repo.js';
import {
  AI_DIMENSIONS_V3,
  DIMENSION_MAX_V3,
  FIT_CONFIG_V3,
  type AiDimensionV3,
} from './fit.config.v3.js';
import type { ScorableProfileV3, ScorableRoleV3 } from './fit.service.v3.js';

// ---------------------------------------------------------------------------
// Public shapes.
// ---------------------------------------------------------------------------

/** One AI dimension's scored result: the earned points, its max, a human reason, and a QUOTE. */
export interface AiEvidenceDimension {
  dimension: AiDimensionV3;
  earned: number;
  max: number;
  reason: string;
  /** A SHORT (≤~200 char) quote or paraphrase from the supplied resume/profile text justifying the points. */
  evidence: string;
}

/**
 * The result of scoring the four AI dimensions. `source:'llm'` is a real, validated model score (and
 * is cached); `source:'provisional'` is the fallback (all four dims at earned 0) used when the LLM is
 * unavailable / errors / times out / returns an unusable response — it is NEVER cached, so a later
 * call retries the LLM.
 */
export interface AiEvidenceResult {
  dimensions: AiEvidenceDimension[];
  source: 'llm' | 'provisional';
  model?: string | undefined;
  cached?: boolean | undefined;
  /**
   * WHY a provisional fallback happened — set ONLY on `source:'provisional'` so a caller (the V3.4
   * runner) can log/audit the miss: `'timeout'`/`'api_error'`/`'no_key'` map from the client
   * `{ok:false}` reasons; `'schema_reject'` is a parse/validation failure that survived the retry.
   * Absent on a real `source:'llm'` result. Optional (`| undefined`) for `exactOptionalPropertyTypes`.
   */
  reason?: AiEvidenceFailureReason | undefined;
}

/** The provisional-fallback reason surfaced on an `AiEvidenceResult` (V3.4 needs it to log + audit). */
export type AiEvidenceFailureReason = 'timeout' | 'api_error' | 'schema_reject' | 'no_key';

/** Map a client `{ok:false}` transport reason → the public provisional reason. */
function transportReason(reason: 'no_key' | 'timeout' | 'error'): AiEvidenceFailureReason {
  return reason === 'timeout' ? 'timeout' : reason === 'no_key' ? 'no_key' : 'api_error';
}

/** The extra (non-deterministic) profile fields this layer reads — education/work/projects. */
export interface AiEvidenceProfile extends ScorableProfileV3 {
  /** Cache-key identity + version. */
  candidateId: string;
  profileVersion: number;
  /** Parsed education entries (from the wizard/resume parse) — not on `ScorableProfileV3`. */
  education?:
    | { degree?: string | undefined; school?: string | undefined; years?: string | undefined }[]
    | undefined;
  /**
   * The candidate's own substantial free-text answers — not on `ScorableProfileV3`. For an imported,
   * résumé-less cohort these essays are the PRIMARY evidence material (work_relevance / project_impact
   * / culture_environment all read from them), so they must reach the prompt.
   */
  essays?: { question: string; answer: string }[] | undefined;
}

/** The role fields this layer reads — JD text + skills, keyed by id for the cache. */
export interface AiEvidenceRole extends ScorableRoleV3 {
  id: string;
  title: string;
  jd?:
    | {
        summary?: string | undefined;
        about?: string | undefined;
        doing?: string[] | undefined;
        looking?: string[] | undefined;
        nice?: string[] | undefined;
      }
    | undefined;
}

// ---------------------------------------------------------------------------
// Tuning constants.
// ---------------------------------------------------------------------------

/**
 * RUBRIC VERSION — bump this WHENEVER the AI-evidence prompt or rubric anchors change, so cached scores
 * from the OLD rubric are invalidated automatically. The AI-evidence cache key is
 * (candidate, role, scoring_version, profile_version), and `scoring_version` there is
 * `AI_EVIDENCE_CACHE_VERSION` below — NOT the plain `'fit-v3'`. Without this suffix, a rubric change would
 * silently CACHE-HIT the old evidence and the re-score would be a no-op (the exact trap the V3.5b re-tune
 * and the import flow had to dodge by hand). This does NOT touch the immutable per-application
 * `scoring_version` (still `'fit-v3'`) — only the cache key.
 *
 *   r1 — original V3.3 rubric (verbatim-quote evidence).
 *   r2 — 2026-07-31: short quote/paraphrase (≤200 chars) + lenient repair-parse (schema-reject fix).
 *   r3 — 2026-08-04: first work_relevance tighten (over-corrected — pushed 18/18 to ZERO; superseded).
 *   r4 — 2026-08-04: re-calibrated work_relevance — 18 is EARNED but reachable (owns core remit at
 *        comparable scope), 14 is strong-but-smaller-scope; discriminate at the top, don't deflate.
 */
const RUBRIC_VERSION = 'r4';

/**
 * The value stored in the AI-evidence cache's `scoring_version` column / read key. Composes the FIT config
 * version with the rubric version so a rubric bump invalidates the cache. Exported for the runner + the
 * off-application scorer so ALL cache-key sites agree on one value.
 */
export const AI_EVIDENCE_CACHE_VERSION = `${FIT_CONFIG_V3.version}+${RUBRIC_VERSION}`;

/** Deterministic scoring — the rubric anchors are the only variation we want. */
const TEMPERATURE = 0;
/**
 * Per-call deadline. 15s default; a REASONING model (e.g. GLM) that "thinks" before emitting the JSON
 * can be slower, so it's overridable via `LLM_EVIDENCE_TIMEOUT_MS`.
 */
const TIMEOUT_MS = Math.min(
  120_000,
  Math.max(3_000, Number(process.env['LLM_EVIDENCE_TIMEOUT_MS']) || 15_000),
);
/**
 * Token budget for the reply. 900 fits a 4-dimension JSON object with a short quote+reason each on a
 * NON-reasoning model. A reasoning model spends tokens thinking BEFORE the JSON, so 900 truncates the
 * output (→ schema_reject). Overridable via `LLM_EVIDENCE_MAX_TOKENS` (bump it for reasoning models).
 */
const MAX_TOKENS = Math.min(
  16_000,
  Math.max(300, Number(process.env['LLM_EVIDENCE_MAX_TOKENS']) || 900),
);
/**
 * Max concurrent LLM calls across the whole module — the semaphore ceiling. A catch-up sweep or a bulk
 * import that scores many (candidate, role) pairs must not fire them all at once. The single-apply
 * production path only ever holds one slot, so this bounds bulk work: a batch import wants headroom
 * (~10–12) to finish a cohort in seconds; a conservative deployment can dial it down. Configurable via
 * `LLM_MAX_CONCURRENCY` (default 12), clamped to [1, 32] so a bad value can't disable or flood the gate.
 * Mirrors the `Number(process.env[...]) || default` idiom used for `LLM_PARSE_TIMEOUT_MS`.
 */
const MAX_CONCURRENT_LLM_CALLS = Math.min(
  32,
  Math.max(1, Number(process.env['LLM_MAX_CONCURRENCY']) || 12),
);

// ---------------------------------------------------------------------------
// Concurrency gate — a tiny semaphore.
// ---------------------------------------------------------------------------

let inFlight = 0;
const waiters: Array<() => void> = [];

/** Acquire a slot (resolves immediately if under the cap, else queues). */
function acquire(): Promise<void> {
  if (inFlight < MAX_CONCURRENT_LLM_CALLS) {
    inFlight += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => waiters.push(resolve));
}

/** Release a slot and hand it to the next waiter, if any. */
function release(): void {
  const next = waiters.shift();
  if (next) {
    next(); // hand the held slot straight to the waiter (inFlight stays the same)
  } else {
    inFlight -= 1;
  }
}

// ---------------------------------------------------------------------------
// Allow-list projection — ONLY the fields the prompt may see.
// ---------------------------------------------------------------------------

/**
 * The SAFE, non-sensitive projection of a candidate profile the AI-evidence prompt may see.
 * Deliberately an ALLOW-LIST (like `toSafeProfile`), not a redaction: name, email, phone, city,
 * salary/CTC (expectedCtc/currentCtc), hideFrom, LinkedIn, etc. are simply never copied here, so a new
 * sensitive field added to `CandidateProfile` can NEVER leak into the prompt by default.
 */
export interface SafeAiEvidenceProfile {
  skills: string[];
  workHistory: { title?: string; company?: string; dates?: string; description?: string }[];
  education: { degree?: string; school?: string; years?: string }[];
  projectLinks: string[];
  /** Project files reduced to display text only (filename + type) — never a URL/path or bytes. */
  projectFiles: string[];
  /** The candidate's own free-text essay answers — the PRIMARY evidence for a résumé-less import cohort. */
  essays: { question: string; answer: string }[];
}

/** Build the safe projection — ONLY the allow-listed evidence fields. */
export function toSafeAiEvidenceProfile(profile: AiEvidenceProfile): SafeAiEvidenceProfile {
  return {
    skills: (profile.skills ?? []).filter((s) => !!s && s.trim().length > 0),
    workHistory: (profile.workHistory ?? []).map((w) => ({
      ...(w.title ? { title: w.title } : {}),
      ...(w.company ? { company: w.company } : {}),
      ...(w.dates ? { dates: w.dates } : {}),
      ...(w.description ? { description: w.description } : {}),
    })),
    education: (profile.education ?? []).map((e) => ({
      ...(e.degree ? { degree: e.degree } : {}),
      ...(e.school ? { school: e.school } : {}),
      ...(e.years ? { years: e.years } : {}),
    })),
    projectLinks: (profile.projectLinks ?? []).filter((l) => !!l && l.trim().length > 0),
    projectFiles: (profile.projectFiles ?? []).map((f) =>
      f.contentType ? `${f.filename} (${f.contentType})` : f.filename,
    ),
    essays: (profile.essays ?? [])
      .filter((e) => e.answer && e.answer.trim().length > 0)
      .map((e) => ({ question: e.question, answer: e.answer })),
  };
}

/** The safe view of the role — JD text + skills only (no salary band, no internal fields). */
export interface SafeAiEvidenceRole {
  title: string;
  jobFamily: string;
  subFamily?: string;
  summary: string;
  about?: string;
  doing: string[];
  looking: string[];
  requiredSkills: string[];
  niceToHaveSkills: string[];
}

export function toSafeAiEvidenceRole(role: AiEvidenceRole): SafeAiEvidenceRole {
  return {
    title: role.title,
    jobFamily: role.jobFamily,
    ...(role.subFamily ? { subFamily: role.subFamily } : {}),
    summary: role.jd?.summary ?? role.title,
    ...(role.jd?.about ? { about: role.jd.about } : {}),
    doing: role.jd?.doing ?? [],
    looking: role.jd?.looking ?? [],
    requiredSkills: role.requiredSkills ?? [],
    niceToHaveSkills: role.niceToHaveSkills ?? [],
  };
}

// ---------------------------------------------------------------------------
// Prompt — strict rubric with per-score-level anchors.
// ---------------------------------------------------------------------------

const WORK_MAX = DIMENSION_MAX_V3['work_relevance']; // 18
const PROJECT_MAX = DIMENSION_MAX_V3['project_impact']; // 13
const CULTURE_MAX = DIMENSION_MAX_V3['culture_environment']; // 9
const EDU_MAX = DIMENSION_MAX_V3['education_relevance']; // 5

/**
 * The system prompt — pins the model to score ONLY from the supplied evidence, never invent, and emit
 * STRICT JSON only. It must NOT reward anything it cannot quote.
 */
export const AI_EVIDENCE_SYSTEM_PROMPT =
  'You are an ARTPARK hiring evidence assessor. Score a candidate against a role on exactly four ' +
  'dimensions, using ONLY the evidence provided below. NEVER invent experience, skills, employers, ' +
  'projects, or degrees that are not present in the supplied text. If evidence for a dimension is ' +
  'absent, score it low and say so. For EVERY dimension you MUST return a non-empty "evidence" field ' +
  'grounded in the candidate evidence provided (work history, skills, education, or projects) — not ' +
  'the role text. Keep "evidence" SHORT: at most ~200 characters. Quote a single specific phrase or ' +
  'sentence if it is that short; otherwise PARAPHRASE the relevant fact concisely in your own words. ' +
  'Do NOT copy long passages, do NOT echo the prompt structure, and do NOT include unescaped double ' +
  'quotes inside JSON string values (escape them as \\" or paraphrase to avoid them). Output STRICT ' +
  'JSON ONLY, no prose, no markdown fences.';

/**
 * The strict rubric block, with per-score-level anchors for each of the three dimensions.
 *
 * project_impact / culture_environment / education_relevance reward genuinely-qualified candidates
 * generously (V3.5b): their top anchors are reachable by a strong in-domain candidate. work_relevance is
 * DELIBERATELY STRICTER (Task 2, 2026-08-04, rubric r3): it saturated at 76% perfect because a generically
 * in-domain record earned the full 18. Its top anchor is now RESERVED for "has done substantially this job
 * at this scope/seniority", with the strong-candidate default at 14 — so the dimension discriminates at
 * the top instead of tying everyone. The "score ONLY from evidence, never invent, always quote" contract
 * is UNCHANGED — the change is how strong evidence maps to points, never inventing evidence not present.
 */
const RUBRIC = [
  `DIMENSION 1 — work_relevance (0..${WORK_MAX}): how directly the candidate has DONE THIS ROLE'S CORE`,
  `WORK, weighing SCOPE and SENIORITY, not just "is in the domain". This is the DISCRIMINATING dimension:`,
  `the difference between ${WORK_MAX} and ${Math.round(WORK_MAX * 0.78)} is real and you MUST use it — do not default everyone to one`,
  `level. Judge on: (a) direct ownership of the role's CORE responsibilities end-to-end, (b) SCOPE (team`,
  `size, org size, breadth of remit), (c) SENIORITY (operated at or above this role's level). Anchors:`,
  `  ${WORK_MAX} — has OWNED this role's core remit END-TO-END at COMPARABLE-OR-GREATER scope/seniority. A`,
  `     genuinely strong candidate who has run this kind of role at this kind of scale reaches ${WORK_MAX}; it is`,
  `     EARNED, not automatic, but it is NOT reserved for a flawless unicorn — clear ownership at`,
  `     comparable scope is enough. (Expect a real minority of a strong pool here, not zero and not most.)`,
  `  ${Math.round(WORK_MAX * 0.78)} — clearly relevant and qualified in-domain, owning most core responsibilities, BUT with a`,
  `     REAL gap in SCOPE (materially smaller team/org or narrower remit), OR in SENIORITY, OR missing one`,
  `     core responsibility area. The strong candidate who has done ADJACENT-but-smaller or PART of this`,
  `     role belongs here — not ${WORK_MAX}.`,
  `  ${Math.round(WORK_MAX * 0.61)} — solidly relevant: a good chunk of the core work is evidenced, but with a NOTABLE gap`,
  `     in domain, seniority, or more than one key responsibility area.`,
  `  ${Math.round(WORK_MAX * 0.33)} — partially relevant: adjacent domain or transferable skills, some real overlap but`,
  `     clear gaps in the core responsibilities.`,
  `  ${Math.round(WORK_MAX * 0.15)} — weakly relevant: only tangential overlap; little of the role's core work is`,
  `     evidenced.`,
  `  0 — no relevant work history evidenced for this role.`,
  `  Discriminate honestly: reward true scope/ownership at ${WORK_MAX}, place strong-but-smaller-scope at ${Math.round(WORK_MAX * 0.78)}.`,
  ``,
  `DIMENSION 2 — project_impact (0..${PROJECT_MAX}): the quality, scope, and demonstrated IMPACT of`,
  `the candidate's PROJECTS — including projects DESCRIBED within the work history, not only the`,
  `About-you project links/files. A described project with a real, concrete outcome earns strong`,
  `credit; a LINK OR FILE IS NOT REQUIRED for a high score — do not penalise good described work just`,
  `because no URL is attached. Links/files are corroborating evidence, a small bonus, never a gate.`,
  `Anchors:`,
  `  ${PROJECT_MAX}: substantial project work with clear, relevant, concrete outcomes (shipped, scaled,`,
  `     measured, or deployed) — whether described in the work history or backed by links/files.`,
  `  ${Math.round(PROJECT_MAX * 0.73)}: solid relevant project work with described outcomes and real`,
  `     scope; a strong-but-normal candidate's described shipped work lands here even with no link.`,
  `  ${Math.round(PROJECT_MAX * 0.4)}: projects exist and are relevant but impact is modest, small-`,
  `     scope, or only briefly described.`,
  `  0: no project work of any kind evidenced (none described, linked, or filed).`,
  ``,
  `DIMENSION 3 — culture_environment (0..${CULTURE_MAX}): evidence that the candidate has CREATED NEW`,
  `INITIATIVES AND OWNED THEM end-to-end — founded, launched, or built programs/teams/functions from`,
  `zero and drove them, especially around culture, people, org-building, or ecosystem development.`,
  `Reward demonstrated OWNERSHIP and INITIATION, not participation. Score ONLY from quoted evidence; if`,
  `the record shows only "ran"/"supported"/"was part of" existing programs, that is NOT founding —`,
  `score it mid or low. Anchors:`,
  `  ${CULTURE_MAX}: clearly FOUNDED or LAUNCHED one or more initiatives from zero and OWNED them`,
  `     end-to-end — "founded", "launched", "set up", "built from scratch", "established the first",`,
  `     "created and led" — with evidence of the outcome. Startup/deep-tech/research/incubator context`,
  `     they helped build strengthens this.`,
  `  ${Math.round(CULTURE_MAX * (2 / 3))}: strong ownership of a NEW program or function they drove —`,
  `     led a build-out, stood up a new process/team, owned a significant new initiative even if not`,
  `     literally "founded".`,
  `  ${Math.round(CULTURE_MAX * (1 / 3))}: participated in or ran EXISTING programs, or contributed to`,
  `     initiatives owned by others — real involvement but not initiation/ownership.`,
  `  0: no evidence of creating or owning initiatives; purely execution within an existing structure,`,
  `     or no relevant evidence at all.`,
  ``,
  `DIMENSION 4 — education_relevance (0..${EDU_MAX}): how well the candidate's EDUCATION supports the`,
  `role. IMPORTANT: a strong portfolio or work record CAN OUTWEIGH a weak or mismatched degree — do`,
  `NOT penalise a candidate whose work history and projects already evidence the required capability`,
  `simply because their degree is unrelated or absent. Anchors:`,
  `  ${EDU_MAX}: degree is relevant to the role's field, OR the work/project record already evidences`,
  `     the capability regardless of the degree. A relevant degree earns the FULL ${EDU_MAX}.`,
  `  ${Math.round(EDU_MAX * 0.6)}: education is adjacent/partially relevant, or a mismatched degree is`,
  `     substantially offset by a relevant work/project record.`,
  `  0: education is unrelated AND the work/project record does not compensate.`,
].join('\n');

/**
 * Build the user prompt from the SAFE role + SAFE profile projection. Nothing sensitive can appear
 * here because both projections are allow-lists.
 */
export function buildAiEvidencePrompt(
  role: SafeAiEvidenceRole,
  safe: SafeAiEvidenceProfile,
): string {
  const wh = safe.workHistory.length
    ? safe.workHistory
        .map(
          (w, i) =>
            `  ${i + 1}. ${[w.title, w.company, w.dates].filter(Boolean).join(' | ') || '(untitled)'}` +
            (w.description ? `\n     ${w.description}` : ''),
        )
        .join('\n')
    : '  (none provided)';
  const edu = safe.education.length
    ? safe.education
        .map(
          (e) =>
            `  - ${[e.degree, e.school, e.years].filter(Boolean).join(' | ') || '(unspecified)'}`,
        )
        .join('\n')
    : '  (none provided)';
  const projLinks = safe.projectLinks.length
    ? safe.projectLinks.map((l) => `  - ${l}`).join('\n')
    : '  (none provided)';
  const projFiles = safe.projectFiles.length
    ? safe.projectFiles.map((f) => `  - ${f}`).join('\n')
    : '  (none provided)';
  // The candidate's own free-text answers. For an imported, résumé-less cohort these are the RICHEST
  // evidence — they carry the OKR/hiring/ownership narrative that a one-line current role can't.
  const essays = safe.essays.length
    ? safe.essays.map((e) => `  Q: ${e.question}\n  A: ${e.answer}`).join('\n\n')
    : '  (none provided)';

  return [
    `ROLE: ${role.title} (${role.jobFamily}${role.subFamily ? ` / ${role.subFamily}` : ''})`,
    `ROLE SUMMARY: ${role.summary}`,
    role.about ? `ROLE DETAIL: ${role.about}` : '',
    role.doing.length ? `RESPONSIBILITIES:\n${role.doing.map((d) => `  - ${d}`).join('\n')}` : '',
    role.looking.length ? `REQUIREMENTS:\n${role.looking.map((l) => `  - ${l}`).join('\n')}` : '',
    `REQUIRED SKILLS: ${role.requiredSkills.join(', ') || '(none listed)'}`,
    `NICE-TO-HAVE SKILLS: ${role.niceToHaveSkills.join(', ') || '(none listed)'}`,
    ``,
    `=== CANDIDATE EVIDENCE (score ONLY from this; quote from it) ===`,
    `SKILLS: ${safe.skills.join(', ') || '(none listed)'}`,
    `WORK HISTORY:`,
    wh,
    `EDUCATION:`,
    edu,
    `PROJECT LINKS:`,
    projLinks,
    `PROJECT FILES:`,
    projFiles,
    `CANDIDATE'S OWN ANSWERS (their most detailed, first-person evidence — weight these heavily):`,
    essays,
    ``,
    `=== SCORING RUBRIC ===`,
    RUBRIC,
    ``,
    `Return STRICT JSON ONLY in exactly this shape (no markdown, no commentary).`,
    `Each "evidence" is a SHORT quote or paraphrase, at most ~200 characters, with no unescaped quotes:`,
    `{`,
    `  "work_relevance":      { "points": <int 0..${WORK_MAX}>, "evidence": "<short quote/paraphrase ≤200 chars>", "reason": "<one sentence>" },`,
    `  "project_impact":      { "points": <int 0..${PROJECT_MAX}>, "evidence": "<short quote/paraphrase ≤200 chars>", "reason": "<one sentence>" },`,
    `  "culture_environment": { "points": <int 0..${CULTURE_MAX}>, "evidence": "<short quote/paraphrase ≤200 chars>", "reason": "<one sentence>" },`,
    `  "education_relevance": { "points": <int 0..${EDU_MAX}>, "evidence": "<short quote/paraphrase ≤200 chars>", "reason": "<one sentence>" }`,
    `}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

// ---------------------------------------------------------------------------
// Response schema — zod, strict, evidence required.
// ---------------------------------------------------------------------------

/** One dimension entry in the LLM JSON: integer points + a NON-EMPTY evidence quote + a reason. */
const DimensionResponse = z.object({
  points: z.number().int(),
  evidence: z.string().trim().min(1),
  reason: z.string().trim().min(1).optional(),
});

const AiEvidenceResponse = z.object({
  work_relevance: DimensionResponse,
  project_impact: DimensionResponse,
  culture_environment: DimensionResponse,
  education_relevance: DimensionResponse,
});
type AiEvidenceResponseParsed = z.infer<typeof AiEvidenceResponse>;

/**
 * Strip any markdown fences the model may wrap the JSON in, then parse. Returns the validated object
 * or null (unparseable / schema-invalid / points out of the [0,max] range → REJECT so we retry/fall
 * back). Over-max points are REJECTED here (not silently clamped) — see the decision note in the
 * service header of the tests: a model that ignores the ceiling is behaving badly, so we prefer to
 * retry once and then fall back to a provisional rather than trust a partially-hallucinated score.
 */
export function parseAndValidate(text: string): AiEvidenceResponseParsed | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch {
    // Lenient repair before giving up: the most common breakage is a long `evidence`/`reason` value
    // containing UNESCAPED double-quotes (the model copies a quote-laden passage into the string). Try
    // to repair that and re-parse ONCE; if repair still fails, reject (retry/fallback upstream).
    const repaired = repairEvidenceJson(cleaned);
    if (repaired === null) return null;
    try {
      json = JSON.parse(repaired);
    } catch {
      return null;
    }
  }
  const parsed = AiEvidenceResponse.safeParse(json);
  if (!parsed.success) return null;

  // Reject any dimension whose points exceed its configured max (a well-behaved model never does this).
  if (
    parsed.data.work_relevance.points > WORK_MAX ||
    parsed.data.work_relevance.points < 0 ||
    parsed.data.project_impact.points > PROJECT_MAX ||
    parsed.data.project_impact.points < 0 ||
    parsed.data.culture_environment.points > CULTURE_MAX ||
    parsed.data.culture_environment.points < 0 ||
    parsed.data.education_relevance.points > EDU_MAX ||
    parsed.data.education_relevance.points < 0
  ) {
    return null;
  }
  return parsed.data;
}

/**
 * Best-effort repair of the ONE malformed-JSON case we see in practice: a string value (evidence/reason)
 * that contains UNESCAPED double-quotes because the model copied a quote-laden passage into it. Returns a
 * repaired JSON string to re-parse, or null if it doesn't look repairable.
 *
 * Approach: isolate the outermost `{…}` object, then walk it char-by-char tracking whether we're inside a
 * JSON string. A `"` that OPENS or CLOSES a value is one that sits at a structural boundary — after `:` /
 * `[` / `,` / `{` (opening) or immediately before `,` / `}` / `]` / `:` (closing, ignoring whitespace).
 * Any other `"` seen while inside a string is a stray inner quote → escape it as `\"`. This is deliberately
 * conservative: if the structure is too far gone to track, callers still get a clean reject-and-retry.
 */
function repairEvidenceJson(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  const body = text.slice(start, end + 1);

  let out = '';
  let inString = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === '\\' && inString) {
      // Preserve existing escape sequences verbatim (e.g. \" \\ \n).
      out += ch + (body[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch !== '"') {
      out += ch;
      continue;
    }
    if (!inString) {
      // A quote outside a string always opens one.
      inString = true;
      out += ch;
      continue;
    }
    // We're inside a string and hit a `"`. Is it the CLOSING quote (next non-space is structural)?
    let j = i + 1;
    while (
      j < body.length &&
      (body[j] === ' ' || body[j] === '\n' || body[j] === '\t' || body[j] === '\r')
    )
      j++;
    const next = body[j];
    if (next === ':' || next === ',' || next === '}' || next === ']' || next === undefined) {
      inString = false; // legitimate closing quote
      out += ch;
    } else {
      out += '\\"'; // stray inner quote → escape it
    }
  }
  return out;
}

/** Defensive clamp so a dimension can NEVER exceed its max (belt-and-braces after validation). */
function clamp(points: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(points)));
}

/** Map a validated response → the public per-dimension result rows. */
function toDimensions(parsed: AiEvidenceResponseParsed): AiEvidenceDimension[] {
  const one = (dim: AiDimensionV3, r: z.infer<typeof DimensionResponse>): AiEvidenceDimension => {
    const max = DIMENSION_MAX_V3[dim];
    const earned = clamp(r.points, max);
    return {
      dimension: dim,
      earned,
      max,
      reason: r.reason ?? `Scored ${earned}/${max} from the supplied evidence.`,
      evidence: r.evidence.trim(),
    };
  };
  return [
    one('work_relevance', parsed.work_relevance),
    one('project_impact', parsed.project_impact),
    one('culture_environment', parsed.culture_environment),
    one('education_relevance', parsed.education_relevance),
  ];
}

/** The provisional fallback: all three AI dims at earned 0, with an honest reason and no evidence. */
function provisionalDimensions(): AiEvidenceDimension[] {
  return AI_DIMENSIONS_V3.map((dim) => ({
    dimension: dim,
    earned: 0,
    max: DIMENSION_MAX_V3[dim],
    reason: 'AI evidence scoring unavailable — provisional score.',
    evidence: '',
  }));
}

// ---------------------------------------------------------------------------
// Orchestration.
// ---------------------------------------------------------------------------

export interface ScoreAiEvidenceInput {
  profile: AiEvidenceProfile;
  role: AiEvidenceRole;
  /** Audit actor id (a users.id) or null; the call is audited regardless of outcome. */
  actorUserId?: string | null;
}

/**
 * Score the three AI dimensions for one (candidate profile, role) pair.
 *
 * Flow (mirrors the narrative service, plus retry + strict validation):
 *   1. CACHE HIT → return the cached real LLM result (never re-score a paid pair).
 *   2. LLM disabled (no key) → PROVISIONAL (not cached).
 *   3. ONE LLM call (temp 0, 15s, allow-list prompt). Validate strictly. On a bad/parse-failed/invalid
 *      response → RETRY ONCE. If the retry also fails validation → PROVISIONAL.
 *   4. On the first `{ok:false}` from the client (no key mid-flight / timeout / error) → PROVISIONAL
 *      immediately (no retry — a transport failure isn't fixed by re-asking the same instant).
 *   5. A REAL validated result is CACHED + returned; a PROVISIONAL is NEVER cached (so it retries later).
 *   6. EVERY call attempt is audited (event only: {roleId, ok, source, model}) — no prompt/evidence text.
 *
 * `client` is injectable for tests; defaults to the process client.
 */
export async function scoreAiEvidence(
  db: Db,
  input: ScoreAiEvidenceInput,
  client: LlmClient = llmClient,
): Promise<AiEvidenceResult> {
  const { profile, role } = input;
  const key: AiEvidenceKey = {
    candidateId: profile.candidateId,
    roleId: role.id,
    scoringVersion: AI_EVIDENCE_CACHE_VERSION, // config version + rubric version → rubric-aware cache key
    profileVersion: profile.profileVersion,
  };

  // 1. Cache hit → return the stored real LLM result.
  const cached = findCachedAiEvidence(db, key);
  if (cached) {
    return {
      dimensions: cached.dimensions.map((d) => coerceCachedRow(d)),
      source: 'llm',
      cached: true,
      model: cached.model,
    };
  }

  // 2. No key wired → provisional, not cached.
  if (!client.enabled) {
    return {
      dimensions: provisionalDimensions(),
      source: 'provisional',
      cached: false,
      reason: 'no_key',
    };
  }

  const safeRole = toSafeAiEvidenceRole(role);
  const safeProfile = toSafeAiEvidenceProfile(profile);
  const user = buildAiEvidencePrompt(safeRole, safeProfile);

  await acquire();
  let result: AiEvidenceResult;
  try {
    result = await runWithRetry(db, input, client, user);
  } finally {
    release();
  }

  // 5. Cache ONLY a real LLM result.
  if (result.source === 'llm' && result.model) {
    upsertAiEvidence(db, key, {
      dimensions: result.dimensions.map((d) => ({
        dimension: d.dimension,
        earned: d.earned,
        max: d.max,
        reason: d.reason,
        evidence: d.evidence,
      })),
      model: result.model,
    });
  }
  return result;
}

/** Run the LLM call, validate, and retry ONCE on a bad response. Audits every attempt. */
async function runWithRetry(
  db: Db,
  input: ScoreAiEvidenceInput,
  client: LlmClient,
  user: string,
): Promise<AiEvidenceResult> {
  const MAX_ATTEMPTS = 2; // one call + one retry
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const res = await client.complete({
      system: AI_EVIDENCE_SYSTEM_PROMPT,
      user,
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
      temperature: TEMPERATURE,
    });

    if (!res.ok) {
      // Transport failure (no key / timeout / error). Audit and fall back — a retry won't help now.
      auditCall(db, input, { ok: false, source: 'provisional', model: client.model });
      return {
        dimensions: provisionalDimensions(),
        source: 'provisional',
        cached: false,
        reason: transportReason(res.reason),
      };
    }

    const parsed = parseAndValidate(res.text);
    if (parsed) {
      auditCall(db, input, { ok: true, source: 'llm', model: res.model });
      return {
        dimensions: toDimensions(parsed),
        source: 'llm',
        model: res.model,
        cached: false,
      };
    }

    // Bad/invalid response. Audit this attempt as a validation miss (still a completed call).
    auditCall(db, input, { ok: true, source: 'provisional', model: res.model });
    // Loop retries ONCE; after the last attempt, fall through to the provisional below.
  }
  // Both attempts parsed/validated badly — the model returned an unusable response shape.
  return {
    dimensions: provisionalDimensions(),
    source: 'provisional',
    cached: false,
    reason: 'schema_reject',
  };
}

/** Audit ONE call attempt — event only, NEVER the prompt or evidence text. */
function auditCall(
  db: Db,
  input: ScoreAiEvidenceInput,
  meta: { ok: boolean; source: 'llm' | 'provisional'; model: string },
): void {
  writeAudit(db, {
    actorId: input.actorUserId ?? null,
    // 'hr' when a recruiter triggered it; null for a system-driven catch-up sweep (no user actor).
    // (`Persona` has no 'system' member — a system action carries a null persona, per the audit sink.)
    persona: input.actorUserId ? 'hr' : null,
    action: 'fit.ai_evidence_scored',
    entityType: 'candidate',
    entityId: input.profile.candidateId,
    payload: { roleId: input.role.id, ok: meta.ok, source: meta.source, model: meta.model },
  });
}

/** Re-clamp a cached row on read (belt-and-braces; the stored value is already clamped). */
function coerceCachedRow(d: AiEvidenceDimensionRow): AiEvidenceDimension {
  const dim = d.dimension as AiDimensionV3;
  const max = DIMENSION_MAX_V3[dim] ?? d.max;
  return {
    dimension: dim,
    earned: clamp(d.earned, max),
    max,
    reason: d.reason,
    evidence: d.evidence,
  };
}
