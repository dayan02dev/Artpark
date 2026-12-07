/**
 * FIT v3 AI-evidence service tests (task V3.3). The LLM adapter is INJECTED (fake `LlmClient`) — no
 * real API calls. Table-driven where the shapes repeat. Covers: the happy path (validated JSON with
 * quotes → real earned points + evidence, source 'llm', cached, audited), missing-evidence → retry →
 * provisional (retry asserted via call-count 2), retry-succeeds-on-2nd, points-over-max → REJECT →
 * provisional, {ok:false} client → provisional (no cache write), malformed JSON → provisional, the
 * REDACTION allow-list (planted name/email/phone/salary absent from the built prompt), cache behaviour
 * (llm caches; provisional does not; a cache hit skips the client), and the event-only audit payload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../../db/index.js';
import { runMigrations } from '../../db/migrate.js';
import type { LlmClient, LlmResult } from '../../integrations/llm/llm-client.js';
import {
  scoreAiEvidence,
  buildAiEvidencePrompt,
  toSafeAiEvidenceProfile,
  toSafeAiEvidenceRole,
  parseAndValidate,
  AI_EVIDENCE_CACHE_VERSION,
  type AiEvidenceProfile,
  type AiEvidenceRole,
} from './fit.ai-evidence.service.js';
import { upsertAiEvidence } from '../../repositories/ai-evidence.repo.js';

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

/** A fake LLM client whose `complete` behaviour the test controls. */
function mockClient(over: Partial<LlmClient> & { result?: LlmResult }): LlmClient {
  return {
    enabled: over.enabled ?? true,
    model: over.model ?? 'mock/model',
    complete:
      over.complete ?? (() => Promise.resolve(over.result ?? { ok: false, reason: 'error' })),
  };
}

/** A role with JD text + skills. */
function makeRole(): AiEvidenceRole {
  return {
    id: 'r_ai',
    title: 'Perception Engineer',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    subFamily: 'Robotics Engineering',
    workMode: 'on_site',
    experience: '3_6',
    requiredSkills: ['SLAM', 'C++', 'ROS2'],
    niceToHaveSkills: ['sensor fusion'],
    jd: {
      summary: 'Build the perception stack for field robots.',
      about: 'Own the SLAM and sensor-fusion pipeline for autonomous ground robots.',
      doing: ['Ship SLAM in the field', 'Own the perception pipeline'],
      looking: ['5+ years robotics', 'Strong C++'],
    },
  };
}

/**
 * A profile with SENSITIVE fields populated (so the redaction test has planted values) alongside the
 * real evidence fields (work history / skills / education / projects).
 */
function makeProfile(over: Partial<AiEvidenceProfile> = {}): AiEvidenceProfile {
  return {
    candidateId: 'c_ai',
    profileVersion: 4,
    // Sensitive — MUST NOT appear in the prompt:
    expectedCtc: 42,
    // Evidence — MAY appear:
    skills: ['SLAM', 'C++', 'ROS2'],
    workHistory: [
      {
        title: 'Robotics Engineer',
        company: 'FieldBots',
        dates: '2019 – Present',
        description: 'Shipped a SLAM pipeline deployed on 40 field robots.',
      },
    ],
    education: [{ degree: 'M.Tech Robotics', school: 'IISc', years: '2016 – 2018' }],
    projectLinks: ['https://github.com/x/slam-demo'],
    projectFiles: [
      {
        id: 'f1',
        filename: 'slam-writeup.pdf',
        contentType: 'application/pdf',
        size: 1000,
        url: '/files/f1',
      },
    ],
    ...over,
  };
}

