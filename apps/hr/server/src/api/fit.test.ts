/**
 * FIT-match API tests (2.A.3) — GET /roles/matched (candidate) + GET /roles/:id/suggested-matches (HR).
 * Exercises the real middleware stack via supertest against an in-memory DB. Asserts FIT ordering,
 * the ≥70 suggested-matches gate, the not-applied + hide-from exclusions (invariant #6), RBAC, and the
 * 422 no-live-profile path.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type {
  MatchedRole,
  SuggestedMatch,
  CandidateProfile,
  CandidateNarrative,
  CandidateSignals,
} from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  seedUser,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';
const HR_ORG = 'ARTPARK @ IISc';

/** Create a live role via the HR API and return its id (draft → publish). */
async function seedLiveRole(
  app: Express,
  opts: {
    title?: string;
    jobFamily?: string;
    subFamily?: string;
    workMode?: string;
    experience?: string;
  } = {},
): Promise<string> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({
      title: opts.title ?? 'Robotics Engineer',
      location: 'Bangalore',
      workMode: opts.workMode ?? 'on_site',
      jobType: 'full_time',
      experience: opts.experience ?? '3_6',
      jobFamily: opts.jobFamily ?? 'Systems, Hardware & Advanced Engineering',
      subFamily: opts.subFamily ?? 'Robotics Engineering',
      jd: { summary: 'Build field robots.' },
    });
  expect(create.status).toBe(201);
  const id = body<{ id: string }>(create).id;
  // CS3: HM authors + submits → finance approves → HR publishes.
  await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({ proposedBand: { min: 18, max: 30 } });
  await request(app)
    .post(`${BASE}/roles/${id}/approval`)
    .set('Authorization', authHeader('finance', 'fin_1'))
    .send({ decision: 'approved' });
  const pub = await request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', authHeader('hr', 'hr_1'))
    .send({ website: true });
  expect(pub.status).toBe(200);
  return id;
}

