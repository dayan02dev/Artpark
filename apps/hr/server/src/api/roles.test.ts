/**
 * Roles API tests (task 1.A.2). Exercises the real middleware stack via supertest against an
 * in-memory DB: HR CRUD + lifecycle + publish, the public reads, and the RBAC/validation/lifecycle
 * failure paths. Invariants asserted here: #7 (every state change writes an audit row), #8 (RBAC
 * enforced server-side; public reads are unauthenticated; comp never leaks to the public shape),
 * #10 (zod-validated input). The candidate + HR personas lack create_role (authoring is the hiring manager's) → 403.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { Role, PublicRole, PublishResult } from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';

const HM = () => authHeader('hiring_manager', 'hm_1');
const HR = () => authHeader('hr', 'hr_1');
const CANDIDATE = () => authHeader('candidate', 'cand_1');

/** A valid RoleCreate body (family/sub pair belongs to the WTW taxonomy). */
function draftBody(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Robotics Engineer',
    team: 'Advanced Robotics',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    subFamily: 'Robotics Engineering',
    jd: { summary: 'Build field robots.', doing: ['Design', 'Test'] },
    salaryBand: { min: 18, max: 30, label: 'INR 18–30 LPA' },
    ...overrides,
  };
}

/** Create a draft via the API and return its id. CS3: the hiring manager authors. */
async function createDraft(app: Express, overrides: Record<string, unknown> = {}): Promise<string> {
  const res = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', HM())
    .send(draftBody(overrides));
  expect(res.status).toBe(201);
  return body<Role>(res).id;
}

/** The hiring manager submits a role to finance with a proposed band. */
async function submit(
  app: Express,
  id: string,
  proposedBand = { min: 18, max: 30 },
  notes?: string,
) {
  return request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', HM())
    .send({ proposedBand, ...(notes !== undefined ? { notes } : {}) });
}

/** Take a draft to `approved` (ready) — 1.18.0: the HM submit lands it approved directly, no approver. */
async function submitAndApprove(app: Express, id: string): Promise<void> {
  const s = await submit(app, id);
  expect(s.status).toBe(200);
}

/**
 * Publish a role → live. A role must be `approved` first, which the HM submit now produces directly,
 * so this drives submit → publish. Downstream "publish → live" tests use this transparently.
 */
async function publish(app: Express, id: string) {
  await submitAndApprove(app, id);
  return request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', HR())
    .send({ website: true });
}

/** Publish a raw DRAFT WITHOUT submitting (to assert the gate rejects a not-yet-approved role). */
async function publishRaw(app: Express, id: string) {
  return request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', HR())
    .send({ website: true });
}

function auditActions(db: Db): string[] {
  return (
    db.prepare('SELECT action FROM audit_log ORDER BY created_at, id').all() as { action: string }[]
  ).map((r) => r.action);
}

