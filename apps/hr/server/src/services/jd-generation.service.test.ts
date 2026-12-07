import { describe, expect, it, beforeEach } from 'vitest';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { generateJd } from './jd-generation.service.js';

/** A client that returns a fixed reply. */
function stub(reply: LlmResult, enabled = true): LlmClient {
  return { enabled, model: 'stub', complete: () => Promise.resolve(reply) };
}

/** A client that returns queued replies in order (for the re-prompt path), tracking call count. */
function sequence(replies: LlmResult[]): LlmClient & { calls: number } {
  let i = 0;
  const client = {
    enabled: true,
    model: 'stub',
    calls: 0,
    complete: () => {
      client.calls += 1;
      const reply = replies[Math.min(i, replies.length - 1)];
      i += 1;
      return Promise.resolve(reply!);
    },
  };
  return client;
}

const VALID_JD = {
  title: 'Senior Robotics Engineer',
  summary: 'Lead the autonomy stack.',
  team: 'Advanced Robotics',
  location: 'Bangalore',
  workMode: 'hybrid',
  jobType: 'full_time',
  experience: '5_9',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  subFamily: 'Robotics Engineering',
  about: 'ARTPARK builds robots for the real world.',
  doing: ['Design autonomy', 'Ship to hardware', 'Run field trials', 'Mentor engineers'],
  looking: ['5+ years robotics', 'Strong C++/ROS2'],
  nice: ['Sensor fusion'],
  requiredSkills: ['C++', 'ROS2', 'SLAM'],
  niceToHaveSkills: ['Sensor Fusion'],
  suggestedSalaryBand: { min: 24, max: 38 },
};

function ok(json: unknown): LlmResult {
  return { ok: true, model: 'stub-model', text: JSON.stringify(json) };
}

// The service caches per lowercased prompt; vary the prompt per test to avoid cross-test cache hits.
let n = 0;
function freshPrompt(): string {
  n += 1;
  return `generate a robotics role number ${n} with enough length`;
}