/** A valid LLM JSON reply (quotes copied from the candidate evidence). Four AI dimensions. */
function validReply(
  points: { work?: number; project?: number; culture?: number; edu?: number } = {},
): string {
  return JSON.stringify({
    work_relevance: {
      points: points.work ?? 16,
      evidence: 'Shipped a SLAM pipeline deployed on 40 field robots.',
      reason: 'Directly relevant robotics work.',
    },
    project_impact: {
      points: points.project ?? 11,
      evidence: 'https://github.com/x/slam-demo',
      reason: 'A shipped, linked SLAM project.',
    },
    culture_environment: {
      points: points.culture ?? 6,
      evidence: 'Founded and led the robotics guild from scratch.',
      reason: 'Created and owned a new initiative.',
    },
    education_relevance: {
      points: points.edu ?? 5,
      evidence: 'M.Tech Robotics',
      reason: 'Directly relevant degree.',
    },
  });
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  // The FK-backed cache needs a real role + candidate row.
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
       created_at, updated_at)
     VALUES ('r_ai', 'Perception Engineer', 'on_site', 'full_time', '3_6',
       'Systems, Hardware & Advanced Engineering', 'live', 't', 't')`,
  ).run();
  db.prepare(
    `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('c_ai', '{}', 't', 't')`,
  ).run();
  return db;
}

function auditCount(db: Db): number {
  return (
    db
      .prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'fit.ai_evidence_scored'")
      .get() as { n: number }
  ).n;
}
function cacheCount(db: Db): number {
  return (db.prepare('SELECT COUNT(*) n FROM ai_evidence_cache').get() as { n: number }).n;
}

// ---------------------------------------------------------------------------
// Tests.
// ---------------------------------------------------------------------------

describe('fit.ai-evidence.service', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
  });
  afterEach(() => db.close());

  it('happy path: valid JSON with quotes → real earned points + evidence, source llm, cached, audited', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const client = mockClient({ complete });

    const res = await scoreAiEvidence(
      db,
      { profile: makeProfile(), role: makeRole(), actorUserId: 'hr_1' },
      client,
    );

    expect(res.source).toBe('llm');
    expect(res.model).toBe('mock/model');
    expect(complete).toHaveBeenCalledTimes(1);

    const work = res.dimensions.find((d) => d.dimension === 'work_relevance');
    const project = res.dimensions.find((d) => d.dimension === 'project_impact');
    const culture = res.dimensions.find((d) => d.dimension === 'culture_environment');
    const edu = res.dimensions.find((d) => d.dimension === 'education_relevance');
    expect(work).toMatchObject({ earned: 16, max: 18 });
    expect(project).toMatchObject({ earned: 11, max: 13 });
    expect(culture).toMatchObject({ earned: 6, max: 9 });
    expect(edu).toMatchObject({ earned: 5, max: 5 });
    expect(work?.evidence).toBe('Shipped a SLAM pipeline deployed on 40 field robots.');
    expect(culture?.evidence).toBe('Founded and led the robotics guild from scratch.');
    // AI layer earns only its own 45; total across the 4 never exceeds 45.
    const total = res.dimensions.reduce((s, d) => s + d.earned, 0);
    expect(total).toBeLessThanOrEqual(45);
    expect(res.dimensions).toHaveLength(4);

    expect(cacheCount(db)).toBe(1);
    expect(auditCount(db)).toBe(1);
  });

  it('a cache HIT returns without calling the client', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    const input = { profile: makeProfile(), role: makeRole(), actorUserId: 'hr_1' };

    await scoreAiEvidence(db, input, client);
    expect(complete).toHaveBeenCalledTimes(1);

    const second = await scoreAiEvidence(db, input, client);
    expect(second.source).toBe('llm');
    expect(second.cached).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1); // served from cache
    expect(second.dimensions.find((d) => d.dimension === 'work_relevance')?.earned).toBe(16);
  });

  it('the cache key is RUBRIC-VERSION aware: a score cached under an OLD rubric version is NOT served', () => {
    // The cache version is `${config}+${rubric}` (e.g. fit-v3+r3). Bumping the rubric must invalidate the
    // cache automatically — otherwise a rubric change silently serves stale evidence (the exact trap).
    expect(AI_EVIDENCE_CACHE_VERSION).toMatch(/^fit-v3\+r\d+$/);
    const OLD = 'fit-v3'; // a pre-rubric-version cache key (or an earlier rubric)
    expect(OLD).not.toBe(AI_EVIDENCE_CACHE_VERSION);

    // Plant a real cache row under the OLD version for this candidate/role/profile_version.
    const profile = makeProfile();
    upsertAiEvidence(
      db,
      {
        candidateId: profile.candidateId,
        roleId: 'r_ai',
        scoringVersion: OLD,
        profileVersion: profile.profileVersion,
      },
      {
        dimensions: [
          { dimension: 'work_relevance', earned: 18, max: 18, reason: 'stale', evidence: 'stale' },
        ],
        model: 'stale/model',
      },
    );

    // A read at the CURRENT rubric version must NOT find the old row (different scoring_version).
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    return scoreAiEvidence(db, { profile, role: makeRole() }, mockClient({ complete })).then(
      (res) => {
        expect(complete).toHaveBeenCalledTimes(1); // cache MISS → re-scored, not served from the stale row
        expect(res.cached).toBeFalsy();
        expect(res.model).toBe('mock/model'); // the fresh score, not 'stale/model'
      },
    );
  });

  it('missing evidence quote on one dim → retries ONCE → still bad → provisional (call-count 2)', async () => {
    const bad = JSON.stringify({
      work_relevance: { points: 16, evidence: '', reason: 'no quote' }, // empty evidence → invalid
      project_impact: { points: 11, evidence: 'https://github.com/x/slam-demo' },
      culture_environment: { points: 6, evidence: 'Founded the guild.' },
      education_relevance: { points: 5, evidence: 'M.Tech Robotics' },
    });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: bad, model: 'mock/model' }),
    );
    const client = mockClient({ complete });

    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(complete).toHaveBeenCalledTimes(2); // one call + one retry
    expect(res.source).toBe('provisional');
    expect(res.reason).toBe('schema_reject');
    expect(res.dimensions).toHaveLength(4); // provisional emits all four AI dims
    expect(res.dimensions.every((d) => d.earned === 0)).toBe(true);
    expect(res.dimensions.every((d) => d.evidence === '')).toBe(true);
    expect(cacheCount(db)).toBe(0); // provisional is NEVER cached
    expect(auditCount(db)).toBe(2); // both attempts audited
  });

  it('retry SUCCEEDS on the 2nd attempt → llm result', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, text: '{ not json', model: 'mock/model' })
      .mockResolvedValueOnce({ ok: true, text: validReply(), model: 'mock/model' });
    const client = mockClient({ complete });

    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(res.source).toBe('llm');
    expect(res.dimensions.find((d) => d.dimension === 'work_relevance')?.earned).toBe(16);
    expect(cacheCount(db)).toBe(1);
  });

  it('points over max → rejected → retried → provisional (safer than trusting a bad score)', async () => {
    // work_relevance max is 18; a 25 is a mis-behaving model → reject the whole response.
    const over = validReply({ work: 25 });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: over, model: 'mock/model' }),
    );
    const client = mockClient({ complete });

    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(complete).toHaveBeenCalledTimes(2); // rejected → retried
    expect(res.source).toBe('provisional');
    expect(res.reason).toBe('schema_reject');
    expect(cacheCount(db)).toBe(0);
  });

  it('{ok:false} client (no key / timeout) → provisional, no retry, no cache write', async () => {
    const complete = vi.fn(() => Promise.resolve<LlmResult>({ ok: false, reason: 'timeout' }));
    const client = mockClient({ complete });

    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(res.source).toBe('provisional');
    expect(res.reason).toBe('timeout');
    expect(complete).toHaveBeenCalledTimes(1); // transport failure is NOT retried
    expect(cacheCount(db)).toBe(0);
    expect(auditCount(db)).toBe(1); // the failed call is still audited
  });

  it('disabled client (no key) → provisional, client never called, not cached', async () => {
    const complete = vi.fn();
    const client = mockClient({ enabled: false, complete });
    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(res.source).toBe('provisional');
    expect(res.reason).toBe('no_key');
    expect(complete).not.toHaveBeenCalled();
    expect(cacheCount(db)).toBe(0);
    expect(auditCount(db)).toBe(0); // no call attempted → nothing to audit
  });

  it('malformed JSON → retry → provisional', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: 'sorry, here is prose not json', model: 'm' }),
    );
    const client = mockClient({ complete });
    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(res.source).toBe('provisional');
    expect(res.reason).toBe('schema_reject');
    expect(complete).toHaveBeenCalledTimes(2);
    expect(cacheCount(db)).toBe(0);
  });

  it('accepts JSON wrapped in a ```json markdown fence', async () => {
    const fenced = '```json\n' + validReply() + '\n```';
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: fenced, model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(res.source).toBe('llm');
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('clamps to zero and respects each dimension max on a low reply', async () => {
    const low = validReply({ work: 0, project: 0, edu: 0 });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: low, model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    const res = await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    expect(res.source).toBe('llm');
    for (const d of res.dimensions) {
      expect(d.earned).toBeGreaterThanOrEqual(0);
      expect(d.earned).toBeLessThanOrEqual(d.max);
    }
  });

  it('REDACTION: planted name/email/phone/salary are ABSENT from the built prompt', () => {
    const profile = makeProfile();
    // Plant sensitive values on the raw profile object (they live on CandidateProfile, not on our
    // Scorable subset, so we attach them dynamically to prove the ALLOW-LIST drops them).
    const raw = profile as AiEvidenceProfile & Record<string, unknown>;
    raw['firstName'] = 'Meera';
    raw['lastName'] = 'Iyer';
    raw['email'] = 'meera.secret@example.com';
    raw['phone'] = '+91-99999-00000';
    raw['currentCtc'] = 30;
    raw['hideFrom'] = ['SecretCorp'];

    const safe = toSafeAiEvidenceProfile(profile);
    const prompt = buildAiEvidencePrompt(toSafeAiEvidenceRole(makeRole()), safe);

    // Sensitive values are ABSENT.
    expect(prompt).not.toContain('Meera');
    expect(prompt).not.toContain('Iyer');
    expect(prompt).not.toContain('meera.secret@example.com');
    expect(prompt).not.toContain('+91-99999-00000');
    expect(prompt).not.toContain('42'); // expectedCtc
    expect(prompt).not.toContain('SecretCorp'); // hideFrom
    // The allow-list projection itself carries none of them.
    expect(safe).not.toHaveProperty('firstName');
    expect(safe).not.toHaveProperty('email');
    expect(safe).not.toHaveProperty('phone');
    expect(safe).not.toHaveProperty('expectedCtc');
    expect(safe).not.toHaveProperty('hideFrom');
    // But the real evidence IS present.
    expect(prompt).toContain('Shipped a SLAM pipeline deployed on 40 field robots.');
    expect(prompt).toContain('M.Tech Robotics');
    expect(prompt).toContain('https://github.com/x/slam-demo');
    expect(prompt).toContain('slam-writeup.pdf');
  });

  it('the audit payload is event-only — NO prompt or evidence text', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    await scoreAiEvidence(
      db,
      { profile: makeProfile(), role: makeRole(), actorUserId: 'hr_1' },
      client,
    );
    const row = db
      .prepare("SELECT payload_json FROM audit_log WHERE action='fit.ai_evidence_scored'")
      .get() as { payload_json: string };
    const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    expect(payload).toEqual({ roleId: 'r_ai', ok: true, source: 'llm', model: 'mock/model' });
    // No evidence text leaked into the audit row.
    expect(row.payload_json).not.toContain('SLAM');
    expect(row.payload_json).not.toContain('Robotics');
  });

  it('a system-driven call (no actorUserId) audits with a null persona', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );
    const client = mockClient({ complete });
    await scoreAiEvidence(db, { profile: makeProfile(), role: makeRole() }, client);
    const row = db
      .prepare("SELECT persona FROM audit_log WHERE action='fit.ai_evidence_scored'")
      .get() as { persona: string | null };
    expect(row.persona).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// parseAndValidate — lenient repair of the unescaped-nested-quote failure mode.
