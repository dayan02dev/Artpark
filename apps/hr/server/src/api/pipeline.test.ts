/**
 * Pipeline API tests (3.A.2) — GET /roles/:id/pipeline (board) + POST /applications/:id/pipeline (move).
 * Exercises the real middleware stack via supertest. Asserts: the board has one column per v1 stage
 * with the right counts/items, a move persists stage+status per the bijection and audits, the email
 * fires ONLY on a real status transition (shortlisted→hired sends nothing), reserved v1.1 stages → 422,
 * board↔move agree (an application moved to shortlisted shows in that column), and RBAC.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type {
  Application,
  ApplicationWithCandidate,
  CandidateProfile,
  PipelineBoard,
} from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';

async function seedLiveRole(app: Express, title = 'Robotics Engineer'): Promise<string> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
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
  // 1.18.0: HM submits straight to HR (role → approved), then HR publishes.
  await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({ proposedBand: { min: 18, max: 30 } });
  await request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', authHeader('hr', 'hr_1'))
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
    `INSERT INTO candidates
       (id, email, status, consent, search_status, profile_version,
        profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 'active', 1, @pj, @jf, '[]', @now, @now)`,
  ).run({
    id,
    email: profile.email ?? `${id}@example.com`,
    pj: JSON.stringify(profile),
    jf: JSON.stringify(profile.jobFamilies ?? []),
    now,
  });
  return id;
}

/** Apply as a live candidate and return the application id. */
async function apply(app: Express, roleId: string, candId: string): Promise<string> {
  const res = await request(app)
    .post(`${BASE}/applications`)
    .set('Authorization', authHeader('candidate', candId))
    .send({ roleId });
  return body<Application>(res).id;
}

const HR = authHeader('hr', 'hr_1');

