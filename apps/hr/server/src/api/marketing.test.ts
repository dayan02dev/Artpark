/**
 * Marketing API tests (contract 1.17.0) — GET /roles/:id/marketing, POST .../generate, PUT
 * .../:channel. Exercises the real middleware stack via supertest. Asserts: the read requires a LIVE
 * role (422 otherwise) and returns a post per channel, generate returns template copy when the LLM is
 * off (source 'template') carrying the public link, save upserts copy + posted (stamping who/when) and
 * audits, un-posting clears the marker, and RBAC (401/403).
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { MarketingCopy, MarketingPost, RoleMarketing } from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  seedUser,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';

const BASE = '/api/v1';
const HR = authHeader('hr', 'hr_1');

/** Seed an APPROVED role and publish it → returns a LIVE role id. */
async function seedLiveRole(app: Express): Promise<string> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({
      title: 'Perception Engineer',
      location: 'Bangalore',
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      jd: {
        summary: 'Build the perception stack for field robots.',
        doing: ['Ship SLAM'],
        looking: ['ROS2'],
      },
    });
  const id = body<{ id: string }>(create).id;
  // TIR workflow point 1: the HM/TIR publishes directly — submit takes the role straight to `live`.
  // (The HR publish below is now idempotent on an already-live role; kept so the helper also exercises
  // the HR publish path.)
  await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({ proposedBand: { min: 18, max: 30 } });
  await request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', HR)
    .send({ website: true });
  return id;
}

/**
 * Seed an APPROVED-but-not-published role → returns a NON-LIVE role id. Since the TIR now publishes
 * directly (point 1), submitting as the HM would go straight to `live`; to get a genuinely non-live
 * `approved` role we create a draft and set the status directly in the DB. The point of the test is
 * only that marketing reads reject a non-live role.
 */
async function seedApprovedRole(app: Express, db: TestContext['db']): Promise<string> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({
      title: 'Draft Role',
      location: 'Bangalore',
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      jd: { summary: 'x' },
    });
  const id = body<{ id: string }>(create).id;
  db.prepare(`UPDATE roles SET status = 'approved' WHERE id = ?`).run(id);
  return id; // status 'approved', NOT published → not 'live'
}

describe('marketing syndication (1.17.0)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, { id: 'hr_1', email: 'hr1@artpark.in', persona: 'hr' });
    ctx.db.prepare(`UPDATE users SET name = 'Sumangal Paul' WHERE id = 'hr_1'`).run();
  });
  afterEach(() => {
    ctx.db.close();
  });

  const getMarketing = (roleId: string) =>
    request(ctx.app).get(`${BASE}/roles/${roleId}/marketing`).set('Authorization', HR);
  const generate = (roleId: string, channel: string) =>
    request(ctx.app)
      .post(`${BASE}/roles/${roleId}/marketing/generate`)
      .set('Authorization', HR)
      .send({ channel });
  const save = (roleId: string, channel: string, payload: object) =>
    request(ctx.app)
      .put(`${BASE}/roles/${roleId}/marketing/${channel}`)
      .set('Authorization', HR)
      .send(payload);

  it('read returns a post per channel (empty) + the public link for a live role', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const res = await getMarketing(roleId);
    expect(res.status).toBe(200);
    const m = body<RoleMarketing>(res);
    expect(m.publicUrl).toBe(`/roles/${roleId}`);
    expect(m.posts.map((p) => p.channel)).toEqual(['linkedin', 'naukri', 'indeed']);
    expect(m.posts.every((p) => p.posted === false && p.copy === '')).toBe(true);
  });

  it('read on a NON-live (approved) role is 422 ROLE_NOT_LIVE', async () => {
    const roleId = await seedApprovedRole(ctx.app, ctx.db);
    const res = await getMarketing(roleId);
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('ROLE_NOT_LIVE');
  });

  it('generate returns template copy (LLM off in tests) with the public link', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const res = await generate(roleId, 'linkedin');
    expect(res.status).toBe(200);
    const copy = body<MarketingCopy>(res);
    expect(copy.channel).toBe('linkedin');
    expect(copy.source).toBe('template'); // no OPENROUTER key in tests
    expect(copy.copy).toContain('Perception Engineer');
    expect(copy.copy).toContain(`/roles/${roleId}`);
  });

  it('save upserts copy + posted (stamping who/when) and audits; un-posting clears the marker', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const posted = await save(roleId, 'naukri', { copy: 'Come build robots.', posted: true });
    expect(posted.status).toBe(200);
    const p = body<MarketingPost>(posted);
    expect(p.posted).toBe(true);
    expect(p.postedById).toBe('hr_1');
    expect(p.postedByName).toBe('Sumangal Paul');
    expect(p.postedAt).toBeTruthy();

    // It shows in the read.
    const m = body<RoleMarketing>(await getMarketing(roleId));
    expect(m.posts.find((x) => x.channel === 'naukri')!.posted).toBe(true);

    // Audit row written.
    const audit = ctx.db
      .prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'role.marketing_posted'`)
      .get() as { c: number };
    expect(audit.c).toBe(1);

    // Un-post keeps the copy, clears the marker.
    const unposted = body<MarketingPost>(
      await save(roleId, 'naukri', { copy: 'Come build robots.', posted: false }),
    );
    expect(unposted.posted).toBe(false);
    expect(unposted.postedById).toBeNull();
    expect(unposted.copy).toBe('Come build robots.');
  });

  it('RBAC: 401 without a token, 403 for a candidate', async () => {
    const roleId = await seedLiveRole(ctx.app);
    expect((await request(ctx.app).get(`${BASE}/roles/${roleId}/marketing`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/marketing`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
  });
});