/** Insert a LIVE candidate with a canonical profile. `overrides` tune the FIT-affecting fields. */
function seedLiveCandidate(db: Db, id: string, overrides: Partial<CandidateProfile> = {}): string {
  const now = '2026-01-01T00:00:00.000Z';
  const profile: CandidateProfile & { skills?: string[] } = {
    id,
    status: 'live',
    profileVersion: 1,
    consent: true,
    firstName: 'Test',
    lastName: id,
    email: `${id}@example.com`,
    city: 'Bangalore',
    notice: 'immediate',
    searchStatus: 'active',
    workModes: ['on_site', 'hybrid'],
    tracks: ['artpark'],
    experience: '4-6',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    expectedCtc: 20,
    cultureFit: 80,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  db.prepare(
    `INSERT INTO candidates
       (id, email, status, consent, search_status, profile_version,
        profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, @search_status, 1,
        @profile_json, @job_families_json, '[]', @now, @now)`,
  ).run({
    id,
    email: profile.email ?? `${id}@example.com`,
    search_status: profile.searchStatus ?? 'active',
    profile_json: JSON.stringify(profile),
    job_families_json: JSON.stringify(profile.jobFamilies ?? []),
    now,
  });
  return id;
}

/** The weak-profile overrides (no family/track/mode match, exploring) → a sub-70 score. */
const WEAK: Partial<CandidateProfile> = {
  jobFamilies: ['People, Finance & Innovation Enablement'],
  subFamilies: [],
  tracks: ['startup'],
  workModes: ['remote_india'],
  cultureFit: 10,
  expectedCtc: 90,
  searchStatus: 'exploring',
  city: 'Mumbai',
};

describe('GET /roles/matched (candidate FIT-sorted Browse)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns live roles scored for the caller, highest-FIT first, each with reasons', async () => {
    const strong = await seedLiveRole(ctx.app, { title: 'Robotics Engineer' });
    const weak = await seedLiveRole(ctx.app, {
      title: 'Finance Associate',
      jobFamily: 'People, Finance & Innovation Enablement',
      subFamily: 'Financial Accounting, Taxation, & Compliance',
      workMode: 'remote_india',
    });
    const candId = seedLiveCandidate(ctx.db, 'c_me'); // robotics-aligned

    const res = await request(ctx.app)
      .get(`${BASE}/roles/matched`)
      .set('Authorization', authHeader('candidate', candId));
    expect(res.status).toBe(200);
    const items = body<MatchedRole[]>(res);
    expect(items.length).toBe(2);
    // The robotics role scores higher → first.
    expect(items[0]!.id).toBe(strong);
    expect(items[1]!.id).toBe(weak);
    expect(items[0]!.fit.score).toBeGreaterThan(items[1]!.fit.score);
    // Each carries a full v3 breakdown (11 dims) + top reasons; salary band is NOT leaked (public view).
    expect(items[0]!.fit.breakdown.length).toBe(11);
    expect(items[0]!.fit.topReasons?.length).toBeGreaterThan(0);
    expect((items[0]! as unknown as { salaryBand?: unknown }).salaryBand).toBeUndefined();
  });

  it('422 when the caller has no live profile', async () => {
    await seedLiveRole(ctx.app);
    // A draft-only candidate.
    const now = '2026-01-01T00:00:00.000Z';
    ctx.db
      .prepare(
        `INSERT INTO candidates (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
         VALUES ('c_draft', 'd@example.com', 'draft', 1, '{"id":"c_draft","status":"draft"}', '[]', '[]', @now, @now)`,
      )
      .run({ now });
    const res = await request(ctx.app)
      .get(`${BASE}/roles/matched`)
      .set('Authorization', authHeader('candidate', 'c_draft'));
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('PROFILE_NOT_LIVE');
  });

  it('401 without a token, 403 for HR (candidate-only)', async () => {
    const noAuth = await request(ctx.app).get(`${BASE}/roles/matched`);
    expect(noAuth.status).toBe(401);
    const asHr = await request(ctx.app)
      .get(`${BASE}/roles/matched`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(asHr.status).toBe(403);
  });

  it('does not capture the literal `matched` segment as a roleId', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_seg');
    const res = await request(ctx.app)
      .get(`${BASE}/roles/matched`)
      .set('Authorization', authHeader('candidate', candId));
    // A 200 (matched-roles), not a 404/403 from the HR `/roles/:roleId` route.
    expect(res.status).toBe(200);
  });
});

