/**
 * HR candidate-pool API tests (2.C.3) — GET /candidates (searchCandidatePool) + GET /candidates/:id
 * (getPoolCandidate). Exercises the real middleware stack via supertest against an in-memory DB.
 * Asserts: the live-only + hide-from filter (invariant #6) on BOTH paths, the free-text `q`
 * (name/tagline/skills) + jobFamily + searchStatus filters, pagination with an accurate `total`,
 * the redacted summary shape (no CTC leak), single-get 404 for hidden/unknown (never 403/leak),
 * and RBAC (candidate 403, no token 401).
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CandidateProfile, CandidateSummary } from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  seedUser,
  body,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';
const HR_ORG = 'ARTPARK @ IISc';

interface PoolPage {
  items: CandidateSummary[];
  total: number;
}

/** Seed a LIVE candidate row directly (the pool reads live candidates only). Overrides customise the
 *  canonical profile so filters can be exercised; job_families_json mirrors the profile's jobFamilies.
 *  `skills` is a contract-legal profile extra (not on `CandidateProfile`), so the override type widens. */
function seedLiveCandidate(
  db: Db,
  id: string,
  overrides: Partial<CandidateProfile & { skills: string[] }> = {},
): string {
  const now = '2026-01-01T00:00:00.000Z';
  const profile: CandidateProfile & { skills?: string[] } = {
    id,
    status: 'live',
    profileVersion: 1,
    consent: true,
    firstName: 'Test',
    lastName: id,
    email: `${id}@example.com`,
    tagline: 'Robotics engineer who ships hardware',
    city: 'Bangalore',
    notice: 'immediate',
    searchStatus: 'active',
    workModes: ['on_site', 'hybrid'],
    tracks: ['artpark'],
    experience: '4-6',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    skills: ['ROS2', 'C++', 'SLAM'],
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

/** Seed a DRAFT candidate (a mid-wizard or legacy name+email shell) — must NEVER appear in the pool. */
function seedDraftCandidate(db: Db, id: string): string {
  const now = '2026-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'draft', 1, @profile_json, '[]', '[]', @now, @now)`,
  ).run({
    id,
    email: `${id}@example.com`,
    profile_json: JSON.stringify({ id, status: 'draft', firstName: 'Draft', lastName: id }),
    now,
  });
  return id;
}

function ids(page: PoolPage): string[] {
  return page.items.map((c) => c.id);
}

describe('GET /candidates (searchCandidatePool, HR)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, { id: 'hr_1', email: 'hr@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'hr_1'`).run(HR_ORG);
  });
  afterEach(() => {
    ctx.db.close();
  });

  const asHr = (path: string) =>
    request(ctx.app).get(`${BASE}${path}`).set('Authorization', authHeader('hr', 'hr_1'));

  it('lists all LIVE, non-hidden candidates (drafts excluded) with a redacted summary + total', async () => {
    seedLiveCandidate(ctx.db, 'c_a');
    seedLiveCandidate(ctx.db, 'c_b');
    seedDraftCandidate(ctx.db, 'c_draft');

    const res = await asHr('/candidates');
    expect(res.status).toBe(200);
    const page = body<PoolPage>(res);
    expect(page.total).toBe(2);
    expect(ids(page).sort()).toEqual(['c_a', 'c_b']);
    // Redacted summary: name/tagline/skills present, CTC never leaked to the pool card.
    const card = page.items[0]!;
    expect(card.name).toBeTruthy();
    expect((card as Record<string, unknown>)['expectedCtc']).toBeUndefined();
    expect((card as Record<string, unknown>)['currentCtc']).toBeUndefined();
  });

  it('enforces hide-from: a candidate hidden from the HR org never appears (invariant #6)', async () => {
    seedLiveCandidate(ctx.db, 'c_visible');
    const hidden = seedLiveCandidate(ctx.db, 'c_hidden');
    ctx.db
      .prepare(`INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES (?, ?)`)
      .run(hidden, HR_ORG);

    const page = body<PoolPage>(await asHr('/candidates'));
    expect(page.total).toBe(1);
    expect(ids(page)).toEqual(['c_visible']);
  });

  it('free-text q matches name, tagline, and skills (case-insensitive)', async () => {
    seedLiveCandidate(ctx.db, 'c_ros', {
      firstName: 'Priya',
      lastName: 'Sharma',
      skills: ['ROS2', 'C++'],
    });
    seedLiveCandidate(ctx.db, 'c_ml', {
      firstName: 'Arjun',
      lastName: 'Iyer',
      tagline: 'Computer vision researcher',
      skills: ['PyTorch', 'Vision'],
    });

    // by name
    expect(ids(body<PoolPage>(await asHr('/candidates?q=priya')))).toEqual(['c_ros']);
    // by skill (case-insensitive)
    expect(ids(body<PoolPage>(await asHr('/candidates?q=pytorch')))).toEqual(['c_ml']);
    // by tagline
    expect(ids(body<PoolPage>(await asHr('/candidates?q=vision')))).toEqual(['c_ml']);
    // no match → empty, total 0
    const none = body<PoolPage>(await asHr('/candidates?q=zzz_nothing'));
    expect(none.total).toBe(0);
    expect(none.items).toEqual([]);
  });

  it('filters by jobFamily (via the denormalized families array)', async () => {
    seedLiveCandidate(ctx.db, 'c_hw'); // Systems, Hardware & Advanced Engineering
    seedLiveCandidate(ctx.db, 'c_design', {
      jobFamilies: ['Design, Human Factors & User Experience'],
      subFamilies: [],
    });

    const page = body<PoolPage>(
      await asHr(
        `/candidates?jobFamily=${encodeURIComponent('Design, Human Factors & User Experience')}`,
      ),
    );
    expect(ids(page)).toEqual(['c_design']);
  });

  it('filters by searchStatus', async () => {
    seedLiveCandidate(ctx.db, 'c_active', { searchStatus: 'active' });
    seedLiveCandidate(ctx.db, 'c_expl', { searchStatus: 'exploring' });

    const page = body<PoolPage>(await asHr('/candidates?searchStatus=exploring'));
    expect(ids(page)).toEqual(['c_expl']);
  });

  it('paginates with an accurate total for the filtered set', async () => {
    for (const n of ['1', '2', '3', '4', '5']) seedLiveCandidate(ctx.db, `c_${n}`);
    const firstPage = body<PoolPage>(await asHr('/candidates?limit=2&offset=0'));
    expect(firstPage.total).toBe(5);
    expect(firstPage.items.length).toBe(2);
    expect(ids(firstPage)).toEqual(['c_1', 'c_2']); // repo orders by id

    const thirdPage = body<PoolPage>(await asHr('/candidates?limit=2&offset=4'));
    expect(thirdPage.total).toBe(5);
    expect(ids(thirdPage)).toEqual(['c_5']);
  });

  it('rejects a garbage jobFamily with 400 (validated against the taxonomy)', async () => {
    const res = await asHr('/candidates?jobFamily=NotAFamily');
    expect(res.status).toBe(400);
  });

  it('RBAC: 401 without a token, 403 for a candidate (view_pool is HR-only)', async () => {
    expect((await request(ctx.app).get(`${BASE}/candidates`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/candidates`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
  });
});

