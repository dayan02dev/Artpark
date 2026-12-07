/**
 * Narrative service tests (WS2 step 6). The LLM adapter is MOCKED — no real API calls in the suite.
 * Covers: the LLM happy path (cached + audited), the fallback path (no key / error → template, not
 * cached), the cache-hit path, and the HARD RULE that the prompt excludes sensitive fields.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidateProfile, Role } from '@artpark/shared-types';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { getCandidateNarrative, buildPrompt, toSafeProfile } from './narratives.service.js';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { scoreCandidateV1 } from './fit/index.js';

/** A mock LLM client whose behaviour a test controls. */
function mockClient(over: Partial<LlmClient> & { result?: LlmResult }): LlmClient {
  return {
    enabled: over.enabled ?? true,
    model: over.model ?? 'mock/model',
    complete:
      over.complete ?? (() => Promise.resolve(over.result ?? { ok: false, reason: 'error' })),
  };
}

function seedRole(db: Db, id = 'r_n'): void {
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, sub_family, status,
       jd_json, salary_band_json, website, created_at, updated_at)
     VALUES (@id, 'Perception Engineer', 'on_site', 'full_time', '3_6',
       'Systems, Hardware & Advanced Engineering', 'Robotics Engineering', 'live',
       @jd, @band, 1, 't', 't')`,
  ).run({
    id,
    jd: JSON.stringify({ summary: 'Build the perception stack for field robots.' }),
    band: JSON.stringify({ min: 18, max: 30 }),
  });
}

/** A live candidate whose SENSITIVE fields (CTC, email, phone, hideFrom) are populated. */
function seedCandidate(db: Db, id = 'c_n'): void {
  const profile: CandidateProfile & { skills?: string[] } = {
    id,
    status: 'live',
    profileVersion: 3,
    consent: true,
    firstName: 'Meera',
    lastName: 'Iyer',
    email: 'meera.secret@example.com',
    phone: '+91-99999-00000',
    city: 'Bangalore',
    tagline: 'Perception researcher',
    notice: 'immediate',
    searchStatus: 'active',
    workModes: ['on_site'],
    tracks: ['artpark'],
    experience: '4-6',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    expectedCtc: 42,
    currentCtc: 30,
    hideFrom: ['SecretCorp'],
    looking: 'Field robotics with real deployment.',
    skills: ['SLAM', 'C++'],
  };
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, search_status, profile_version,
       profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 'active', 3, @profile, '[]', '[]', 't', 't')`,
  ).run({ id, email: profile.email, profile: JSON.stringify(profile) });
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

describe('narratives.service', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
    seedRole(db);
    seedCandidate(db);
  });
  afterEach(() => db.close());

  it('generates via the LLM, caches it, and audits the call', async () => {
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({
        ok: true,
        text: 'A strong perception fit.',
        model: 'mock/model',
      }),
    );
    const client = mockClient({ complete });

    const first = await getCandidateNarrative(db, 'hr_1', 'r_n', 'c_n', client);
    expect(first.source).toBe('llm');
    expect(first.narrative).toBe('A strong perception fit.');
    expect(first.cached).toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);

    // Audited (event only).
    const audit = db
      .prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'narrative.generated'")
      .get() as { n: number };
    expect(audit.n).toBe(1);

    // Second call is a CACHE HIT — the LLM is not called again.
    const second = await getCandidateNarrative(db, 'hr_1', 'r_n', 'c_n', client);
    expect(second.source).toBe('llm');
    expect(second.cached).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1); // still 1 — served from cache
  });

  it('falls back to the deterministic template when the LLM is disabled (no key)', async () => {
    const client = mockClient({ enabled: false });
    const res = await getCandidateNarrative(db, 'hr_1', 'r_n', 'c_n', client);
    expect(res.source).toBe('template');
    // The template mentions the real FIT score, not an LLM sentence.
    expect(res.narrative).toMatch(/\/100/);
    // A template fallback is NOT cached, so a later (recovered) call can still try the LLM.
    const cached = db.prepare('SELECT COUNT(*) n FROM narrative_cache').get() as { n: number };
    expect(cached.n).toBe(0);
  });

  it('falls back to the template when the LLM errors/times out (never an error to the caller)', async () => {
    const client = mockClient({ result: { ok: false, reason: 'timeout' } });
    const res = await getCandidateNarrative(db, 'hr_1', 'r_n', 'c_n', client);
    expect(res.source).toBe('template');
    // The call was still audited (ok:false), but nothing was cached.
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='narrative.generated'").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    expect((db.prepare('SELECT COUNT(*) n FROM narrative_cache').get() as { n: number }).n).toBe(0);
  });

  it('HARD RULE: the prompt excludes salary, email, phone, and hide-from data', async () => {
    let captured = '';
    const client = mockClient({
      complete: (input) => {
        captured = `${input.system}\n${input.user}`;
        return Promise.resolve<LlmResult>({ ok: true, text: 'ok', model: 'mock/model' });
      },
    });
    await getCandidateNarrative(db, 'hr_1', 'r_n', 'c_n', client);

    // The candidate's real sensitive values must NOT appear anywhere in the prompt. (CTC is checked
    // via its exact "42 LPA"/"30 LPA" phrasing so a coincidental score digit can't false-pass.)
    expect(captured).not.toContain('42 LPA'); // expectedCtc
    expect(captured).not.toContain('30 LPA'); // currentCtc
    expect(captured.toLowerCase()).not.toContain('expected 42');
    expect(captured).not.toContain('meera.secret@example.com');
    expect(captured).not.toContain('+91-99999-00000');
    expect(captured).not.toContain('SecretCorp'); // hideFrom
    // But the safe facts + the FIT breakdown DO appear.
    expect(captured).toContain('Perception Engineer');
    expect(captured).toContain('SLAM');
    expect(captured).toContain('Field robotics with real deployment.'); // `looking` is safe
  });

  it('toSafeProfile / buildPrompt never surface sensitive fields (unit)', () => {
    const role = {
      id: 'r_n',
      title: 'Perception Engineer',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      status: 'live',
      jd: { summary: 'Build the perception stack.' },
    } as Role;
    const profile = {
      id: 'c_n',
      status: 'live',
      tagline: 'Perception researcher',
      city: 'Bangalore',
      skills: ['SLAM'],
      expectedCtc: 42,
      currentCtc: 30,
      email: 'x@y.z',
      phone: '123',
      hideFrom: ['SecretCorp'],
    } as CandidateProfile & { skills: string[] };

    const safe = toSafeProfile(profile);
    // The safe projection is an allow-list — sensitive keys are simply absent.
    expect(safe).not.toHaveProperty('expectedCtc');
    expect(safe).not.toHaveProperty('currentCtc');
    expect(safe).not.toHaveProperty('email');
    expect(safe).not.toHaveProperty('phone');
    expect(safe).not.toHaveProperty('hideFrom');

    const fit = scoreCandidateV1(profile, {
      jobFamily: role.jobFamily,
      workMode: role.workMode,
      experience: role.experience,
      ...(role.subFamily ? { subFamily: role.subFamily } : {}),
    });
    const prompt = buildPrompt(role, safe, fit);
    expect(prompt).not.toContain('SecretCorp');
    expect(prompt).not.toContain('x@y.z');
  });
});