describe('generateJd (FIN.3)', () => {
  beforeEach(() => {
    n += 100; // widen the gap so prompts never collide across runs
  });

  it('produces a complete JD from a valid model response (source llm)', async () => {
    const res = await generateJd({ prompt: freshPrompt() }, stub(ok(VALID_JD)));
    expect(res.source).toBe('llm');
    expect(res.title).toBe('Senior Robotics Engineer');
    expect(res.workMode).toBe('hybrid');
    expect(res.jobType).toBe('full_time');
    expect(res.experience).toBe('5_9');
    expect(res.jobFamily).toBe('Systems, Hardware & Advanced Engineering');
    expect(res.subFamily).toBe('Robotics Engineering');
    expect(res.jd.doing).toHaveLength(4);
    expect(res.requiredSkills).toEqual(['C++', 'ROS2', 'SLAM']);
    expect(res.model).toBe('stub-model');
    expect(res.taxonomyNote).toBeUndefined();
  });

  it('carries the salary band as a SUGGESTION (suggestedSalaryBand, not a salaryBand)', async () => {
    const res = await generateJd({ prompt: freshPrompt() }, stub(ok(VALID_JD)));
    expect(res.suggestedSalaryBand).toEqual({ min: 24, max: 38 });
    // there is no authoritative salaryBand field on a generated JD — finance owns that.
    expect((res as Record<string, unknown>)['salaryBand']).toBeUndefined();
  });

  it('coerces an invalid enum to undefined (leaves it for HR to pick), keeps valid ones', async () => {
    const res = await generateJd(
      { prompt: freshPrompt() },
      stub(ok({ ...VALID_JD, workMode: 'On-site', jobType: 'full_time' })), // "On-site" is a v8 label, not a code
    );
    expect(res.workMode).toBeUndefined(); // invalid code → dropped
    expect(res.jobType).toBe('full_time'); // valid code → kept
  });

  // ── taxonomy safety (the sharp requirement) ──
  it('re-prompts ONCE when the family/sub are invalid, and accepts a valid retry', async () => {
    const bad = { ...VALID_JD, jobFamily: 'Robots & Cool Stuff', subFamily: 'Making Robots' };
    const client = sequence([ok(bad), ok(VALID_JD)]);
    const res = await generateJd({ prompt: freshPrompt() }, client);
    expect(client.calls).toBe(2); // one retry
    expect(res.jobFamily).toBe('Systems, Hardware & Advanced Engineering');
    expect(res.subFamily).toBe('Robotics Engineering');
    expect(res.taxonomyNote).toBeUndefined(); // resolved on retry
  });

  it('leaves family/sub BLANK (never guesses) when BOTH attempts are invalid, with a note', async () => {
    const bad = { ...VALID_JD, jobFamily: 'Totally Fake Family', subFamily: 'Nope' };
    const client = sequence([ok(bad), ok(bad)]);
    const res = await generateJd({ prompt: freshPrompt() }, client);
    expect(client.calls).toBe(2);
    // family + sub are ABSENT — not a close-sounding guess.
    expect(res.jobFamily).toBeUndefined();
    expect(res.subFamily).toBeUndefined();
    expect(res.taxonomyNote).toBeTruthy();
    // every OTHER field the model produced is still usable.
    expect(res.title).toBe('Senior Robotics Engineer');
    expect(res.jd.doing).toBeTruthy();
  });

  it('drops a valid family but INVALID sub-family (keeps family, blanks sub) after re-prompt fails', async () => {
    const badSub = { ...VALID_JD, subFamily: 'Not A Real Sub' };
    const client = sequence([ok(badSub), ok(badSub)]);
    const res = await generateJd({ prompt: freshPrompt() }, client);
    // The family is valid; only the sub is invalid → keep family, drop sub, note it.
    expect(res.jobFamily).toBe('Systems, Hardware & Advanced Engineering');
    expect(res.subFamily).toBeUndefined();
    expect(res.taxonomyNote).toBeTruthy();
  });

  it('does NOT re-prompt when the taxonomy is already valid (single call)', async () => {
    const client = sequence([ok(VALID_JD)]);
    await generateJd({ prompt: freshPrompt() }, client);
    expect(client.calls).toBe(1);
  });

  // ── unavailable / fallback ──
  it('returns source unavailable (no_key) when the client is disabled', async () => {
    const res = await generateJd(
      { prompt: freshPrompt() },
      stub({ ok: false, reason: 'no_key' }, false),
    );
    expect(res.source).toBe('unavailable');
    expect(res.reason).toBe('no_key');
    expect(res.jd).toEqual({});
  });

  it('returns source unavailable (timeout) when the LLM times out', async () => {
    const res = await generateJd({ prompt: freshPrompt() }, stub({ ok: false, reason: 'timeout' }));
    expect(res.source).toBe('unavailable');
    expect(res.reason).toBe('timeout');
  });

  it('returns source unavailable (invalid_json) when the model output is not JSON', async () => {
    const res = await generateJd(
      { prompt: freshPrompt() },
      stub({ ok: true, model: 'm', text: 'sorry, here is prose' }),
    );
    expect(res.source).toBe('unavailable');
    expect(res.reason).toBe('invalid_json');
  });

  it('parses a fenced ```json block', async () => {
    const fenced: LlmResult = {
      ok: true,
      model: 'm',
      text: '```json\n' + JSON.stringify(VALID_JD) + '\n```',
    };
    const res = await generateJd({ prompt: freshPrompt() }, stub(fenced));
    expect(res.source).toBe('llm');
    expect(res.title).toBe('Senior Robotics Engineer');
  });

  it('caches per prompt (a repeat prompt does not call the model again)', async () => {
    const prompt = freshPrompt();
    const client = sequence([ok(VALID_JD)]);
    await generateJd({ prompt }, client);
    await generateJd({ prompt }, client);
    expect(client.calls).toBe(1); // second call served from cache
  });
});