describe('GET /roles/:id/suggested-matches (HR pool ≥70, not applied, hide-from)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    // The HR user needs an org row for the hide-from filter.
    seedUser(ctx.db, { id: 'hr_1', email: 'hr@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'hr_1'`).run(HR_ORG);
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('ranks non-applied pool candidates top-N by the v3 scorer, each with the full 11-dim breakdown', async () => {
    const roleId = await seedLiveRole(ctx.app);
    seedLiveCandidate(ctx.db, 'c_hi'); // strong
    seedLiveCandidate(ctx.db, 'c_hi2', { cultureFit: 100, expectedCtc: 18 }); // also strong
    seedLiveCandidate(ctx.db, 'c_low', WEAK); // weaker → ranks LAST, not excluded (top-N, no magic gate)

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/suggested-matches`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(200);
    const items = body<SuggestedMatch[]>(res);
    const ids = items.map((s) => s.candidate.id);
    expect(ids).toContain('c_hi');
    expect(ids).toContain('c_hi2');
    // Top-N surfacing (no ≥70 gate): with only 3 candidates all are within top-N, weakest ranked last.
    expect(ids).toContain('c_low');
    expect(ids[ids.length - 1]).toBe('c_low');

    for (const s of items) {
      // v3 breakdown = 11 dimensions (7 deterministic + 4 AI). No LLM key in tests → AI pending, so
      // these are PROVISIONAL (deterministic only) and NOT eligible for the Matched chip.
      expect(s.fit.breakdown.length).toBe(11);
      expect(s.scoringStatus).toBe('provisional');
      expect(s.fit.matched).toBe(false);
    }
    // Ranked highest-first.
    for (let i = 1; i < items.length; i++) {
      expect(items[i - 1]!.fit.score).toBeGreaterThanOrEqual(items[i]!.fit.score);
    }
  });

  it('excludes candidates who have already applied to the role', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const applied = seedLiveCandidate(ctx.db, 'c_applied');
    seedLiveCandidate(ctx.db, 'c_notapplied');
    // c_applied applies with their profile.
    const apply = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', applied))
      .send({ roleId });
    expect(apply.status).toBe(201);

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/suggested-matches`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    const ids = body<SuggestedMatch[]>(res).map((s) => s.candidate.id);
    expect(ids).not.toContain('c_applied'); // now in Applications, not "suggested"
    expect(ids).toContain('c_notapplied');
  });

  it('enforces hide-from: a candidate hidden from the HR org never appears (invariant #6)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    seedLiveCandidate(ctx.db, 'c_visible');
    const hidden = seedLiveCandidate(ctx.db, 'c_hidden');
    ctx.db
      .prepare(`INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES (?, ?)`)
      .run(hidden, HR_ORG);

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/suggested-matches`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    const ids = body<SuggestedMatch[]>(res).map((s) => s.candidate.id);
    expect(ids).toContain('c_visible');
    expect(ids).not.toContain('c_hidden');
  });

  it('404 for an unknown role; 403 for a candidate; 401 without a token', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const missing = await request(ctx.app)
      .get(`${BASE}/roles/r_nope/suggested-matches`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(missing.status).toBe(404);
    const asCand = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/suggested-matches`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const noAuth = await request(ctx.app).get(`${BASE}/roles/${roleId}/suggested-matches`);
    expect(noAuth.status).toBe(401);
  });

  // ANTI-RECURRENCE (the 2026-08-04 v1/v3 hybrid bug): suggested-matches and the applications list must
  // score with the SAME scorer, so they emit the IDENTICAL dimension set. If a future change points one
  // path at a different scorer (as the v1 re-export once did), the dimension sets diverge and this fails.
  it('produces the SAME dimension set as the applications path for the same candidate + role', async () => {
    const roleA = await seedLiveRole(ctx.app);
    const roleB = await seedLiveRole(ctx.app, { title: 'Perception Engineer 2' });
    const candId = seedLiveCandidate(ctx.db, 'c_same');

    // Applications path: the candidate applies to role A → read the stored breakdown's dimensions.
    const apply = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId: roleA });
    expect(apply.status).toBe(201);
    const appDims = body<{ fit: { breakdown: { dimension: string }[] } }>(apply)
      .fit.breakdown.map((d) => d.dimension)
      .sort();

    // Suggested-matches path: the same candidate (not applied to role B) → read the breakdown dimensions.
    const suggested = await request(ctx.app)
      .get(`${BASE}/roles/${roleB}/suggested-matches`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    const mine = body<SuggestedMatch[]>(suggested).find((s) => s.candidate.id === candId);
    expect(mine, 'the candidate should be suggested for role B').toBeDefined();
    const sugDims = mine!.fit.breakdown.map((d) => d.dimension).sort();

    expect(sugDims).toEqual(appDims); // identical 11-dim v3 set — same scorer, no drift.
  });
});