describe('roles API', () => {
  let ctx: TestContext;
  let app: Express;
  let db: Db;

  beforeEach(() => {
    ctx = makeTestContext();
    app = ctx.app;
    db = ctx.db;
  });
  afterEach(() => db.close());

  // ─────────────── create (POST /roles) ───────────────
  describe('POST /roles', () => {
    it('creates a draft and writes an audit row', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', HM())
        .send(draftBody());
      expect(res.status).toBe(201);
      const role = body<Role>(res);
      expect(role.status).toBe('draft');
      expect(role.website).toBe(false);
      expect(role.applicationsCount).toBe(0);
      expect(role.matchesCount).toBe(0);
      expect(role.jd?.summary).toBe('Build field robots.');
      expect(role.salaryBand?.min).toBe(18);
      expect(auditActions(db)).toContain('role.created');
    });

    it('persists requiredSkills + niceToHaveSkills (V3.1) round-trip', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', HM())
        .send(draftBody({ requiredSkills: ['C++', 'SLAM'], niceToHaveSkills: ['ROS2'] }));
      expect(res.status).toBe(201);
      const role = body<Role>(res);
      expect(role.requiredSkills).toEqual(['C++', 'SLAM']);
      expect(role.niceToHaveSkills).toEqual(['ROS2']);
      // Re-read confirms they survive to the DB.
      const got = await request(app).get(`${BASE}/roles/${role.id}`).set('Authorization', HR());
      expect(body<Role>(got).requiredSkills).toEqual(['C++', 'SLAM']);
    });

    it('rejects an unauthenticated request with 401', async () => {
      const res = await request(app).post(`${BASE}/roles`).send(draftBody());
      expect(res.status).toBe(401);
    });

    it('rejects a candidate (lacks create_role) with 403 and audits the denial', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', CANDIDATE())
        .send(draftBody());
      expect(res.status).toBe(403);
      expect(auditActions(db)).toContain('access_denied');
    });

    it('rejects a body with an unknown field (strict) with 400', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', HM())
        .send(draftBody({ bogus: 'x' }));
      expect(res.status).toBe(400);
      expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects a subFamily that does not belong to the jobFamily with 422', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', HM())
        .send(draftBody({ subFamily: 'Software Engineering' })); // wrong family
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('INVALID_TAXONOMY');
    });

    it('rejects an invalid enum (workMode) with 400', async () => {
      const res = await request(app)
        .post(`${BASE}/roles`)
        .set('Authorization', HM())
        .send(draftBody({ workMode: 'onsite' }));
      expect(res.status).toBe(400);
    });
  });

  // ─────────────── draft-skills (V3.1) ───────────────
  describe('POST /roles/draft-skills', () => {
    it('drafts skills from the JD (no key → fallback), audits, saves nothing', async () => {
      const res = await request(app)
        .post(`${BASE}/roles/draft-skills`)
        .set('Authorization', HM())
        .send({
          title: 'Perception Engineer',
          jobFamily: 'Systems, Hardware & Advanced Engineering',
          jd: { summary: 'SLAM and sensor fusion in C++ and Python for robots.' },
        });
      expect(res.status).toBe(200);
      const drafted = body<{ requiredSkills: string[]; source: string }>(res);
      // No LLM key in the test env → the deterministic keyword fallback.
      expect(drafted.source).toBe('fallback');
      expect(drafted.requiredSkills).toEqual(expect.arrayContaining(['Python', 'SLAM']));
      expect(auditActions(db)).toContain('role.skills_drafted');
    });

    it('403 for a candidate, 401 without a token', async () => {
      const jd = { jd: { summary: 'x' } };
      const cand = await request(app)
        .post(`${BASE}/roles/draft-skills`)
        .set('Authorization', CANDIDATE())
        .send(jd);
      expect(cand.status).toBe(403);
      expect((await request(app).post(`${BASE}/roles/draft-skills`).send(jd)).status).toBe(401);
    });
  });

  // ─────────────── generate-jd (FIN.3) ───────────────
  describe('POST /roles/generate-jd', () => {
    it('returns source unavailable when no LLM key is configured (tests have none), audits, saves nothing', async () => {
      const res = await request(app)
        .post(`${BASE}/roles/generate-jd`)
        .set('Authorization', HM())
        .send({ prompt: 'senior robotics engineer, 5-9 years, hybrid Bangalore' });
      expect(res.status).toBe(200);
      const gen = body<{ source: string; reason?: string; jd: unknown }>(res);
      expect(gen.source).toBe('unavailable'); // no key in the test env
      expect(gen.reason).toBe('no_key');
      expect(gen.jd).toEqual({});
      // The action is audited (event only), and no role was created.
      expect(auditActions(db)).toContain('role.jd_generated');
      const roles = body<{ total: number }>(
        await request(app).get(`${BASE}/roles`).set('Authorization', HR()),
      );
      expect(roles.total).toBe(0);
    });

    it('validates the prompt (too short → 400), and enforces RBAC (403 candidate, 401 no token)', async () => {
      const short = await request(app)
        .post(`${BASE}/roles/generate-jd`)
        .set('Authorization', HM())
        .send({ prompt: 'x' });
      expect(short.status).toBe(400);
      const cand = await request(app)
        .post(`${BASE}/roles/generate-jd`)
        .set('Authorization', CANDIDATE())
        .send({ prompt: 'a valid length prompt here' });
      expect(cand.status).toBe(403);
      expect(
        (
          await request(app)
            .post(`${BASE}/roles/generate-jd`)
            .send({ prompt: 'a valid length prompt here' })
        ).status,
      ).toBe(401);
    });
  });

  // ─────────────── list + get (HR) ───────────────
  describe('GET /roles and /roles/:id', () => {
    it('lists roles for HR, filters by status, paginates', async () => {
      const liveId = await createDraft(app, { title: 'Live one' });
      await publish(app, liveId);
      await createDraft(app, { title: 'Draft one' });

      const all = body<{ items: Role[]; total: number }>(
        await request(app).get(`${BASE}/roles`).set('Authorization', HR()),
      );
      expect(all.total).toBe(2);

      const drafts = body<{ items: Role[]; total: number }>(
        await request(app).get(`${BASE}/roles?status=draft`).set('Authorization', HR()),
      );
      expect(drafts.total).toBe(1);
      expect(drafts.items[0]?.title).toBe('Draft one');
    });

    it('gets a single role for HR (any status), 404 when missing', async () => {
      const id = await createDraft(app);
      const ok = await request(app).get(`${BASE}/roles/${id}`).set('Authorization', HR());
      expect(ok.status).toBe(200);
      expect(body<Role>(ok).id).toBe(id);

      const missing = await request(app).get(`${BASE}/roles/r_nope`).set('Authorization', HR());
      expect(missing.status).toBe(404);
    });

    it('forbids a candidate from listing roles (403)', async () => {
      const res = await request(app).get(`${BASE}/roles`).set('Authorization', CANDIDATE());
      expect(res.status).toBe(403);
    });
  });

  // ─────────────── update (PATCH) ───────────────
  // CS3: the hiring manager edits its own DRAFT (HR edits an approved/live role — covered in the
  // approval suite). These verify the PATCH mechanics on a draft, so they act as HM.
  describe('PATCH /roles/:id', () => {
    it('applies a partial update and audits it', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .patch(`${BASE}/roles/${id}`)
        .set('Authorization', HM())
        .send({ title: 'Senior Robotics Engineer' });
      expect(res.status).toBe(200);
      expect(body<Role>(res).title).toBe('Senior Robotics Engineer');
      expect(auditActions(db)).toContain('role.updated');
    });

    it('validates the effective family/sub pair when only subFamily changes (422)', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .patch(`${BASE}/roles/${id}`)
        .set('Authorization', HM())
        .send({ subFamily: 'Data Engineering' }); // not in the stored family
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('INVALID_TAXONOMY');
    });

    it('404s an update to a missing role', async () => {
      const res = await request(app)
        .patch(`${BASE}/roles/r_nope`)
        .set('Authorization', HM())
        .send({ title: 'x' });
      expect(res.status).toBe(404);
    });
  });

  // ─────────────── publish ───────────────
  describe('POST /roles/:id/publish', () => {
    it('publishes a draft → live + website, returns publicUrl, audits it', async () => {
      const id = await createDraft(app);
      const res = await publish(app, id);
      expect(res.status).toBe(200);
      const result = body<PublishResult>(res);
      expect(result.role.status).toBe('live');
      expect(result.role.website).toBe(true);
      expect(result.publicUrl).toBe(`/roles/${id}`);
      expect(auditActions(db)).toContain('role.published');
    });

    it('rejects website:false with 400', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .post(`${BASE}/roles/${id}/publish`)
        .set('Authorization', HR())
        .send({ website: false });
      expect(res.status).toBe(400);
    });

    it('rejects a social channel (v1.1) with 422', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .post(`${BASE}/roles/${id}/publish`)
        .set('Authorization', HR())
        .send({ website: true, social: { linkedin: true } });
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('SOCIAL_NOT_IN_V1');
    });

    it('rejects submitting a role with no jd.summary (422 JD_INCOMPLETE)', async () => {
      // The summary is required to submit (HR publishes a complete requisition).
      const id = await createDraft(app, { jd: { about: 'no summary here' } });
      const res = await submit(app, id);
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('JD_INCOMPLETE');
    });

    it('rejects publishing a raw DRAFT (never submitted) with 422 NOT_APPROVED', async () => {
      const id = await createDraft(app);
      const res = await publishRaw(app, id); // straight to publish, never submitted
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('NOT_APPROVED');
    });

    it('publishes a SUBMITTED role directly (1.18.0: HM submit lands it approved — no approver gate)', async () => {
      const id = await createDraft(app);
      await submit(app, id); // 1.18.0: submit → approved (ready)
      const res = await publishRaw(app, id);
      expect(res.status).toBe(200);
    });

    it('forbids a candidate from publishing (lacks publish_website) with 403', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .post(`${BASE}/roles/${id}/publish`)
        .set('Authorization', CANDIDATE())
        .send({ website: true });
      expect(res.status).toBe(403);
    });
  });

  // ─────────────── transition ───────────────
  describe('POST /roles/:id/transition', () => {
    it('moves live → paused → live → closed and clears website when leaving live', async () => {
      const id = await createDraft(app);
      await publish(app, id);

      const paused = await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'paused' });
      expect(paused.status).toBe(200);
      expect(body<Role>(paused).status).toBe('paused');
      expect(body<Role>(paused).website).toBe(false); // dropped so public excludes it

      const relive = await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'live' });
      expect(body<Role>(relive).status).toBe('live');

      const closed = await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'closed' });
      expect(body<Role>(closed).status).toBe('closed');
      expect(auditActions(db)).toEqual(
        expect.arrayContaining(['role.paused', 'role.live', 'role.closed']),
      );
    });

    it('rejects an illegal transition (draft → live) with 422', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'live' });
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('INVALID_TRANSITION');
    });

    it('rejects setting an approval-flow status (submitted/approved) via /transition with 422', async () => {
      // submitted/approved are outcomes of /submit and /approval; the generic transition must not set
      // them (else the approval side effects — rounds, band, hash — would be bypassed).
      const id = await createDraft(app);
      for (const to of ['submitted', 'approved'] as const) {
        const res = await request(app)
          .post(`${BASE}/roles/${id}/transition`)
          .set('Authorization', HR())
          .send({ to });
        expect(res.status).toBe(422);
        expect(body<ErrorBody>(res).error.code).toBe('INVALID_TRANSITION');
      }
    });

    it('rejects reopening a closed role with 422', async () => {
      const id = await createDraft(app);
      await publish(app, id);
      await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'closed' });
      const res = await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'live' });
      expect(res.status).toBe(422);
    });
  });

  // ─────────────── permanent delete ───────────────
  describe('DELETE /roles/:id', () => {
    it('permanently deletes a role (204) — it vanishes from reads + audits it', async () => {
      const id = await createDraft(app);
      await publish(app, id);

      const del = await request(app).delete(`${BASE}/roles/${id}`).set('Authorization', HR());
      expect(del.status).toBe(204);

      // Gone from the staff read.
      const after = await request(app).get(`${BASE}/roles/${id}`).set('Authorization', HR());
      expect(after.status).toBe(404);
      // No row survives in the table, and the delete was audited.
      expect(
        (db.prepare(`SELECT COUNT(*) c FROM roles WHERE id = ?`).get(id) as { c: number }).c,
      ).toBe(0);
      expect(auditActions(db)).toContain('role.deleted');
    });

    it('also removes the role’s applications (FK-safe cascade)', async () => {
      const id = await createDraft(app);
      await publish(app, id);
      // Seed an application directly against the role.
      db.prepare(
        `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, job_families_json, hide_from_json, created_at, updated_at)
         VALUES ('c_del','c_del@x.com','live',1,1,'{}','[]','[]','t','t')`,
      ).run();
      db.prepare(
        `INSERT INTO applications (id, role_id, candidate_id, status, stage, profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, created_at, updated_at)
         VALUES ('a_del', ?, 'c_del','new','applied','{}','{}',50,'fit-v1','t','t')`,
      ).run(id);

      await request(app).delete(`${BASE}/roles/${id}`).set('Authorization', HR());
      expect(
        (
          db.prepare(`SELECT COUNT(*) c FROM applications WHERE role_id = ?`).get(id) as {
            c: number;
          }
        ).c,
      ).toBe(0);
      // The candidate (a person) is NOT deleted.
      expect(
        (db.prepare(`SELECT COUNT(*) c FROM candidates WHERE id = 'c_del'`).get() as { c: number })
          .c,
      ).toBe(1);
    });

    it('returns 404 for a missing role', async () => {
      const res = await request(app).delete(`${BASE}/roles/r_nope`).set('Authorization', HR());
      expect(res.status).toBe(404);
    });

    it('TIR isolation: a TIR cannot delete a role they do not own (404)', async () => {
      // createDraft authors as hm_1; a DIFFERENT TIR (hm_2) must not be able to delete it.
      const id = await createDraft(app);
      const res = await request(app)
        .delete(`${BASE}/roles/${id}`)
        .set('Authorization', authHeader('hiring_manager', 'hm_2'));
      expect(res.status).toBe(404);
      // It still exists.
      expect(
        (db.prepare(`SELECT COUNT(*) c FROM roles WHERE id = ?`).get(id) as { c: number }).c,
      ).toBe(1);
      // And the owning TIR (hm_1) CAN delete it.
      const own = await request(app).delete(`${BASE}/roles/${id}`).set('Authorization', HM());
      expect(own.status).toBe(204);
    });

    it('a candidate cannot delete a role (403)', async () => {
      const id = await createDraft(app);
      const res = await request(app)
        .delete(`${BASE}/roles/${id}`)
        .set('Authorization', CANDIDATE());
      expect(res.status).toBe(403);
    });
  });

  // ─────────────── public reads ───────────────
  describe('GET /public/roles', () => {
    it('returns only live roles, unauthenticated, and hides the salary band', async () => {
      const liveId = await createDraft(app);
      await publish(app, liveId);
      await createDraft(app, { title: 'A draft' }); // not live → excluded

      const list = body<{ items: PublicRole[]; total: number }>(
        await request(app).get(`${BASE}/public/roles`), // NO auth header
      );
      expect(list.total).toBe(1);
      const role = list.items[0]!;
      expect(role.id).toBe(liveId);
      expect(role.postedAt).toBeTruthy();
      // Comp is HR-only — the public shape must not carry it.
      expect((role as Record<string, unknown>)['salaryBand']).toBeUndefined();
      expect((role as Record<string, unknown>)['applicationsCount']).toBeUndefined();
    });

    it('filters public roles by jobFamily and workMode', async () => {
      const a = await createDraft(app, {
        title: 'Robotics',
        jobFamily: 'Systems, Hardware & Advanced Engineering',
        subFamily: 'Robotics Engineering',
        workMode: 'on_site',
      });
      await publish(app, a);
      const b = await createDraft(app, {
        title: 'SWE',
        jobFamily: 'Software, AI & Computational Engineering',
        subFamily: 'Software Engineering',
        workMode: 'hybrid',
      });
      await publish(app, b);

      const swe = body<{ items: PublicRole[]; total: number }>(
        await request(app).get(
          `${BASE}/public/roles?jobFamily=${encodeURIComponent('Software, AI & Computational Engineering')}`,
        ),
      );
      expect(swe.total).toBe(1);
      expect(swe.items[0]?.id).toBe(b);
    });

    it('gets one live public role; 404 when the role is not live', async () => {
      const id = await createDraft(app);
      const draftRes = await request(app).get(`${BASE}/public/roles/${id}`);
      expect(draftRes.status).toBe(404); // draft is not public

      await publish(app, id);
      const liveRes = await request(app).get(`${BASE}/public/roles/${id}`);
      expect(liveRes.status).toBe(200);
      expect(body<PublicRole>(liveRes).id).toBe(id);
    });

    it('excludes a paused role from the public endpoints immediately', async () => {
      const id = await createDraft(app);
      await publish(app, id);
      await request(app)
        .post(`${BASE}/roles/${id}/transition`)
        .set('Authorization', HR())
        .send({ to: 'paused' });

      const one = await request(app).get(`${BASE}/public/roles/${id}`);
      expect(one.status).toBe(404);
      const list = body<{ total: number }>(await request(app).get(`${BASE}/public/roles`));
      expect(list.total).toBe(0);
    });
  });
});