describe('GET /candidates/:id (getPoolCandidate, HR)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, { id: 'hr_1', email: 'hr@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'hr_1'`).run(HR_ORG);
  });
  afterEach(() => {
    ctx.db.close();
  });

  const getCandidate = (id: string) =>
    request(ctx.app).get(`${BASE}/candidates/${id}`).set('Authorization', authHeader('hr', 'hr_1'));

  it('returns the redacted summary of a live pool candidate', async () => {
    seedLiveCandidate(ctx.db, 'c_one');
    const res = await getCandidate('c_one');
    expect(res.status).toBe(200);
    const card = body<CandidateSummary>(res);
    expect(card.id).toBe('c_one');
    expect(card.status).toBe('live');
    expect((card as Record<string, unknown>)['expectedCtc']).toBeUndefined();
  });

  it('404 for a candidate hidden from the HR org (never confirms existence, not 403)', async () => {
    const hidden = seedLiveCandidate(ctx.db, 'c_hidden');
    ctx.db
      .prepare(`INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES (?, ?)`)
      .run(hidden, HR_ORG);
    const res = await getCandidate('c_hidden');
    expect(res.status).toBe(404);
  });

  it('404 for an unknown id and for a draft-only candidate (not poolable)', async () => {
    seedDraftCandidate(ctx.db, 'c_draft');
    expect((await getCandidate('c_nope')).status).toBe(404);
    expect((await getCandidate('c_draft')).status).toBe(404);
  });

  it('RBAC: 401 without a token, 403 for a candidate (view_pool is HR-only)', async () => {
    seedLiveCandidate(ctx.db, 'c_one');
    expect((await request(ctx.app).get(`${BASE}/candidates/c_one`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/candidates/c_one`)
      .set('Authorization', authHeader('candidate', 'c_other'));
    expect(asCand.status).toBe(403);
  });

  it('does not capture the literal `me` segment (self-profile route still wins)', async () => {
    // `/candidates/me` is registered before `/candidates/:id`; a candidate hitting it reads their own
    // profile, never falling through to the HR pool get. (HR has no `me` profile → 404 from that route.)
    const res = await request(ctx.app)
      .get(`${BASE}/candidates/me`)
      .set('Authorization', authHeader('candidate', 'c_self'));
    // No such profile row → 404 from getMyProfile, NOT a 403 from view_pool (proves `me` matched first).
    expect(res.status).toBe(404);
  });
});
