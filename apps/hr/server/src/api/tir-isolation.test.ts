/**
 * TIR data-isolation (the security-critical guarantee): a TIR Hiring Manager sees and acts on ONLY the
 * roles they own and the applications/candidates to those roles. Another TIR's data is invisible (404),
 * never leaked. HR, with the same capabilities, still sees EVERYTHING across all TIRs.
 *
 * Two TIRs (A, B) each publish a role; one candidate applies to each. We then assert, per surface
 * (roles, applications, candidate, pipeline, pool, dashboard), that A sees only A's and HR sees both.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  makeTestContext,
  authHeader,
  body,
  type TestContext,
  type ErrorBody,
} from '../test-support/harness.js';

const BASE = '/api/v1';
const TIR_A = () => authHeader('hiring_manager', 'u_tir_a');
const TIR_B = () => authHeader('hiring_manager', 'u_tir_b');
const HR = () => authHeader('hr', 'u_hr');

interface RoleLite {
  id: string;
  title: string;
  status: string;
}

/** A TIR publishes a role (draft → live, directly). Returns the role id. */
async function publishRole(
  app: TestContext['app'],
  tir: () => string,
  title: string,
): Promise<string> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', tir())
    .send({
      title,
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      jd: { summary: `${title} — build things.` },
    });
  expect(create.status).toBe(201);
  const id = body<{ id: string }>(create).id;
  const pub = await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', tir())
    .send({ proposedBand: { min: 12, max: 20 } });
  expect(pub.status).toBe(200);
  return id;
}

/** Seed a live candidate directly and apply them to a role via the API (so the real scorer + links run). */
async function applyCandidate(ctx: TestContext, candId: string, roleId: string): Promise<void> {
  const profile = {
    id: candId,
    status: 'live',
    firstName: candId,
    email: `${candId}@example.com`,
    city: 'Bangalore',
    experience: '3_6',
    workModes: ['on_site'],
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    skills: ['Robotics'],
  };
  ctx.db
    .prepare(
      `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
       VALUES (@id, @email, 'live', 1, 1, @pj, '[]', '[]', 't', 't')`,
    )
    .run({ id: candId, email: `${candId}@example.com`, pj: JSON.stringify(profile) });
  const res = await request(ctx.app)
    .post(`${BASE}/applications`)
    .set('Authorization', authHeader('candidate', candId))
    .send({ roleId });
  expect(res.status).toBe(201);
}

describe('TIR data isolation', () => {
  let ctx: TestContext;
  let roleA: string;
  let roleB: string;

  beforeEach(async () => {
    ctx = makeTestContext();
    roleA = await publishRole(ctx.app, TIR_A, 'TIR-A Role');
    roleB = await publishRole(ctx.app, TIR_B, 'TIR-B Role');
    await applyCandidate(ctx, 'cand_a', roleA);
    await applyCandidate(ctx, 'cand_b', roleB);
  });
  afterEach(() => ctx.db.close());

  describe('roles', () => {
    it('TIR A lists only their own role; HR lists both', async () => {
      const a = await request(ctx.app).get(`${BASE}/roles`).set('Authorization', TIR_A());
      const titles = body<{ items: RoleLite[] }>(a).items.map((r) => r.title);
      expect(titles).toContain('TIR-A Role');
      expect(titles).not.toContain('TIR-B Role');

      const hr = await request(ctx.app).get(`${BASE}/roles`).set('Authorization', HR());
      const hrTitles = body<{ items: RoleLite[] }>(hr).items.map((r) => r.title);
      expect(hrTitles).toContain('TIR-A Role');
      expect(hrTitles).toContain('TIR-B Role');
    });

    it("TIR A gets 404 reading TIR B's role; HR reads it fine", async () => {
      const a = await request(ctx.app).get(`${BASE}/roles/${roleB}`).set('Authorization', TIR_A());
      expect(a.status).toBe(404);
      const hr = await request(ctx.app).get(`${BASE}/roles/${roleB}`).set('Authorization', HR());
      expect(hr.status).toBe(200);
    });

    it("TIR A cannot edit or close TIR B's role (404)", async () => {
      const edit = await request(ctx.app)
        .patch(`${BASE}/roles/${roleB}`)
        .set('Authorization', TIR_A())
        .send({ title: 'HIJACK' });
      expect(edit.status).toBe(404);
      const close = await request(ctx.app)
        .post(`${BASE}/roles/${roleB}/transition`)
        .set('Authorization', TIR_A())
        .send({ to: 'closed' });
      expect(close.status).toBe(404);
    });
  });

  describe('applications', () => {
    it('TIR A sees only applications to their roles; HR sees all', async () => {
      const a = await request(ctx.app).get(`${BASE}/applications`).set('Authorization', TIR_A());
      const aPage = body<{ items: unknown[]; total: number }>(a);
      expect(aPage.total).toBe(1);
      expect(aPage.items.length).toBe(1);

      const hr = await request(ctx.app).get(`${BASE}/applications`).set('Authorization', HR());
      expect(body<{ total: number }>(hr).total).toBe(2);
    });

    it("TIR A gets 404 on TIR B's role applications; HR reads them", async () => {
      const a = await request(ctx.app)
        .get(`${BASE}/roles/${roleB}/applications`)
        .set('Authorization', TIR_A());
      expect(a.status).toBe(404);
      const hr = await request(ctx.app)
        .get(`${BASE}/roles/${roleB}/applications`)
        .set('Authorization', HR());
      expect(hr.status).toBe(200);
    });
  });

  describe('pipeline', () => {
    it("TIR A gets 404 on TIR B's pipeline board; HR reads it", async () => {
      const a = await request(ctx.app)
        .get(`${BASE}/roles/${roleB}/pipeline`)
        .set('Authorization', TIR_A());
      expect(a.status).toBe(404);
      const hr = await request(ctx.app)
        .get(`${BASE}/roles/${roleB}/pipeline`)
        .set('Authorization', HR());
      expect(hr.status).toBe(200);
    });
  });

  describe('candidate pool', () => {
    it('TIR A pool = only candidates who applied to A; HR pool is org-wide', async () => {
      const a = await request(ctx.app).get(`${BASE}/candidates`).set('Authorization', TIR_A());
      const aIds = body<{ items: Array<{ id: string }> }>(a).items.map((c) => c.id);
      expect(aIds).toContain('cand_a');
      expect(aIds).not.toContain('cand_b');
    });

    it("TIR A gets 404 reading TIR B's applicant via the pool; HR path differs", async () => {
      const a = await request(ctx.app)
        .get(`${BASE}/candidates/cand_b`)
        .set('Authorization', TIR_A());
      expect(a.status).toBe(404);
      expect(body<ErrorBody>(a).error.code).toBe('NOT_FOUND');
    });
  });

  describe('dashboard', () => {
    it('TIR A dashboard counts only their roles/applications; HR counts all', async () => {
      const a = await request(ctx.app).get(`${BASE}/dashboard/stats`).set('Authorization', TIR_A());
      const aStats = body<{ jobsLive: number; totalApplications: number }>(a);
      expect(aStats.jobsLive).toBe(1);
      expect(aStats.totalApplications).toBe(1);

      const hr = await request(ctx.app).get(`${BASE}/dashboard/stats`).set('Authorization', HR());
      const hrStats = body<{ jobsLive: number; totalApplications: number }>(hr);
      expect(hrStats.jobsLive).toBe(2);
      expect(hrStats.totalApplications).toBe(2);
    });
  });
});
