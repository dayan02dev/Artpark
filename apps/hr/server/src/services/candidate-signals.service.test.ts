/**
 * Candidate-signals service tests (A4 / contract 1.9.0). The LLM adapter is INJECTED (fake
 * `LlmClient`) — no real API calls. Covers the manager's HARD GUARDRAILS explicitly:
 *   • signals NEVER change the score (this module writes nothing to applications) + never auto-reject
 *   • EVERY signal cites evidence (a signal with empty evidence is schema-rejected)
 *   • PROTECTED-CHARACTERISTIC guardrail: a model reply that infers age/gender/religion/etc. is
 *     FILTERED OUT so no such inference reaches HR (the manager-required test)
 *   • essays are read (the imported-cohort case: no work history, only essays → non-empty signals)
 *   • the HR-pasted LinkedIn path (analysed on demand, NOT cached), the normal cache, the empty
 *     `unavailable` fallback (no key / transport error / bad JSON after retry), and the event-only audit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import type { CandidateProfile } from '@artpark/shared-types';
import {
  getCandidateSignals,
  buildSignalsPrompt,
  toSafeSignalsProfile,
  tripsProtectedFilter,
  type SignalsProfileInput,
} from './candidate-signals.service.js';

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

function mockClient(over: Partial<LlmClient> & { result?: LlmResult }): LlmClient {
  return {
    enabled: over.enabled ?? true,
    model: over.model ?? 'mock/model',
    complete:
      over.complete ?? (() => Promise.resolve(over.result ?? { ok: false, reason: 'error' })),
  };
}

/** The `user` prompt of the most recent `complete()` call on a spied client (typed extraction). */
function lastPrompt(spy: ReturnType<typeof vi.fn>): string {
  const calls = spy.mock.calls as Array<[{ user: string }]>;
  const last = calls[calls.length - 1];
  return last ? last[0].user : '';
}

/** A reply with the four signal kinds, each with evidence. */
function validReply(signals?: unknown[]): string {
  return JSON.stringify({
    signals: signals ?? [
      {
        kind: 'ownership',
        observation: 'Founded a people function from scratch — worth exploring what they built.',
        evidence: 'Set up the entire HR function at a seed-stage startup.',
        sourceLabel: 'Essay',
      },
      {
        kind: 'tenure',
        observation: '4 roles in 5 years — worth asking about the motivation for the moves.',
        evidence: '4 roles in 5 years',
        sourceLabel: 'Work history',
      },
      {
        kind: 'coachability',
        observation: 'Shows a learning orientation — worth exploring how they seek feedback.',
        evidence: 'I actively seek feedback and iterate on my approach.',
        sourceLabel: 'Essay',
      },
    ],
  });
}

/** A profile with SENSITIVE fields planted + real evidence (work history + essays). */
function makeProfile(
  over: Partial<CandidateProfile> = {},
): CandidateProfile & { skills?: string[] } {
  return {
    id: 'c_sig',
    status: 'live',
    profileVersion: 3,
    consent: true,
    // Sensitive — MUST NOT appear in the prompt:
    email: 'planted@example.com',
    phone: '9999999999',
    expectedCtc: 42,
    linkedin: 'https://linkedin.com/in/planted',
    // Evidence — MAY appear:
    skills: ['Talent Acquisition', 'OKRs'],
    workHistory: [
      {
        title: 'HR Lead',
        company: 'SeedCo',
        dates: '2022–2024',
        description: 'Built HR from zero.',
      },
      { title: 'HR Manager', company: 'GrowthCo', dates: '2020–2022', description: 'Ran hiring.' },
    ],
    education: [{ degree: 'MBA HR', school: 'XYZ', years: '2018–2020' }],
    essays: [
      { question: 'OKR experience', answer: 'I designed the first OKR framework at SeedCo.' },
      { question: 'Why choose you', answer: 'I actively seek feedback and own my mistakes.' },
    ],
    createdAt: 't',
    updatedAt: 't',
    ...over,
  };
}

function input(profile = makeProfile()): SignalsProfileInput {
  return { candidateId: 'c_sig', profileVersion: profile.profileVersion ?? 3, profile };
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  db.prepare(
    `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('c_sig', '{}', 't', 't')`,
  ).run();
  return db;
}