// ---------------------------------------------------------------------------

describe('parseAndValidate — lenient JSON repair', () => {
  /** A well-formed response with all four dimensions, `evidence` filled from the arg. */
  const shape = (ev: string): string =>
    `{
      "work_relevance":      { "points": 14, "evidence": ${ev}, "reason": "relevant HR work" },
      "project_impact":      { "points": 5,  "evidence": "built a PMS framework", "reason": "shipped" },
      "culture_environment": { "points": 3,  "evidence": "ran existing programs", "reason": "some ownership" },
      "education_relevance": { "points": 5,  "evidence": "MBA HR", "reason": "relevant degree" }
    }`;

  it('parses clean, well-formed JSON (no repair needed)', () => {
    const out = parseAndValidate(shape('"led hiring at ForEVo"'));
    expect(out).not.toBeNull();
    expect(out?.work_relevance.points).toBe(14);
  });

  it('REPAIRS an evidence string with UNESCAPED nested double-quotes (the real failure)', () => {
    // This is the exact breakage that stuck app_imp_ed705bf5: an inner quote left unescaped inside the
    // evidence value → JSON.parse throws. The repair should escape it and recover a valid object.
    const broken = shape(
      '"Q: OKRs experience A: "Yes — I built the first OKR framework" at SeedCo"',
    );
    // Sanity: the raw text is genuinely un-parseable as-is.
    expect(() => {
      JSON.parse(broken);
    }).toThrow();
    const out = parseAndValidate(broken);
    expect(out).not.toBeNull();
    expect(out?.work_relevance.points).toBe(14);
    expect(out?.work_relevance.evidence).toContain('OKR framework');
  });

  it('strips prose/markdown around the object before parsing', () => {
    const wrapped = '```json\n' + shape('"led hiring"') + '\n```';
    expect(parseAndValidate(wrapped)).not.toBeNull();
  });

  it('still REJECTS genuinely unrecoverable garbage (returns null → retry/fallback upstream)', () => {
    expect(parseAndValidate('not json at all, no braces')).toBeNull();
    expect(parseAndValidate('{ "work_relevance": ')).toBeNull(); // truncated, no closing brace
  });

  it('preserves already-escaped quotes and control escapes during repair', () => {
    const withEscapes = shape('"she said \\"we shipped it\\" and moved on"');
    const out = parseAndValidate(withEscapes);
    expect(out).not.toBeNull();
    expect(out?.work_relevance.evidence).toContain('we shipped it');
  });
});
