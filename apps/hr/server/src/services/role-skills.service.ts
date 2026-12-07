/**
 * Role skills auto-draft (V3.1) — behind `POST /roles/draft-skills`. Given the JD content (title +
 * family + bullets), asks the LLM to draft `requiredSkills` + `niceToHaveSkills` for the PostRole form
 * to pre-fill. HR reviews/edits/confirms before save — this NEVER writes to a role.
 *
 * Adapter-first (reuses the injectable `LlmClient`). Strict-JSON prompt, zod-validated. On no key / LLM
 * error / invalid JSON it falls back to a deterministic keyword extraction over the bullets (so the
 * button ALWAYS returns something). Cached per JD-hash (an in-memory LRU — the action is HR-triggered
 * and low-volume; a re-draft of the same JD is free).
 */
import { z } from 'zod';
import type { DraftedSkills, RoleJD } from '@artpark/shared-types';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';

/** The JD content the draft operates on (title/family optional; jd required). */
export interface DraftSkillsInput {
  title?: string | undefined;
  jobFamily?: string | undefined;
  jd: RoleJD;
}

/** The strict shape we accept from the model. Both arrays optional → an empty draft is still usable. */
const draftSchema = z
  .object({
    requiredSkills: z.array(z.string()).optional(),
    niceToHaveSkills: z.array(z.string()).optional(),
  })
  .strip();

const SYSTEM_PROMPT =
  'You are an ARTPARK technical recruiter. From the job description, extract the concrete SKILLS a ' +
  'candidate needs. Return ONLY a JSON object (no prose, no markdown fences): ' +
  '{ "requiredSkills": string[], "niceToHaveSkills": string[] }. ' +
  'requiredSkills = the must-have technical/domain skills implied by the responsibilities and ' +
  'requirements. niceToHaveSkills = bonus/adjacent skills. Use short canonical skill names (e.g. ' +
  '"Python", "ROS2", "PyTorch", "Financial modelling"), not sentences. 4-10 required, 0-6 nice-to-have. ' +
  'Do not invent skills unsupported by the text.';

// Env-tunable for a REASONING model. GLM 5.3 Flash spends output tokens "thinking" before it emits the
// skills JSON, so the original 400-token budget truncated it → silent fallback to no drafted skills.
// Generous, env-tunable room so it degrades ONLY on a genuine failure. `LLM_SKILLS_MAX_TOKENS` /
// `LLM_SKILLS_TIMEOUT_MS`.
const TIMEOUT_MS = Math.min(
  120_000,
  Math.max(3_000, Number(process.env['LLM_SKILLS_TIMEOUT_MS']) || 30_000),
);
const MAX_TOKENS = Math.min(
  16_000,
  Math.max(200, Number(process.env['LLM_SKILLS_MAX_TOKENS']) || 4_000),
);

/** Build the user prompt from the JD content the request carries. */
function buildPrompt(input: DraftSkillsInput): string {
  const { title, jobFamily, jd } = input;
  return [
    title ? `ROLE: ${title}` : '',
    jobFamily ? `JOB FAMILY: ${jobFamily}` : '',
    jd.summary ? `SUMMARY: ${jd.summary}` : '',
    jd.about ? `ABOUT: ${jd.about}` : '',
    jd.doing?.length ? `RESPONSIBILITIES:\n- ${jd.doing.join('\n- ')}` : '',
    jd.looking?.length ? `REQUIREMENTS:\n- ${jd.looking.join('\n- ')}` : '',
    jd.nice?.length ? `NICE TO HAVE:\n- ${jd.nice.join('\n- ')}` : '',
    '',
    'Draft the skills now.',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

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

/**
 * A deterministic keyword fallback — matches a curated skill vocabulary against the JD text. NOT a real
 * extractor; it just ensures the button returns a sensible starting point when the LLM is unavailable.
 * Requirements bullets contribute `required`; nice bullets contribute `niceToHave`.
 */
const SKILL_VOCAB = [
  'Python',
  'JavaScript',
  'TypeScript',
  'React',
  'Node.js',
  'Go',
  'Java',
  'C++',
  'Rust',
  'SQL',
  'ROS',
  'ROS2',
  'SLAM',
  'PyTorch',
  'TensorFlow',
  'Computer Vision',
  'Machine Learning',
  'Deep Learning',
  'NLP',
  'Docker',
  'Kubernetes',
  'AWS',
  'GCP',
  'Embedded Linux',
  'CUDA',
  'C',
  'Data Analysis',
  'Financial Modelling',
  'Excel',
  'Product Management',
  'UX Research',
  'Figma',
  'Program Management',
  'Stakeholder Management',
  'Fundraising',
  'Grant Writing',
];

function keywordExtract(input: DraftSkillsInput): DraftedSkills {
  const { jd } = input;
  const reqText = [input.title, jd.summary, jd.about, ...(jd.doing ?? []), ...(jd.looking ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const niceText = (jd.nice ?? []).join(' ').toLowerCase();

  const requiredSkills = SKILL_VOCAB.filter((s) => reqText.includes(s.toLowerCase()));
  const niceToHaveSkills = SKILL_VOCAB.filter(
    (s) => niceText.includes(s.toLowerCase()) && !requiredSkills.includes(s),
  );
  return { requiredSkills, niceToHaveSkills, source: 'fallback' };
}

// In-memory cache keyed by a stable hash of the JD payload.
const cache = new Map<string, DraftedSkills>();
function cacheKey(input: DraftSkillsInput): string {
  return JSON.stringify([input.title ?? '', input.jobFamily ?? '', input.jd]);
}

/**
 * Draft the role's skills from its JD. LLM first (when a key is wired), keyword fallback otherwise.
 * `client` injectable for tests. Never throws.
 */
export async function draftRoleSkills(
  input: DraftSkillsInput,
  client: LlmClient = llmClient,
): Promise<DraftedSkills> {
  const key = cacheKey(input);
  const cached = cache.get(key);
  if (cached) return cached;

  let result: DraftedSkills;
  if (client.enabled) {
    const llm = await client.complete({
      system: SYSTEM_PROMPT,
      user: buildPrompt(input),
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
    });
    if (llm.ok) {
      const raw = extractJson(llm.text);
      const parsed = raw === null ? null : draftSchema.safeParse(raw);
      if (parsed && parsed.success) {
        result = {
          requiredSkills: parsed.data.requiredSkills ?? [],
          niceToHaveSkills: parsed.data.niceToHaveSkills ?? [],
          source: 'llm',
        };
      } else {
        result = keywordExtract(input);
      }
    } else {
      result = keywordExtract(input);
    }
  } else {
    result = keywordExtract(input);
  }

  cache.set(key, result);
  return result;
}
