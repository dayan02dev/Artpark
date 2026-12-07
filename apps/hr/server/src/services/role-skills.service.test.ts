/**
 * Role-skills auto-draft tests (V3.1). The LLM parser is MOCKED (never the real provider). Covers the
 * happy LLM path, the keyword fallback (no key / LLM error / invalid JSON), and caching.
 */
import { describe, expect, it } from 'vitest';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { draftRoleSkills } from './role-skills.service.js';

function stub(reply: LlmResult, enabled = true): LlmClient {
  return { enabled, model: 'stub', complete: () => Promise.resolve(reply) };
}

const JD = {
  summary: 'Build the perception stack for autonomous robots.',
  doing: ['SLAM and sensor fusion', 'Deep learning models in PyTorch'],
  looking: ['Strong C++ and Python', 'ROS2 experience'],
  nice: ['CUDA'],
};

describe('draftRoleSkills', () => {
  it('source=llm with the model output on a clean JSON reply', async () => {
    const client = stub({
      ok: true,
      model: 'm',
      text: JSON.stringify({ requiredSkills: ['C++', 'SLAM'], niceToHaveSkills: ['CUDA'] }),
    });
    const res = await draftRoleSkills({ title: `Perception ${Math.random()}`, jd: JD }, client);
    expect(res.source).toBe('llm');
    expect(res.requiredSkills).toEqual(['C++', 'SLAM']);
    expect(res.niceToHaveSkills).toEqual(['CUDA']);
  });

  it('falls back to keyword extraction (source=fallback) when there is no key', async () => {
    const res = await draftRoleSkills(
      { title: `Perception ${Math.random()}`, jd: JD },
      stub({ ok: false, reason: 'no_key' }, false),
    );
    expect(res.source).toBe('fallback');
    // The keyword vocab matches the JD text (C++/Python/ROS2/SLAM/PyTorch/CUDA all appear).
    expect(res.requiredSkills).toEqual(expect.arrayContaining(['Python', 'SLAM']));
    expect(res.niceToHaveSkills).toEqual(expect.arrayContaining(['CUDA']));
  });

  it('falls back to keyword extraction when the LLM errors', async () => {
    const res = await draftRoleSkills(
      { title: `X ${Math.random()}`, jd: JD },
      stub({ ok: false, reason: 'timeout' }),
    );
    expect(res.source).toBe('fallback');
  });

  it('falls back when the LLM returns non-JSON', async () => {
    const res = await draftRoleSkills(
      { title: `Y ${Math.random()}`, jd: JD },
      stub({ ok: true, model: 'm', text: 'sorry, no can do' }),
    );
    expect(res.source).toBe('fallback');
  });

  it('caches per JD payload — the second call does not hit the client', async () => {
    let calls = 0;
    const client: LlmClient = {
      enabled: true,
      model: 'm',
      complete: () => {
        calls += 1;
        return Promise.resolve({
          ok: true as const,
          model: 'm',
          text: JSON.stringify({ requiredSkills: ['Go'], niceToHaveSkills: [] }),
        });
      },
    };
    const input = { title: `Cached ${Math.random()}`, jd: JD };
    await draftRoleSkills(input, client);
    await draftRoleSkills(input, client);
    expect(calls).toBe(1);
  });
});
