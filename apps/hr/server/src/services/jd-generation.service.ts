/**
 * AI JD generation from a short HR prompt (FIN.3) — behind `POST /roles/generate-jd`. HR types
 * something like "senior robotics engineer for the healthcare AI team, 4-7 yrs, hybrid Bangalore" and
 * gets a complete structured JD drafted, which lands in the editable PostRole form (NEVER auto-saved,
 * NEVER auto-submitted — a guardrail, like the résumé parse).
 *
 * Adapter-first (reuses the injectable `LlmClient`). Strict-JSON prompt, zod-validated onto the
 * Role/RoleJD fields. Fixed template (jd-generation.prompt.ts) so every JD comes out in ARTPARK's voice.
 *
 * TAXONOMY SAFETY (the sharp requirement): the generated jobFamily/subFamily are validated against the
 * WTW taxonomy in shared-types. On a mismatch we RE-PROMPT ONCE with the exact allowed lists; if it
 * STILL fails we leave those two fields BLANK for HR to pick — we never guess a close-sounding value.
 *
 * SALARY: the model returns `suggestedSalaryBand`, surfaced to the UI as a clearly-labelled SUGGESTION.
 * Finance owns the authoritative band (FIN.2); HR must not read an LLM guess as a budget.
 *
 * FALLBACK: no key / timeout / error / unparseable → `source: 'unavailable'` with an empty draft, so
 * HR simply fills the form manually as today. Never throws. Cached per prompt (HR-triggered, low-volume).
 */
import { z } from 'zod';
import type { GeneratedJd, WorkMode, JobType, ExperienceBand } from '@artpark/shared-types';
import {
  ALL_JOB_FAMILIES,
  isJobFamily,
  isValidFamilySubPair,
  subFamiliesFor,
} from '@artpark/shared-types';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';
import {
  jdSystemPrompt,
  jdUserPrompt,
  taxonomyBlock,
  WORK_MODES,
  JOB_TYPES,
  EXPERIENCE_BANDS,
} from '../integrations/llm/jd-generation.prompt.js';

/** The generate request. */
export interface GenerateJdInput {
  prompt: string;
}

// Env-tunable for a REASONING model. GLM 5.3 Flash spends output tokens "thinking" before it emits the
// JD JSON, so the original 900-token budget truncated the (large, array-heavy) payload mid-object →
// extractJson returned null → `source:'unavailable'` ("AI drafting isn't available right now"). Give it
// generous, env-tunable room so it degrades to manual entry ONLY on a genuine failure, not on reasoning
// overhead. `LLM_JD_MAX_TOKENS` / `LLM_JD_TIMEOUT_MS`.
// GLM 5.3's reasoning + the large structured-JD payload takes ~28s end to end (measured), so a 30s
// budget times out at the edge. Default to 60s — a JD draft is a deliberate, low-frequency HR action
// where waiting a few more seconds beats a false "unavailable". A re-prompt doubles the worst case.
const TIMEOUT_MS = Math.min(
  120_000,
  Math.max(3_000, Number(process.env['LLM_JD_TIMEOUT_MS']) || 60_000),
);
const MAX_TOKENS = Math.min(
  16_000,
  Math.max(300, Number(process.env['LLM_JD_MAX_TOKENS']) || 8_000),
);

/** The strict shape we accept from the model (family/sub are validated separately, so string here). */
const rawJdSchema = z
  .object({
    title: z.string().optional(),
    summary: z.string().optional(),
    team: z.string().optional(),
    location: z.string().optional(),
    workMode: z.string().optional(),
    jobType: z.string().optional(),
    experience: z.string().optional(),
    jobFamily: z.string().optional(),
    subFamily: z.string().optional(),
    about: z.string().optional(),
    doing: z.array(z.string()).optional(),
    looking: z.array(z.string()).optional(),
    nice: z.array(z.string()).optional(),
    requiredSkills: z.array(z.string()).optional(),
    niceToHaveSkills: z.array(z.string()).optional(),
    suggestedSalaryBand: z.object({ min: z.number(), max: z.number() }).optional(),
  })
  .strip();