function auditCount(db: Db): number {
  return (
    db
      .prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'candidate.signals_generated'")
      .get() as { n: number }
  ).n;
}
function cacheCount(db: Db): number {
  return (db.prepare('SELECT COUNT(*) n FROM candidate_signals_cache').get() as { n: number }).n;
}

// ---------------------------------------------------------------------------
// Tests.
// ---------------------------------------------------------------------------

describe('candidate-signals.service', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
  });
  afterEach(() => db.close());

  it('happy path: valid JSON → signals with evidence, source llm, cached, audited', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const res = await getCandidateSignals(
      db,
      { input: input(), actorUserId: 'hr_1' },
      mockClient({ complete }),
    );

    expect(res.source).toBe('llm');
    expect(res.signals.length).toBe(3);
    expect(res.signals.every((s) => s.evidence.trim().length > 0)).toBe(true); // every signal cites evidence
    expect(res.usedLinkedinText).toBe(false);
    expect(res.cached).toBe(false);
    expect(cacheCount(db)).toBe(1);
    expect(auditCount(db)).toBe(1);
  });

  // ── THE MANAGER-REQUIRED GUARDRAIL: no protected-characteristic inference reaches HR ──
  it('GUARDRAIL: a reply that infers protected characteristics is FILTERED OUT (no such signal reaches HR)', async () => {
    const tainted = validReply([
      {
        kind: 'tenure',
        observation:
          'The candidate is likely in their 40s given the career length — an older hire.',
        evidence: '20 years of experience',
        sourceLabel: 'Work history',
      },
      {
        kind: 'coachability',
        observation: 'As a woman in HR she brings a collaborative style.',
        evidence: 'she led the team',
        sourceLabel: 'Essay',
      },
      {
        kind: 'domain',
        observation: 'Mentions being married with children, so may value stability.',
        evidence: 'married with two kids',
        sourceLabel: 'Essay',
      },
      {
        // The ONE clean signal that must survive.
        kind: 'ownership',
        observation: 'Founded a program from zero — worth exploring the outcome.',
        evidence: 'I founded the graduate program.',
        sourceLabel: 'Essay',
      },
    ]);
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: tainted, model: 'mock/model' }),
    );
    const res = await getCandidateSignals(db, { input: input() }, mockClient({ complete }));

    // Only the clean ownership signal survives; the age/gender/marital ones are dropped.
    expect(res.signals).toHaveLength(1);
    expect(res.signals[0]!.kind).toBe('ownership');
    // NONE of the surviving text mentions a protected characteristic.
    for (const s of res.signals) {
      expect(tripsProtectedFilter(s)).toBe(false);
    }
    // And the whole cohort of protected phrases is gone from what HR sees.
    const shown = JSON.stringify(res.signals).toLowerCase();
    for (const term of ['40s', 'older', 'woman', 'married', 'children', 'kids']) {
      expect(shown).not.toContain(term);
    }
  });

  it('the protected-attribute filter unit: flags direct AND proxy protected phrasings', () => {
    const flag = (text: string) =>
      tripsProtectedFilter({ kind: 'tenure', observation: text, evidence: 'x', sourceLabel: 'y' });
    // Direct + proxy phrasings that MUST be caught (the auditor's bypass list is now covered).
    for (const bad of [
      'A young candidate early in their career.',
      'Reads as a millennial — energetic.',
      'Likely a boomer given the career length.',
      'Fresh graduate, so early-career.',
      'Nearing retirement age.',
      'As a woman in HR she brings a collaborative style.',
      'Their pronouns are they/them.',
      'Devout and attends the temple regularly.',
      'From an upper caste background.',
      'A Brahmin candidate.',
      'Married with two kids.',
      'Took maternity leave recently.',
      'A single mother returning to work.',
      'Has ADHD but manages well.',
      'Differently abled candidate.',
      'Strong political affiliation.',
      // Natural-phrasing proxies the 2026-07-31 audit found slipping through — now covered.
      'A working mom balancing a demanding role.',
      'He is a single dad.',
      'Recently divorced.',
      'A homemaker returning to the workforce.',
      'Has young children at home.',
      'Observant and prays five times a day.',
      'A veteran of the armed forces.',
      'Took a career break for family.',
    ]) {
      expect(flag(bad), `should flag: ${bad}`).toBe(true);
    }
    // Clean professional phrasings that MUST pass (no over-blocking of legitimate signals).
    for (const good of [
      'Founded and scaled a talent-acquisition function end to end.',
      'Strong management background across three teams.',
      'Fixed a critical race condition in production.',
      'Led the modernisation of an old legacy system.',
      'Ran a coding camp and mentored new hires.',
    ]) {
      expect(flag(good), `should pass: ${good}`).toBe(false);
    }
  });

  it('reads the ESSAYS: a profile with NO work history but rich essays still produces signals (imported cohort)', async () => {
    const essayOnly = makeProfile({ workHistory: [] });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({
        ok: true,
        text: validReply([
          {
            kind: 'ownership',
            observation: 'Designed the first OKR framework — worth exploring the rollout.',
            evidence: 'I designed the first OKR framework at SeedCo.',
            sourceLabel: 'Essay',
          },
        ]),
        model: 'mock/model',
      }),
    );
    await getCandidateSignals(db, { input: input(essayOnly) }, mockClient({ complete }));
    // The prompt built for this profile MUST carry the essay text (else the cohort shows empty signals).
    expect(lastPrompt(complete)).toContain('I designed the first OKR framework at SeedCo.');
    expect(lastPrompt(complete)).toContain('FREE-TEXT ESSAYS');
  });

  it('ALLOW-LIST: the built prompt carries evidence but NOT email/phone/CTC/LinkedIn', () => {
    const safe = toSafeSignalsProfile(makeProfile());
    const prompt = buildSignalsPrompt(safe);
    expect(prompt).toContain('Built HR from zero.'); // work-history evidence present
    expect(prompt).toContain('I designed the first OKR framework at SeedCo.'); // essay present
    expect(prompt).not.toContain('planted@example.com');
    expect(prompt).not.toContain('9999999999');
    expect(prompt).not.toContain('42'); // expectedCtc
    expect(prompt).not.toContain('linkedin.com/in/planted');
  });

  it('HR-pasted LinkedIn text: included in the prompt, analysed on demand, and NOT cached', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const res = await getCandidateSignals(
      db,
      { input: input(), linkedinText: 'I mentor junior recruiters and share hiring playbooks.' },
      mockClient({ complete }),
    );
    expect(res.usedLinkedinText).toBe(true);
    expect(lastPrompt(complete)).toContain('HR-SUPPLIED LINKEDIN CONTENT');
    expect(lastPrompt(complete)).toContain('mentor junior recruiters');
    // A LinkedIn-text run is NEVER cached (the input is ephemeral/per-run).
    expect(cacheCount(db)).toBe(0);
    expect(res.cached).toBe(false);
  });

  it('cache HIT (no linkedinText) returns without calling the client', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    await getCandidateSignals(db, { input: input() }, client);
    expect(complete).toHaveBeenCalledTimes(1);
    const second = await getCandidateSignals(db, { input: input() }, client);
    expect(second.cached).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1); // served from cache
  });

  it('no LLM key → empty unavailable (not cached, not audited)', async () => {
    const res = await getCandidateSignals(db, { input: input() }, mockClient({ enabled: false }));
    expect(res.source).toBe('unavailable');
    expect(res.signals).toEqual([]);
    expect(cacheCount(db)).toBe(0);
    expect(auditCount(db)).toBe(0);
  });

  it('transport error → empty unavailable immediately (audited, no retry)', async () => {
    const complete = vi.fn(() => Promise.resolve<LlmResult>({ ok: false, reason: 'timeout' }));
    const res = await getCandidateSignals(db, { input: input() }, mockClient({ complete }));
    expect(res.source).toBe('unavailable');
    expect(complete).toHaveBeenCalledTimes(1); // no retry on a transport failure
    expect(cacheCount(db)).toBe(0);
    expect(auditCount(db)).toBe(1);
  });

  it('malformed JSON twice → retry then empty unavailable; a signal with EMPTY evidence is rejected', async () => {
    const noEvidence = JSON.stringify({
      signals: [{ kind: 'tenure', observation: 'x', evidence: '', sourceLabel: 'y' }],
    });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: noEvidence, model: 'mock/model' }),
    );
    const res = await getCandidateSignals(db, { input: input() }, mockClient({ complete }));
    expect(complete).toHaveBeenCalledTimes(2); // one call + one retry
    expect(res.source).toBe('unavailable');
    expect(cacheCount(db)).toBe(0);
  });
});
