/**
 * The ONE AI-based candidate flag: "résumé contradicts stated claims" (TASK 4, CONTEXT tier). An LLM
 * reads ONLY the allow-listed evidence (work history / education / skills / essays — never name/email/
 * phone/salary) and reports a concrete internal contradiction WITH the quote that shows it, or nothing.
 *
 * GUARDRAILS (same posture as candidate-signals, which this reuses):
 *   • Allow-list projection (`toSafeSignalsProfile`) — no sensitive fields reach the prompt.
 *   • The result is run through `tripsProtectedFilter` — a contradiction that mentions any protected
 *     characteristic is DROPPED (defence-in-depth beyond the prompt instruction).
 *   • Fallback-safe: no key / error / timeout / bad JSON → returns null (no flag), never throws.
 *   • Never affects the score. Phrased "worth exploring", cites the contradiction verbatim.
 *   • Contradiction ONLY (e.g. "claims 8 yrs but the dated roles sum to ~3"); NOT a quality judgement,
 *     NOT an employment-gap comment, NOT anything about the person.
 */
import { z } from 'zod';
import type { CandidateFlag, CandidateProfile } from '@artpark/shared-types';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';
import { logError } from '../logger.js';
import {
  toSafeSignalsProfile,
  buildSignalsPrompt,
  tripsProtectedFilter,
} from './candidate-signals.service.js';

// Env-tunable for a REASONING model (GLM 5.3 Flash spends tokens thinking before the flag JSON, so
// the original 400-token budget truncated it). `LLM_FLAGS_MAX_TOKENS` / `LLM_FLAGS_TIMEOUT_MS`.
const TIMEOUT_MS = Math.min(
  120_000,
  Math.max(3_000, Number(process.env['LLM_FLAGS_TIMEOUT_MS']) || 30_000),
);
const MAX_TOKENS = Math.min(
  16_000,
  Math.max(200, Number(process.env['LLM_FLAGS_MAX_TOKENS']) || 4_000),
);

const SYSTEM_PROMPT = [
  'You are an ARTPARK hiring data-integrity checker. Read ONLY the candidate evidence below and report',
  'AT MOST ONE concrete INTERNAL CONTRADICTION in it — where the record contradicts itself (e.g. claimed',
  'total years of experience vs the dated roles; a claimed skill/seniority the work history does not',
  'support; a title vs the described responsibilities). Report a contradiction ONLY if it is clear from',
  'the text; if the record is internally consistent, return null.',
  'HARD RULES: quote the exact conflicting text as evidence. Do NOT judge quality, do NOT comment on',
  'employment gaps, and NEVER mention or infer age, gender, caste, religion, marital/family status,',
  'health, or politics. Ignore the candidate’s name entirely.',
  'Return STRICT JSON ONLY: {"contradiction": string|null, "evidence": string}. If none, contradiction=null.',
].join(' ');

const responseSchema = z.object({
  contradiction: z.string().trim().min(1).nullable(),
  evidence: z.string().trim().default(''),
});

export interface ResumeContradictionInput {
  profile: CandidateProfile & { skills?: string[] };
}

/**
 * Compute the résumé-contradiction flag for a candidate, or null. On-demand (called when HR opens the
 * modal); fallback-safe. Returns a single CONTEXT `CandidateFlag` or null.
 */
export async function resumeContradictionFlag(
  input: ResumeContradictionInput,
  client: LlmClient = llmClient,
): Promise<CandidateFlag | null> {
  if (!client.enabled) return null;
  const safe = toSafeSignalsProfile(input.profile);
  // No résumé work history → nothing to contradict.
  if (safe.workHistory.length === 0 && safe.essays.length === 0) return null;

  try {
    const result = await client.complete({
      system: SYSTEM_PROMPT,
      // Reuse the signals prompt body as the EVIDENCE block (same allow-listed projection).
      user: buildSignalsPrompt(safe),
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
    });
    if (!result.ok) return null;

    const cleaned = result.text
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/, '')
      .trim();
    let json: unknown;
    try {
      json = JSON.parse(cleaned);
    } catch {
      return null;
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success || parsed.data.contradiction === null) return null;

    const candidateFlag: CandidateFlag = {
      kind: 'resume_contradicts_claims',
      tier: 'context',
      title: 'Résumé may contradict itself',
      detail: `Worth exploring in interview: ${parsed.data.contradiction}`,
      ...(parsed.data.evidence ? { evidence: parsed.data.evidence } : {}),
    };
    // GUARDRAIL: drop anything that trips the protected-characteristic filter (defence-in-depth).
    if (
      tripsProtectedFilter({
        kind: 'domain',
        observation: candidateFlag.detail,
        evidence: candidateFlag.evidence ?? '',
        sourceLabel: 'resume',
      })
    ) {
      return null;
    }
    return candidateFlag;
  } catch (err) {
    logError('resumeContradictionFlag failed', err);
    return null;
  }
}
