/**
 * The AI résumé-contradiction flag. Injected fake LLM client — no real calls. Verifies: a real
 * contradiction becomes a CONTEXT flag citing the evidence; a "no contradiction" reply → null; the
 * fallback paths (no key / error / bad JSON) → null (never throws); and the protected-filter guardrail
 * drops a contradiction that mentions a protected characteristic.
 */
import { describe, it, expect } from 'vitest';
import type { CandidateProfile } from '@artpark/shared-types';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { resumeContradictionFlag } from './flags-ai.service.js';

function client(over: Partial<LlmClient> & { result?: LlmResult }): LlmClient {
  return {
    enabled: over.enabled ?? true,
    model: 'mock/model',
    complete:
      over.complete ?? (() => Promise.resolve(over.result ?? { ok: false, reason: 'error' })),
  };
}

function profile(): CandidateProfile & { skills?: string[] } {
  return {
    id: 'c1',
    status: 'live',
    consent: true,
    skills: ['HR', 'Payroll'],
    workHistory: [
      { title: 'HR Exec', company: 'X', dates: '2022 – 2023', description: 'ran payroll' },
    ],
    essays: [{ question: 'why', answer: 'I have 8 years of HR leadership experience.' }],
  };
}

const reply = (text: string): LlmResult => ({ ok: true, text, model: 'mock/model' });

describe('resumeContradictionFlag', () => {
  it('a real contradiction → a CONTEXT flag citing the evidence, phrased "worth exploring"', async () => {
    const c = client({
      result: reply(
        JSON.stringify({
          contradiction: 'claims 8 years of leadership but the dated roles sum to ~1 year',
          evidence: '2022 – 2023',
        }),
      ),
    });
    const flag = await resumeContradictionFlag({ profile: profile() }, c);
    expect(flag?.kind).toBe('resume_contradicts_claims');
    expect(flag?.tier).toBe('context');
    expect(flag?.detail.toLowerCase()).toContain('worth exploring');
    expect(flag?.evidence).toBe('2022 – 2023');
  });

  it('no contradiction (null) → no flag', async () => {
    const c = client({ result: reply(JSON.stringify({ contradiction: null, evidence: '' })) });
    expect(await resumeContradictionFlag({ profile: profile() }, c)).toBeNull();
  });

  it('fallback-safe: no key / client error / bad JSON → null, never throws', async () => {
    expect(
      await resumeContradictionFlag({ profile: profile() }, client({ enabled: false })),
    ).toBeNull();
    expect(
      await resumeContradictionFlag(
        { profile: profile() },
        client({ result: { ok: false, reason: 'timeout' } }),
      ),
    ).toBeNull();
    expect(
      await resumeContradictionFlag({ profile: profile() }, client({ result: reply('not json') })),
    ).toBeNull();
  });

  it('GUARDRAIL: a contradiction mentioning a protected characteristic is DROPPED', async () => {
    const c = client({
      result: reply(
        JSON.stringify({
          contradiction: 'claims 8 years but the candidate appears to be in their 50s', // age → must drop
          evidence: 'graduated 1995',
        }),
      ),
    });
    expect(await resumeContradictionFlag({ profile: profile() }, c)).toBeNull();
  });

  it('no work history AND no essays → null (nothing to contradict)', async () => {
    const empty = { id: 'c2', status: 'live', consent: true } as CandidateProfile & {
      skills?: string[];
    };
    const c = client({ result: reply(JSON.stringify({ contradiction: 'x', evidence: 'y' })) });
    expect(await resumeContradictionFlag({ profile: empty }, c)).toBeNull();
  });
});
