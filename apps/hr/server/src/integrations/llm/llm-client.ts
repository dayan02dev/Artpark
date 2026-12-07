/**
 * LLM client — the integration SEAM for the recruiter-narrative feature (WS2 step 6). Adapter-first:
 * callers depend on the `LlmClient` interface, not on OpenRouter. `OpenRouterClient` implements it
 * against OpenRouter's chat-completions API; `NullLlmClient` is used when no key is configured so the
 * narrative service can always fall back to the deterministic template without special-casing.
 *
 * HARD RULES this seam enforces:
 *   • the LLM output is DECORATIVE — it never feeds back into FIT scoring or ranking (the caller
 *     passes an already-computed prompt; nothing here touches a score);
 *   • a 3-second timeout caps every call (`AbortController`), so a slow provider degrades to fallback;
 *   • the API key is read from config, never logged, never returned to a client.
 */
import { config } from '../../config.js';
import { logError } from '../../logger.js';

/** The result of a completion. `ok:false` signals the caller to fall back to the template. */
export type LlmResult =
  { ok: true; text: string; model: string } | { ok: false; reason: 'no_key' | 'timeout' | 'error' };

export interface LlmClient {
  /** True when a real model is wired (a key is present). False → the caller uses the template. */
  readonly enabled: boolean;
  /** The configured model id (for labelling a generated narrative). */
  readonly model: string;
  /**
   * Complete a single system+user prompt into text. NEVER throws — a failure (missing key, timeout,
   * provider error) resolves to `{ ok: false, ... }` so the caller degrades gracefully. `timeoutMs`
   * overrides the default per-call abort deadline (the parse path uses a longer one than the narrative).
   */
  complete(input: {
    system: string;
    user: string;
    maxTokens?: number;
    timeoutMs?: number;
    /**
     * Sampling temperature. Defaults to `DEFAULT_TEMPERATURE` (0.4) for the creative narrative/parse
     * callers; the FIT AI-evidence scorer passes 0 for a deterministic, rubric-anchored score.
     */
    temperature?: number;
  }): Promise<LlmResult>;
}

/** The OpenRouter chat-completions endpoint (verified against openrouter.ai docs). */
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/**
 * Default per-call timeout. The recruiter NARRATIVE is a background nicety, so 3s keeps HR's modal
 * snappy (a slow provider silently degrades to the template). The résumé PARSE is a foreground, user-
 * waiting action with a spinner, and a multi-page resume legitimately takes longer than 3s to parse —
 * that caller passes a larger `timeoutMs` (see resume-parser). Callers may override per request.
 */
const DEFAULT_TIMEOUT_MS = 3000;
/**
 * Default sampling temperature. 0.4 keeps the creative narrative/parse callers unchanged (their prior
 * behaviour); a caller that needs a deterministic, reproducible output (the FIT AI-evidence scorer)
 * passes `temperature: 0`.
 */
const DEFAULT_TEMPERATURE = 0.4;

/** OpenRouter-backed client. Only constructed when a key is present (see `createLlmClient`). */
export class OpenRouterClient implements LlmClient {
  readonly enabled = true;
  readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async complete(input: {
    system: string;
    user: string;
    maxTokens?: number;
    timeoutMs?: number;
    temperature?: number;
  }): Promise<LlmResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          max_tokens: input.maxTokens ?? 200,
          temperature: input.temperature ?? DEFAULT_TEMPERATURE,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Do NOT log the response body — it can echo request content; log status only.
        logError('OpenRouter non-200', `status ${res.status}`);
        return { ok: false, reason: 'error' };
      }
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) return { ok: false, reason: 'error' };
      return { ok: true, text, model: this.model };
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      if (!aborted) logError('OpenRouter request failed', err);
      return { ok: false, reason: aborted ? 'timeout' : 'error' };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The no-op client used when no key is configured — `complete` always signals fallback. */
export class NullLlmClient implements LlmClient {
  readonly enabled = false;
  readonly model: string;
  constructor(model: string) {
    this.model = model;
  }
  complete(): Promise<LlmResult> {
    return Promise.resolve({ ok: false, reason: 'no_key' });
  }
}

/**
 * Build the process LLM client from config. A present `OPENROUTER_API_KEY` → `OpenRouterClient`;
 * otherwise `NullLlmClient` (the narrative service then always uses the deterministic template). The
 * key is read here and captured privately; it never leaves this module.
 */
export function createLlmClient(): LlmClient {
  const key = config.OPENROUTER_API_KEY;
  return key ? new OpenRouterClient(key, config.LLM_MODEL) : new NullLlmClient(config.LLM_MODEL);
}

/** The process-wide client (constructed once). Tests inject their own via the service parameter. */
export const llmClient: LlmClient = createLlmClient();
