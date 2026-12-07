/**
 * Dashboard + funnel API tests (3.A.2) — GET /dashboard/stats + GET /dashboard/funnel. Exercises the
 * real middleware stack via supertest. The stats counts come from live roles + applications; the
 * funnel + median TTH are derived from audit_log, so those tests seed audit rows with controlled
 * timestamps directly. Asserts the tile counts, the funnel reach-counts per stage, the median TTH
 * computation (null before any hire), and RBAC.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type {
  Application,
  CandidateProfile,
  DashboardStats,
  FunnelAnalytics,
} from '@artpark/shared-types';
import { makeTestContext, authHeader, body, type TestContext } from '../test-support/harness.js';
import { setScoringModeForTests } from '../services/applications.service.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';
const HR = authHeader('hr', 'hr_1');
const HM = authHeader('hiring_manager', 'hm_1');

// Pin v1 mode: the matched-count tile asserts a "strong FIT → matched ≥ threshold" apply, but the active
// v3 default scores the HTTP apply provisional/deterministic-only (≤55, never matched) and finalizes the
// AI layer asynchronously — which this supertest flow can't await. v1 gives a synchronous complete score.
beforeEach(() => setScoringModeForTests('v1'));
afterEach(() => setScoringModeForTests(null));

async function seedLiveRole(app: Express, title = 'Robotics Engineer'): Promise<string> {
  // CS3: HM authors + submits → finance approves → HR publishes.
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', HM)
    .send({
      title,
      location: 'Bangalore',
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      jd: { summary: 'Build field robots.' },
    });
  const id = body<{ id: string }>(create).id;
  await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', HM)
    .send({ proposedBand: { min: 18, max: 30 } });
  await request(app)
    .post(`${BASE}/roles/${id}/approval`)
    .set('Authorization', authHeader('finance', 'fin_1'))
    .send({ decision: 'approved' });
  await request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', HR)
    .send({ website: true });
  return id;
}

function seedLiveCandidate(db: Db, id: string, overrides: Partial<CandidateProfile> = {}): string {
  const now = '2026-01-01T00:00:00.000Z';
  const profile: CandidateProfile = {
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
    `INSERT INTO candidates (id, email, status, consent, search_status, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 'active', 1, @pj, @jf, '[]', @now, @now)`,
  ).run({ id, email: `${id}@example.com`, pj: JSON.stringify(profile), jf: '[]', now });
  return id;
}

async function apply(app: Express, roleId: string, candId: string): Promise<string> {
  const res = await request(app)
    .post(`${BASE}/applications`)
    .set('Authorization', authHeader('candidate', candId))
    .send({ roleId });
  return body<Application>(res).id;
}

/** Insert an audit row with an explicit timestamp (funnel/TTH derivation reads created_at). */
function seedAudit(
  db: Db,
  action: string,
  entityId: string,
  createdAt: string,
  payload?: Record<string, unknown>,
): void {
  db.prepare(
    `INSERT INTO audit_log (id, actor_id, persona, action, entity_type, entity_id, payload_json, created_at)
     VALUES (@id, 'hr_1', 'hr', @action, 'application', @entityId, @payload, @createdAt)`,
  ).run({
    id: `audit_${action}_${entityId}_${createdAt}`,
    action,
    entityId,
    payload: payload ? JSON.stringify(payload) : null,
    createdAt,
  });
}

describe('GET /dashboard/stats', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns real live-job + application + matched counts (no MSW mock)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_s1')); // strong FIT → matched ≥70
    await apply(
      ctx.app,
      roleId,
      seedLiveCandidate(ctx.db, 'c_s2', {
        jobFamilies: ['People, Finance & Innovation Enablement'],
        subFamilies: [],
        tracks: ['startup'],
        workModes: ['remote_india'],
        city: 'Mumbai',
        cultureFit: 10,
        expectedCtc: 90,
        searchStatus: 'exploring',
      }),
    ); // weak FIT → not matched

    const res = await request(ctx.app).get(`${BASE}/dashboard/stats`).set('Authorization', HR);
    expect(res.status).toBe(200);
    const stats = body<DashboardStats>(res);
    expect(stats.jobsLive).toBe(1);
    expect(stats.totalApplications).toBe(2);
    expect(stats.matchedApplications).toBe(1); // only the strong one is ≥70
    // No hire audit yet → median TTH is null.
    expect(stats.medianTimeToHireDays).toBeNull();
  });

  it('computes the median time-to-hire from create→hired audit rows', async () => {
    // Two "hired" applications: 10-day and 20-day cycles → median 15.
    seedAudit(ctx.db, 'application.created', 'app_h1', '2026-06-01T00:00:00.000Z');
    seedAudit(ctx.db, 'application.stage_moved', 'app_h1', '2026-06-11T00:00:00.000Z', {
      to: 'hired',
    });
    seedAudit(ctx.db, 'application.created', 'app_h2', '2026-06-01T00:00:00.000Z');
    seedAudit(ctx.db, 'application.stage_moved', 'app_h2', '2026-06-21T00:00:00.000Z', {
      to: 'hired',
    });

    const res = await request(ctx.app).get(`${BASE}/dashboard/stats`).set('Authorization', HR);
    expect(body<DashboardStats>(res).medianTimeToHireDays).toBe(15);
  });

  it('RBAC: 401 without a token, 403 for a candidate', async () => {
    expect((await request(ctx.app).get(`${BASE}/dashboard/stats`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/dashboard/stats`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
  });
});

describe('GET /dashboard/funnel', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('derives per-stage reach-counts from audit_log', async () => {
    // 3 created; 2 reached shortlisted; 1 reached hired; 1 rejected. Within the window (recent).
    const recent = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    seedAudit(ctx.db, 'application.created', 'a1', recent);
    seedAudit(ctx.db, 'application.created', 'a2', recent);
    seedAudit(ctx.db, 'application.created', 'a3', recent);
    seedAudit(ctx.db, 'application.shortlisted', 'a1', recent);
    seedAudit(ctx.db, 'application.shortlisted', 'a2', recent);
    seedAudit(ctx.db, 'application.stage_moved', 'a1', recent, { to: 'hired' });
    seedAudit(ctx.db, 'application.rejected', 'a3', recent);

    const res = await request(ctx.app).get(`${BASE}/dashboard/funnel`).set('Authorization', HR);
    expect(res.status).toBe(200);
    const funnel = body<FunnelAnalytics>(res);
    expect(funnel.windowDays).toBe(90);
    expect(funnel.totalApplications).toBe(3);
    const reach = (stage: string) => funnel.stages.find((s) => s.stage === stage)!.reached;
    expect(reach('applied')).toBe(3);
    expect(reach('shortlisted')).toBe(2);
    expect(reach('hired')).toBe(1);
    expect(reach('rejected')).toBe(1);
  });

  it('excludes events older than the window', async () => {
    const old = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString();
    seedAudit(ctx.db, 'application.created', 'old1', old);
    const res = await request(ctx.app)
      .get(`${BASE}/dashboard/funnel?windowDays=90`)
      .set('Authorization', HR);
    expect(body<FunnelAnalytics>(res).totalApplications).toBe(0);
  });

  it('RBAC: 401 without a token, 403 for a candidate', async () => {
    expect((await request(ctx.app).get(`${BASE}/dashboard/funnel`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/dashboard/funnel`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
  });
});