type RawJd = z.infer<typeof rawJdSchema>;

/** Strip a possible ```json fence and parse the first JSON object. */
function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Coerce an enum-ish string to a valid member, or undefined (the UI leaves it for HR to pick). */
function coerceEnum<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T | undefined {
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** The taxonomy block for the prompt (families + their subs). */
function taxonomyForPrompt(): string {
  return taxonomyBlock(
    ALL_JOB_FAMILIES.map((family) => ({ family, subs: subFamiliesFor(family) })),
  );
}

/**
 * Validate the model's family/sub against the WTW taxonomy. Returns the accepted pair (either may be
 * undefined) plus a `note` describing what was dropped (for the UI), and whether a re-prompt is
 * warranted. Rules:
 *   • family not in ALL_JOB_FAMILIES → drop BOTH (a sub without a valid family is meaningless).
 *   • family valid, sub present but not a member → keep the family, drop the sub.
 *   • both valid → keep both.
 */
function validateTaxonomy(
  family: string | undefined,
  sub: string | undefined,
): { family?: string; subFamily?: string; note?: string; invalid: boolean } {
  if (family !== undefined && !isJobFamily(family)) {
    return {
      note: `The suggested job family "${family}" is not in the ARTPARK taxonomy — please pick a family and sub-family.`,
      invalid: true,
    };
  }
  if (family === undefined) {
    // No family suggested at all — nothing to validate, but flag so HR knows to pick one.
    return { note: 'Please select a job family and sub-family.', invalid: sub !== undefined };
  }
  if (sub !== undefined && !isValidFamilySubPair(family, sub)) {
    return {
      family,
      note: `The suggested sub-family "${sub}" does not belong to "${family}" — please pick a sub-family.`,
      invalid: true,
    };
  }
  return {
    family,
    ...(sub !== undefined ? { subFamily: sub } : {}),
    invalid: false,
  };
}

/** Assemble the final `GeneratedJd` from a raw model object + a validated taxonomy result. */
function toGeneratedJd(raw: RawJd, model: string): GeneratedJd {
  const tax = validateTaxonomy(raw.jobFamily, raw.subFamily);
  const jd = {
    ...(raw.about !== undefined ? { about: raw.about } : {}),
    ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
    ...(raw.doing !== undefined ? { doing: raw.doing } : {}),
    ...(raw.looking !== undefined ? { looking: raw.looking } : {}),
    ...(raw.nice !== undefined ? { nice: raw.nice } : {}),
  };
  const workMode = coerceEnum<WorkMode>(raw.workMode, WORK_MODES);
  const jobType = coerceEnum<JobType>(raw.jobType, JOB_TYPES);
  const experience = coerceEnum<ExperienceBand>(raw.experience, EXPERIENCE_BANDS);
  return {
    source: 'llm',
    model,
    ...(raw.title !== undefined ? { title: raw.title } : {}),
    ...(raw.team !== undefined ? { team: raw.team } : {}),
    ...(raw.location !== undefined ? { location: raw.location } : {}),
    ...(workMode !== undefined ? { workMode } : {}),
    ...(jobType !== undefined ? { jobType } : {}),
    ...(experience !== undefined ? { experience } : {}),
    ...(tax.family !== undefined
      ? { jobFamily: tax.family as NonNullable<GeneratedJd['jobFamily']> }
      : {}),
    ...(tax.subFamily !== undefined
      ? { subFamily: tax.subFamily as NonNullable<GeneratedJd['subFamily']> }
      : {}),
    jd,
    ...(raw.requiredSkills !== undefined ? { requiredSkills: raw.requiredSkills } : {}),
    ...(raw.niceToHaveSkills !== undefined ? { niceToHaveSkills: raw.niceToHaveSkills } : {}),
    ...(raw.suggestedSalaryBand !== undefined
      ? { suggestedSalaryBand: raw.suggestedSalaryBand }
      : {}),
    ...(tax.note !== undefined ? { taxonomyNote: tax.note } : {}),
  };
}

/** An empty "couldn't generate" result — HR fills the form manually. */
function unavailable(reason: GeneratedJd['reason']): GeneratedJd {
  return { source: 'unavailable', jd: {}, ...(reason !== undefined ? { reason } : {}) };
}

// In-memory cache keyed by the normalized prompt (HR-triggered, low-volume; a re-generate is free).
const cache = new Map<string, GeneratedJd>();

/**
 * Generate a JD from an HR prompt. LLM with a fixed template; taxonomy-validated with a single
 * re-prompt; blanks the family/sub if it still fails; `source:'unavailable'` on any LLM failure.
 * `client` injectable for tests. Never throws.
 */
export async function generateJd(
  input: GenerateJdInput,
  client: LlmClient = llmClient,
): Promise<GeneratedJd> {
  const prompt = input.prompt.trim();
  const key = prompt.toLowerCase();
  const cached = cache.get(key);
  if (cached) return cached;

  if (!client.enabled) {
    // Do NOT cache the unavailable result — a key may be wired later.
    return unavailable('no_key');
  }

  const taxonomy = taxonomyForPrompt();

  // First attempt.
  const first = await client.complete({
    system: jdSystemPrompt(),
    user: jdUserPrompt(prompt, taxonomy),
    maxTokens: MAX_TOKENS,
    timeoutMs: TIMEOUT_MS,
  });
  if (!first.ok) {
    return unavailable(
      first.reason === 'no_key' ? 'no_key' : first.reason === 'timeout' ? 'timeout' : 'error',
    );
  }
  const firstRaw = extractJson(first.text);
  const firstParsed = firstRaw === null ? null : rawJdSchema.safeParse(firstRaw);
  if (!firstParsed || !firstParsed.success) {
    return unavailable('invalid_json');
  }

  // If the taxonomy is already valid, done.
  const firstTax = validateTaxonomy(firstParsed.data.jobFamily, firstParsed.data.subFamily);
  if (!firstTax.invalid) {
    const result = toGeneratedJd(firstParsed.data, first.model);
    cache.set(key, result);
    return result;
  }

  // Re-prompt ONCE, telling the model exactly what was wrong.
  const retry = await client.complete({
    system: jdSystemPrompt(),
    user: jdUserPrompt(prompt, taxonomy, {
      retryReason: firstTax.note ?? 'the job family or sub-family was invalid',
    }),
    maxTokens: MAX_TOKENS,
    timeoutMs: TIMEOUT_MS,
  });
  if (retry.ok) {
    const retryRaw = extractJson(retry.text);
    const retryParsed = retryRaw === null ? null : rawJdSchema.safeParse(retryRaw);
    if (retryParsed && retryParsed.success) {
      // toGeneratedJd re-validates: if the retry is now valid we keep the family/sub; if it STILL
      // fails, validateTaxonomy leaves them blank (with the note) — we never guess.
      const result = toGeneratedJd(retryParsed.data, retry.model);
      cache.set(key, result);
      return result;
    }
  }

  // Re-prompt failed to parse — fall back to the FIRST parse but with the family/sub left BLANK
  // (they were invalid) so HR picks them. Every other field the model produced is still usable.
  const blanked: RawJd = { ...firstParsed.data };
  delete blanked.jobFamily;
  delete blanked.subFamily;
  const result = toGeneratedJd(blanked, first.model);
  // Ensure the note is present even though family/sub are now simply absent.
  if (result.taxonomyNote === undefined) {
    result.taxonomyNote = 'Please select a job family and sub-family for this role.';
  }
  cache.set(key, result);
  return result;
}