describe('GET /roles/:roleId/pipeline (PipelineBoard)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns a column per v1 stage with counts + items; new applications sit in `applied`', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const c1 = seedLiveCandidate(ctx.db, 'c_p1');
    const c2 = seedLiveCandidate(ctx.db, 'c_p2');
    await apply(ctx.app, roleId, c1);
    await apply(ctx.app, roleId, c2);

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/pipeline`)
      .set('Authorization', HR);
    expect(res.status).toBe(200);
    const board = body<PipelineBoard>(res);
    expect(board.roleId).toBe(roleId);
    // v1 stages, in order (interviewing between shortlisted and hired, 1.16.0).
    expect(board.columns.map((c) => c.stage)).toEqual([
      'applied',
      'shortlisted',
      'interviewing',
      'hired',
      'rejected',
    ]);
    const applied = board.columns.find((c) => c.stage === 'applied')!;
    expect(applied.count).toBe(2);
    expect(applied.items).toHaveLength(2);
    // Items are the with-candidate shape (name present, CTC redacted from the summary).
    const item = applied.items[0] as ApplicationWithCandidate;
    expect(item.candidate?.name).toBeTruthy();
    // Other columns start empty.
    expect(board.columns.find((c) => c.stage === 'shortlisted')!.count).toBe(0);
  });

  it('404 for an unknown role, RBAC 401/403', async () => {
    const missing = await request(ctx.app)
      .get(`${BASE}/roles/r_nope/pipeline`)
      .set('Authorization', HR);
    expect(missing.status).toBe(404);

    expect((await request(ctx.app).get(`${BASE}/roles/r_x/pipeline`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/roles/r_x/pipeline`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
  });

  it('does not let the generic /roles/:id route capture the /pipeline segment', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/pipeline`)
      .set('Authorization', HR);
    // A 200 PipelineBoard (has `columns`), not a plain Role object.
    expect(res.status).toBe(200);
    expect(body<PipelineBoard>(res).columns).toBeDefined();
  });
});

describe('POST /applications/:applicationId/pipeline (stage move)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  const move = (appId: string, toStage: string) =>
    request(ctx.app)
      .post(`${BASE}/applications/${appId}/pipeline`)
      .set('Authorization', HR)
      .send({ toStage });

  const mailCount = (appId: string, kind: string): number =>
    (
      ctx.db
        .prepare(`SELECT COUNT(*) c FROM outbox WHERE related_application_id = ? AND kind = ?`)
        .get(appId, kind) as { c: number }
    ).c;

  it('moves to shortlisted: sets status+stage, fires the shortlisted email, audits, and shows on the board', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_mv1'));

    const res = await move(appId, 'shortlisted');
    expect(res.status).toBe(200);
    const app = body<Application>(res);
    expect(app.stage).toBe('shortlisted');
    expect(app.status).toBe('shortlisted');
    expect(mailCount(appId, 'shortlisted')).toBe(1);

    const audits = ctx.db
      .prepare(
        `SELECT action FROM audit_log WHERE entity_id = ? AND action = 'application.stage_moved'`,
      )
      .all(appId);
    expect(audits).toHaveLength(1);

    // Board ↔ move agree: the application now lives in the shortlisted column.
    const board = body<PipelineBoard>(
      await request(ctx.app).get(`${BASE}/roles/${roleId}/pipeline`).set('Authorization', HR),
    );
    expect(board.columns.find((c) => c.stage === 'shortlisted')!.count).toBe(1);
    expect(board.columns.find((c) => c.stage === 'applied')!.count).toBe(0);
  });

  it('shortlisted→hired sets status hired AND fires the hired email exactly once (CS2.1)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_mv2'));
    await move(appId, 'shortlisted');
    expect(mailCount(appId, 'shortlisted')).toBe(1);

    const res = await move(appId, 'hired');
    expect(res.status).toBe(200);
    const app = body<Application>(res);
    expect(app.stage).toBe('hired');
    expect(app.status).toBe('hired'); // status + stage move together (CS2.1)
    expect(mailCount(appId, 'hired')).toBe(1); // exactly one hired email
    expect(mailCount(appId, 'shortlisted')).toBe(1); // no re-send of the earlier one

    // hired is terminal — a move to rejected is rejected 422 (illegal transition).
    const illegal = await move(appId, 'rejected');
    expect(illegal.status).toBe(422);
    expect(body<ErrorBody>(illegal).error.code).toBe('INVALID_STATUS_TRANSITION');
    expect(mailCount(appId, 'hired')).toBe(1); // still one — the illegal move sent nothing
  });

  it('rejects an illegal pipeline move to hired from a non-shortlisted app (422)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_mv2b'));
    // Fresh application (status new/applied) → hired is illegal without shortlisting first.
    const res = await move(appId, 'hired');
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('INVALID_STATUS_TRANSITION');
    expect(mailCount(appId, 'hired')).toBe(0);
  });

  it('rejects a reserved v1.1 stage with 422', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_mv3'));
    // `feedback_pending` is still reserved for v1.1 (interviewing was activated in 1.16.0).
    const res = await move(appId, 'feedback_pending');
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('STAGE_NOT_SUPPORTED');
  });

  it('a no-op move (same stage) sends nothing and writes no audit', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_mv4'));
    await move(appId, 'shortlisted'); // 1 email + 1 audit
    const res = await move(appId, 'shortlisted'); // no-op
    expect(res.status).toBe(200);
    expect(mailCount(appId, 'shortlisted')).toBe(1);
    const audits = ctx.db
      .prepare(
        `SELECT COUNT(*) c FROM audit_log WHERE entity_id = ? AND action = 'application.stage_moved'`,
      )
      .get(appId) as { c: number };
    expect(audits.c).toBe(1);
  });

  it('404 for an unknown application, RBAC 401/403', async () => {
    expect((await move('app_nope', 'shortlisted')).status).toBe(404);
    expect(
      (
        await request(ctx.app)
          .post(`${BASE}/applications/app_x/pipeline`)
          .send({ toStage: 'shortlisted' })
      ).status,
    ).toBe(401);
    const asCand = await request(ctx.app)
      .post(`${BASE}/applications/app_x/pipeline`)
      .set('Authorization', authHeader('candidate', 'c_x'))
      .send({ toStage: 'shortlisted' });
    expect(asCand.status).toBe(403);
  });
});

describe('interview scheduling (settings + invite, 1.16.0)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  const getSettings = () =>
    request(ctx.app).get(`${BASE}/settings/interview`).set('Authorization', HR);
  const putSettings = (payload: Record<string, unknown>) =>
    request(ctx.app).put(`${BASE}/settings/interview`).set('Authorization', HR).send(payload);
  const move = (appId: string, toStage: string) =>
    request(ctx.app)
      .post(`${BASE}/applications/${appId}/pipeline`)
      .set('Authorization', HR)
      .send({ toStage });
  const invite = (appId: string) =>
    request(ctx.app)
      .post(`${BASE}/applications/${appId}/interview-invite`)
      .set('Authorization', HR);

  interface Settings {
    schedulingUrl: string;
    message: string;
  }
  interface InviteResult {
    application: Application;
    schedulingUrl: string | null;
  }

  it('settings default to empty, then round-trip a Calendly URL', async () => {
    expect(body<Settings>(await getSettings())).toEqual({ schedulingUrl: '', message: '' });
    const saved = await putSettings({
      schedulingUrl: 'https://calendly.com/sanjayhc789/30min',
      message: 'Pick any slot.',
    });
    expect(saved.status).toBe(200);
    expect(body<Settings>(saved).schedulingUrl).toBe('https://calendly.com/sanjayhc789/30min');
    // Persisted.
    expect(body<Settings>(await getSettings()).message).toBe('Pick any slot.');
  });

  it('rejects a non-URL schedulingUrl with 400', async () => {
    expect((await putSettings({ schedulingUrl: 'not a url', message: '' })).status).toBe(400);
  });

  it('invite moves a shortlisted application to the interviewing stage + returns the link', async () => {
    await putSettings({ schedulingUrl: 'https://calendly.com/sanjayhc789/30min', message: '' });
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_iv1'));
    await move(appId, 'shortlisted');

    const res = await invite(appId);
    expect(res.status).toBe(200);
    const out = body<InviteResult>(res);
    expect(out.application.stage).toBe('interviewing');
    // Status stays shortlisted — it's a stage progression, not a new decision.
    expect(out.application.status).toBe('shortlisted');
    expect(out.schedulingUrl).toBe('https://calendly.com/sanjayhc789/30min');

    // It shows in the Interview column now.
    const board = body<PipelineBoard>(
      await request(ctx.app).get(`${BASE}/roles/${roleId}/pipeline`).set('Authorization', HR),
    );
    expect(board.columns.find((c) => c.stage === 'interviewing')!.count).toBe(1);
    // An audit row was written.
    const audit = ctx.db
      .prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'application.interview_invited'`)
      .get() as { c: number };
    expect(audit.c).toBe(1);
  });

  it('invite on a NOT-shortlisted application is 422', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_iv2'));
    const res = await invite(appId); // still `new`/`reviewed`, never shortlisted
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('NOT_SHORTLISTED');
  });

  it('invite is idempotent (re-invite an already-interviewing app returns the link, no error)', async () => {
    await putSettings({ schedulingUrl: 'https://calendly.com/sanjayhc789/30min', message: '' });
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_iv3'));
    await move(appId, 'shortlisted');
    await invite(appId);
    const again = await invite(appId);
    expect(again.status).toBe(200);
    expect(body<InviteResult>(again).application.stage).toBe('interviewing');
  });

  it('invite returns schedulingUrl null when no link is configured', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const appId = await apply(ctx.app, roleId, seedLiveCandidate(ctx.db, 'c_iv4'));
    await move(appId, 'shortlisted');
    expect(body<InviteResult>(await invite(appId)).schedulingUrl).toBeNull();
  });

  it('RBAC: settings + invite are 401 without a token, 403 for a candidate', async () => {
    expect((await request(ctx.app).get(`${BASE}/settings/interview`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/settings/interview`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const inviteCand = await request(ctx.app)
      .post(`${BASE}/applications/app_x/interview-invite`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(inviteCand.status).toBe(403);
  });

  it('scheduling link is PER-OWNER: a TIR never sees HR’s link, nor another TIR’s', async () => {
    const TIR_A = authHeader('hiring_manager', 'u_tir_a');
    const TIR_B = authHeader('hiring_manager', 'u_tir_b');
    const putAs = (auth: string, url: string) =>
      request(ctx.app)
        .put(`${BASE}/settings/interview`)
        .set('Authorization', auth)
        .send({ schedulingUrl: url, message: '' });
    const getAs = (auth: string) =>
      request(ctx.app).get(`${BASE}/settings/interview`).set('Authorization', auth);

    // HR configures its own link; each TIR configures their own.
    await putSettings({ schedulingUrl: 'https://calendly.com/hr-person/30min', message: '' });
    await putAs(TIR_A, 'https://calendly.com/tir-a/30min');
    await putAs(TIR_B, 'https://calendly.com/tir-b/30min');

    // Each sees ONLY their own — no leakage of HR's link to any TIR, or across TIRs.
    expect(body<Settings>(await getSettings()).schedulingUrl).toBe(
      'https://calendly.com/hr-person/30min',
    );
    expect(body<Settings>(await getAs(TIR_A)).schedulingUrl).toBe(
      'https://calendly.com/tir-a/30min',
    );
    expect(body<Settings>(await getAs(TIR_B)).schedulingUrl).toBe(
      'https://calendly.com/tir-b/30min',
    );

    // A TIR who has never set a link sees empty, NOT HR's.
    expect(body<Settings>(await getAs(authHeader('hiring_manager', 'u_tir_c'))).schedulingUrl).toBe(
      '',
    );
  });
});