describe('POST /roles/:id/candidates/:candidateId/narrative (LLM narrative, HR)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, { id: 'hr_1', email: 'hr@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'hr_1'`).run(HR_ORG);
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns the deterministic template fallback when no LLM key is configured (tests have none)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const candId = seedLiveCandidate(ctx.db, 'c_nar'); // a live pool candidate (scorable)

    const res = await request(ctx.app)
      .post(`${BASE}/roles/${roleId}/candidates/${candId}/narrative`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(200);
    const out = body<CandidateNarrative>(res);
    // No key in the test env → the process client is the Null client → template fallback.
    expect(out.source).toBe('template');
    expect(out.narrative).toMatch(/\/100/);
    expect(out.cached).toBe(false);
  });

  it('404 for an unknown role or candidate', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const missingRole = await request(ctx.app)
      .post(`${BASE}/roles/r_nope/candidates/c_x/narrative`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(missingRole.status).toBe(404);
    const missingCand = await request(ctx.app)
      .post(`${BASE}/roles/${roleId}/candidates/c_nope/narrative`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(missingCand.status).toBe(404);
  });

  it('403 for a candidate, 401 without a token (HR-only, view_pool)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const candId = seedLiveCandidate(ctx.db, 'c_nar2');
    const asCand = await request(ctx.app)
      .post(`${BASE}/roles/${roleId}/candidates/${candId}/narrative`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const noAuth = await request(ctx.app).post(
      `${BASE}/roles/${roleId}/candidates/${candId}/narrative`,
    );
    expect(noAuth.status).toBe(401);
  });
});

describe('POST /candidates/:candidateId/signals (HR signals panel)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, { id: 'hr_1', email: 'hr@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'hr_1'`).run(HR_ORG);
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns an empty unavailable set when no LLM key is configured (tests have none) — never an error', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_sig');
    const res = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(200);
    const out = body<CandidateSignals>(res);
    expect(out.source).toBe('unavailable'); // no key → empty fallback, not a 500
    expect(out.signals).toEqual([]);
  });

  it('accepts an optional linkedinText body (still 200, unavailable without a key)', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_sig2');
    const res = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ linkedinText: 'I mentor junior recruiters.' });
    expect(res.status).toBe(200);
    expect(body<CandidateSignals>(res).usedLinkedinText).toBe(true);
  });

  it('400 on an oversized linkedinText or an unknown body key (zod strict)', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_sig3');
    const tooBig = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ linkedinText: 'x'.repeat(20001) });
    expect(tooBig.status).toBe(400);
    const badKey = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ nope: 'x' });
    expect(badKey.status).toBe(400);
  });

  it('404 for an unknown candidate', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/candidates/c_nope/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(404);
  });

  it('respects hide_from: a candidate hidden from the HR org → 404 (invariant #6, not readable by id)', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_hidden');
    // The candidate hid themselves from the HR reader's org.
    ctx.db
      .prepare(`INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES (?, ?)`)
      .run(candId, HR_ORG);
    const res = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(404); // hidden → indistinguishable from missing, like the pool
  });

  it('403 for a candidate, 401 without a token (HR-only, view_pool)', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_sig4');
    const asCand = await request(ctx.app)
      .post(`${BASE}/candidates/${candId}/signals`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const noAuth = await request(ctx.app).post(`${BASE}/candidates/${candId}/signals`);
    expect(noAuth.status).toBe(401);
  });
});

describe('GET /fit/config (read-only FIT config, HR)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns the frozen fit-v1 config: version, threshold 70, and all 9 dimensions summing to 100', async () => {
    const res = await request(ctx.app)
      .get(`${BASE}/fit/config`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(200);
    const config = body<{
      version: string;
      matchedThreshold: number;
      dimensions: { dimension: string; max: number; notes?: string }[];
    }>(res);
    expect(config.version).toBe('fit-v1');
    expect(config.matchedThreshold).toBe(70);
    expect(config.dimensions).toHaveLength(9);
    // The frozen weights total 100 points.
    expect(config.dimensions.reduce((s, d) => s + d.max, 0)).toBe(100);
    // No internal-only field leaks (statusNudge is stripped by toContractFitConfig).
    expect((config as Record<string, unknown>)['statusNudge']).toBeUndefined();
  });

  it('403 for a candidate, 401 without a token (HR-only, view_fit_config)', async () => {
    const asCand = await request(ctx.app)
      .get(`${BASE}/fit/config`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    expect((await request(ctx.app).get(`${BASE}/fit/config`)).status).toBe(401);
  });
});
