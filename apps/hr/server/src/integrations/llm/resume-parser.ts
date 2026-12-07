/**
 * Resume parser (PRE.3) — turns raw resume/profile TEXT into the structured `ParsedResume` the wizard
 * step-4 confirm screen pre-fills. Adapter-first, mirroring the narrative seam: callers pass an
 * injectable `LlmClient`, so tests never touch the real provider.
 *
 * HARD RULES:
 *   • NEVER auto-submitted — this only produces a parse; the candidate confirms on screen (invariant #4).
 *     Nothing here writes to the DB.
 *   • The model is asked for STRICT JSON only; the output is zod-validated to the contract shape, so a
 *     malformed/hallucinated response is rejected (→ caller falls back to the mock parser).
 *   • `ok:false` on missing key / timeout / provider error / invalid JSON — the caller degrades, never
 *     surfaces an error to the candidate.
 */
import { z } from 'zod';
import type { ParsedResume } from '@artpark/shared-types';
import type { LlmClient } from './llm-client.js';

/** The strict shape we accept back from the model. Extra keys are stripped; every field is optional
 *  so a partial parse (e.g. skills only) is still usable on the confirm screen. */
const parsedResumeSchema = z
  .object({
    experience: z
      .array(
        z
          .object({
            title: z.string().optional(),
            company: z.string().optional(),
            dates: z.string().optional(),
            description: z.string().optional(),
          })
          .strip(),
      )
      .optional(),
    education: z
      .array(
        z
          .object({
            degree: z.string().optional(),
            school: z.string().optional(),
            years: z.string().optional(),
          })
          .strip(),
      )
      .optional(),
    skills: z.array(z.string()).optional(),
    summary: z.string().optional(),
    links: z.array(z.string()).optional(),
  })
  .strip();

export type ResumeParseResult =
  | { ok: true; parsed: ParsedResume; model: string }
  | { ok: false; reason: 'no_key' | 'timeout' | 'error' | 'invalid_json' };

/** The system prompt — pins the model to a factual extraction task returning ONLY JSON. */
const SYSTEM_PROMPT =
  'You are a resume parser. Extract structured data from the resume text the user provides and ' +
  'return ONLY a JSON object (no prose, no markdown fences) with this exact shape: ' +
  '{ "experience": [{ "title": string, "company": string, "dates": string, "description": string }], ' +
  '"education": [{ "degree": string, "school": string, "years": string }], ' +
  '"skills": string[], "summary": string, "links": string[] }. ' +
  'Use ONLY facts present in the text — never invent employers, dates, or degrees. Omit a field if it ' +
  'is not present. "summary" is a one-line professional headline. "links" are any URLs found ' +
  '(portfolio, GitHub, LinkedIn, publications). Keep descriptions to one short sentence.';

/**
 * Strip a possible ```json … ``` fence and parse the first JSON object in the model's reply. Models
 * occasionally wrap JSON in prose or fences despite the instruction, so we extract defensively.
 */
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

/**
 * Parse resume text via the LLM. Returns the validated `ParsedResume` on success, or an `ok:false`
 * reason the caller uses to fall back to the deterministic mock. `client.enabled === false` (no key)
 * short-circuits to `no_key` without a network call. Never throws.
 */
/**
 * The parse deadline. UNLIKE the recruiter narrative (a 3s background nicety), the résumé parse is a
 * foreground, user-waiting action with a spinner — and a multi-page resume legitimately takes longer
 * than 3s to turn into ~1KB of structured JSON on Gemini Flash. 12s balances "wait for a real parse"
 * against "don't hang forever". Overridable via LLM_PARSE_TIMEOUT_MS.
 */
const PARSE_TIMEOUT_MS = Number(process.env['LLM_PARSE_TIMEOUT_MS']) || 12000;

export async function parseResumeText(text: string, client: LlmClient): Promise<ResumeParseResult> {
  if (!client.enabled) return { ok: false, reason: 'no_key' };

  // A resume is longer than a narrative; allow a larger token budget AND a longer deadline for the
  // JSON reply (the 3s narrative default aborts real multi-page parses — the bug this fixes).
  const result = await client.complete({
    system: SYSTEM_PROMPT,
    user: `RESUME TEXT:\n${text}`,
    maxTokens: 1200,
    timeoutMs: PARSE_TIMEOUT_MS,
  });
  if (!result.ok) return { ok: false, reason: result.reason };

  const raw = extractJson(result.text);
  if (raw === null) return { ok: false, reason: 'invalid_json' };
  const parsed = parsedResumeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_json' };

  return { ok: true, parsed: parsed.data as ParsedResume, model: result.model };
}
