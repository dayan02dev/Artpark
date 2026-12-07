/**
 * Applications API tests. Exercises the real middleware stack via supertest against an in-memory DB.
 *
 * CS3.5 removed the anonymous name+email quick-apply — applying now ALWAYS uses the caller's live
 * profile (authenticated `POST /applications`, real FIT). The legacy profile-incomplete row (a
 * pre-CS3.5 application) can no longer be created via HTTP, so where a test needs one it inserts it
 * directly via `insertLegacyIncompleteApplication` (mirroring the frozen seed fixture). Covers the
 * authenticated apply happy path + invariants (#1 snapshot/breakdown/version, #5 UNIQUE → 409, #7
 * audit, confirmation email), the HR ranked reads, and the decision flow.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type {
  Application,
  ApplicationWithCandidate,
  CandidateProfile,
  FitBreakdown,
} from '@artpark/shared-types';
import { SCORING_VERSION } from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import { setScoringModeForTests } from '../services/applications.service.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';

// The active default scorer is now v3 (the scoring-finalization flip). Over the HTTP path a v3 apply
// scores the deterministic layer SYNCHRONOUSLY (provisional ≤55) and finalizes the AI layer later via
// `setImmediate` + the module-level `llmClient` — which these supertest cases can neither inject nor
// await. So these apply/list/RBAC/ranking FLOW tests pin v1 mode to get a synchronous COMPLETE score
// to assert against. v3 scoring BEHAVIOUR is owned by applications.service.v3.test.ts (mock LLM client).
beforeEach(() => setScoringModeForTests('v1'));
afterEach(() => setScoringModeForTests(null));

/**
 * Create a live role and return its id — the full CS3 flow: HM authors + submits → finance approves →
 * HR publishes. (Authoring + submission moved to the hiring manager; publish stays HR.)
 */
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
  expect(create.status).toBe(201);
  const id = body<{ id: string }>(create).id;
  // 1.18.0: HM submits straight to HR → the role lands `approved` (ready), no approver step.
  const sub = await request(app)
    .post(`${BASE}/roles/${id}/submit`)
    .set('Authorization', authHeader('hiring_manager', 'hm_1'))
    .send({ proposedBand: { min: 18, max: 30 } });
  expect(sub.status).toBe(200);
  const pub = await request(app)
    .post(`${BASE}/roles/${id}/publish`)
    .set('Authorization', authHeader('hr', 'hr_1'))
    .send({ website: true });
  expect(pub.status).toBe(200);
  return id;
}

function auditActions(db: Db): string[] {
  return (
    db.prepare('SELECT action FROM audit_log ORDER BY created_at').all() as { action: string }[]
  ).map((r) => r.action);
}

/**
 * Insert a LEGACY profile-incomplete application directly (a name+email application from before
 * CS3.5 made a live profile mandatory to apply — the public quick-apply endpoint that created these
 * is gone). Mints a draft shell candidate keyed by email and a `profileIncomplete` FIT placeholder,
 * mirroring the frozen seed fixture. Returns `{ appId, candidateId }` so a test can then sign in as
 * that candidate (e.g. to exercise the re-score-on-go-live path). Use this where a test needs a
 * profile-incomplete row to assert HR renders/ranks it honestly.
 */
function insertLegacyIncompleteApplication(
  db: Db,
  roleId: string,
  email: string,
  name = 'Legacy Applicant',
): { appId: string; candidateId: string } {
  const now = '2026-01-01T00:00:00.000Z';
  const [firstName, ...rest] = name.trim().split(/\s+/);
  const normalized = email.toLowerCase();
  const slug = normalized.replace(/[^a-z0-9]/g, '_');
  const shellId = `c_legacy_${slug}`;
  const shellProfile = {
    id: shellId,
    status: 'draft' as const,
    email: normalized,
    ...(firstName ? { firstName } : {}),
    ...(rest.length ? { lastName: rest.join(' ') } : {}),
  };
  db.prepare(
    `INSERT OR IGNORE INTO candidates
       (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'draft', 0, @profile_json, '[]', '[]', @now, @now)`,
  ).run({ id: shellId, email: normalized, profile_json: JSON.stringify(shellProfile), now });

  const fit: FitBreakdown = {
    score: 0,
    matched: false,
    version: SCORING_VERSION,
    breakdown: [],
    topReasons: [
      'Profile incomplete — applied with name + email only. Build a full profile for FIT.',
    ],
    profileIncomplete: true,
  };
  const appId = `app_legacy_${slug}_${roleId}`;
  db.prepare(
    `INSERT INTO applications
       (id, role_id, candidate_id, why_message, profile_snapshot_json, fit_breakdown_json,
        fit_score, scoring_version, created_at, updated_at)
     VALUES (@id, @role_id, @candidate_id, NULL, @snapshot, @fit, @score, @version, @now, @now)`,
  ).run({
    id: appId,
    role_id: roleId,
    candidate_id: shellId,
    snapshot: JSON.stringify(shellProfile),
    fit: JSON.stringify(fit),
    score: 0,
    version: SCORING_VERSION,
    now,
  });
  return { appId, candidateId: shellId };
}

/**
 * Insert a LIVE candidate directly with a canonical profile, so `authHeader('candidate', id)` mints a
 * token whose subject is a real live candidate. `overrides` merge onto a sensible default profile
 * (Bangalore, on-site, immediate notice) so a caller can tune the FIT-affecting fields. Returns the id.
 */
function seedLiveCandidate(db: Db, id: string, overrides: Partial<CandidateProfile> = {}): string {
  const now = '2026-01-01T00:00:00.000Z';
  const profile: CandidateProfile & { skills?: string[] } = {
    id,
    status: 'live',
    profileVersion: 1,
    consent: true,
    firstName: 'Test',
    lastName: 'Candidate',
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

describe('POST /applications (authenticated apply-with-profile)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('creates an application (201) with a REAL computed FIT breakdown + snapshot (invariant #1)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const candId = seedLiveCandidate(ctx.db, 'c_apply1'); // job-family + sub-family + track + on_site match
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId, whyMessage: 'I build robots.' });

    expect(res.status).toBe(201);
    const app = body<Application>(res);
    expect(app.roleId).toBe(roleId);
    expect(app.candidateId).toBe(candId);
    expect(app.status).toBe('new');
    expect(app.stage).toBe('applied');
    expect(app.whyMessage).toBe('I build robots.');

    // A genuine score — NOT the profile-incomplete placeholder.
    expect(app.fit.profileIncomplete).toBeFalsy();
    expect(app.fit.score).toBeGreaterThan(0);
    expect(app.fit.version).toBe('fit-v1');
    expect(app.scoringVersion).toBe('fit-v1');
    expect(app.fit.breakdown.length).toBe(9);
    // This well-matched candidate clears the 70 threshold → Matched.
    expect(app.fit.matched).toBe(true);
    expect(app.fit.score).toBeGreaterThanOrEqual(70);

    // Stored immutably (invariant #1): the denormalized score mirrors the breakdown.
    const row = ctx.db
      .prepare('SELECT fit_score, scoring_version FROM applications WHERE id = ?')
      .get(app.id) as { fit_score: number; scoring_version: string };
    expect(row.fit_score).toBe(app.fit.score);
    expect(row.scoring_version).toBe('fit-v1');
  });

  it('422 DEMO_ROLE — a candidate cannot apply to a demo role', async () => {
    const roleId = await seedLiveRole(ctx.app);
    // Mark it as a demo role (what the seed script sets on the careers demo roles).
    ctx.db.prepare(`UPDATE roles SET is_demo = 1 WHERE id = ?`).run(roleId);
    const candId = seedLiveCandidate(ctx.db, 'c_demo_apply');
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('DEMO_ROLE');
    // No application was created.
    expect(
      (
        ctx.db.prepare(`SELECT COUNT(*) c FROM applications WHERE role_id = ?`).get(roleId) as {
          c: number;
        }
      ).c,
    ).toBe(0);
  });

  it('422 when the caller has no live profile (draft only)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    // A draft candidate (status draft) can't apply-with-profile.
    const now = '2026-01-01T00:00:00.000Z';
    ctx.db
      .prepare(
        `INSERT INTO candidates (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
         VALUES ('c_draft', 'd@example.com', 'draft', 1, '{"id":"c_draft","status":"draft"}', '[]', '[]', @now, @now)`,
      )
      .run({ now });
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', 'c_draft'))
      .send({ roleId });
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('PROFILE_NOT_LIVE');
  });

  it('404 when the role is not live (a draft is not applyable)', async () => {
    const create = await request(ctx.app)
      .post(`${BASE}/roles`)
      .set('Authorization', authHeader('hiring_manager', 'hm_1'))
      .send({
        title: 'Draft',
        workMode: 'on_site',
        jobType: 'full_time',
        experience: '3_6',
        jobFamily: 'Systems, Hardware & Advanced Engineering',
        subFamily: 'Robotics Engineering',
        jd: { summary: 'x' },
      });
    const draftId = body<{ id: string }>(create).id;
    const candId = seedLiveCandidate(ctx.db, 'c_apply2');
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId: draftId });
    expect(res.status).toBe(404);
  });

  it('409 on a duplicate apply to the same role (invariant #5)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const candId = seedLiveCandidate(ctx.db, 'c_apply3');
    const first = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    expect(first.status).toBe(201);
    const dupe = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    expect(dupe.status).toBe(409);
    expect(body<ErrorBody>(dupe).error.code).toBe('ALREADY_APPLIED');
  });

  it('401 without a token, 403 for a non-candidate persona (RBAC, invariant #8)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const noAuth = await request(ctx.app).post(`${BASE}/applications`).send({ roleId });
    expect(noAuth.status).toBe(401);
    const asHr = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ roleId });
    expect(asHr.status).toBe(403);
  });

  it('fires the confirmation email + writes an audit row', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const candId = seedLiveCandidate(ctx.db, 'c_apply4');
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    expect(auditActions(ctx.db)).toContain('application.created');
    const mail = ctx.db
      .prepare('SELECT to_email FROM outbox WHERE kind = ? AND related_application_id = ?')
      .get('application_confirm', body<Application>(res).id) as { to_email: string } | undefined;
    expect(mail?.to_email).toBe('c_apply4@example.com');
  });
});

describe('GET /applications/me (candidate own applications)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it("returns only the caller's own applications, newest first", async () => {
    const roleA = await seedLiveRole(ctx.app, 'Role A');
    const roleB = await seedLiveRole(ctx.app, 'Role B');
    const me = seedLiveCandidate(ctx.db, 'c_me');
    const other = seedLiveCandidate(ctx.db, 'c_other');

    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', me))
      .send({ roleId: roleA });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', me))
      .send({ roleId: roleB });
    // Another candidate's application must NOT leak into my list.
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', other))
      .send({ roleId: roleA });

    const res = await request(ctx.app)
      .get(`${BASE}/applications/me`)
      .set('Authorization', authHeader('candidate', me));
    expect(res.status).toBe(200);
    const items = body<Application[]>(res);
    expect(items.length).toBe(2);
    expect(items.every((a) => a.candidateId === 'c_me')).toBe(true);
    // Each carries its stored FIT + status.
    expect(items[0]!.fit.breakdown.length).toBe(9);
    expect(items[0]!.status).toBe('new');
  });

  it('401 without a token, 403 for HR (candidate-only)', async () => {
    const noAuth = await request(ctx.app).get(`${BASE}/applications/me`);
    expect(noAuth.status).toBe(401);
    const asHr = await request(ctx.app)
      .get(`${BASE}/applications/me`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(asHr.status).toBe(403);
  });

  it('does not capture the literal `me` as an application id', async () => {
    const candId = seedLiveCandidate(ctx.db, 'c_seg');
    const res = await request(ctx.app)
      .get(`${BASE}/applications/me`)
      .set('Authorization', authHeader('candidate', candId));
    // 200 with an (empty) list — not a 404 from the `/applications/:id` route.
    expect(res.status).toBe(200);
    expect(body<Application[]>(res)).toEqual([]);
  });
});

describe('GET /roles/:roleId/applications (HR FIT-ranked list)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('ranks scored applications highest-first and pushes profile-incomplete rows to the bottom', async () => {
    const roleId = await seedLiveRole(ctx.app);

    // A strong match (all families/track/mode + culture) and a weak one (no family/track match).
    const strong = seedLiveCandidate(ctx.db, 'c_strong');
    const weak = seedLiveCandidate(ctx.db, 'c_weak', {
      jobFamilies: ['People, Finance & Innovation Enablement'],
      subFamilies: [],
      tracks: ['startup'],
      workModes: ['remote_india'],
      cultureFit: 10,
      expectedCtc: 90,
      searchStatus: 'exploring',
    });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', strong))
      .send({ roleId });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', weak))
      .send({ roleId });
    // A legacy profile-incomplete row (pre-CS3.5; inserted directly since the endpoint is gone).
    insertLegacyIncompleteApplication(ctx.db, roleId, 'quick@example.com', 'Quick Q');

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(res.status).toBe(200);
    const items = body<ApplicationWithCandidate[]>(res);
    expect(items.length).toBe(3);
    // Scored rows first, descending; the profile-incomplete one is LAST despite its score 0.
    expect(items[0]!.candidateId).toBe('c_strong');
    expect(items[0]!.fit.score).toBeGreaterThan(items[1]!.fit.score);
    expect(items[2]!.fit.profileIncomplete).toBe(true);
    // Each item carries the redacted candidate summary + full breakdown.
    expect(items[0]!.candidate?.id).toBe('c_strong');
    expect(items[0]!.fit.breakdown.length).toBe(9);
  });

  it('supports ?sort=recent and ?status= filtering; 404 for an unknown role', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const c1 = seedLiveCandidate(ctx.db, 'c_r1');
    const c2 = seedLiveCandidate(ctx.db, 'c_r2', { jobFamilies: [], subFamilies: [], tracks: [] });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', c1))
      .send({ roleId });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', c2))
      .send({ roleId });

    const recent = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications?sort=recent`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    // Newest first: c2 applied last.
    expect(body<ApplicationWithCandidate[]>(recent)[0]!.candidateId).toBe('c_r2');

    const filtered = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications?status=new`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(body<ApplicationWithCandidate[]>(filtered).length).toBe(2);

    const missing = await request(ctx.app)
      .get(`${BASE}/roles/r_nope/applications`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(missing.status).toBe(404);
  });

  it('403 for a candidate, 401 without a token (RBAC)', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const asCand = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const noAuth = await request(ctx.app).get(`${BASE}/roles/${roleId}/applications`);
    expect(noAuth.status).toBe(401);
  });
});

describe('GET /applications (HR global list, CS2.6)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns { items, total } across ALL roles, FIT-ranked, with roleId + status filters + paging', async () => {
    const roleA = await seedLiveRole(ctx.app, 'Role A');
    const roleB = await seedLiveRole(ctx.app, 'Role B');
    const cA = seedLiveCandidate(ctx.db, 'c_a');
    const cB = seedLiveCandidate(ctx.db, 'c_b');
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', cA))
      .send({ roleId: roleA });
    await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', cB))
      .send({ roleId: roleB });

    const HR = authHeader('hr', 'hr_1');
    const all = await request(ctx.app).get(`${BASE}/applications`).set('Authorization', HR);
    expect(all.status).toBe(200);
    const page = body<{ items: ApplicationWithCandidate[]; total: number }>(all);
    expect(page.total).toBe(2);
    expect(page.items.length).toBe(2);
    // Spans both roles.
    expect(new Set(page.items.map((i) => i.roleId))).toEqual(new Set([roleA, roleB]));

    // roleId filter.
    const justA = await request(ctx.app)
      .get(`${BASE}/applications?roleId=${roleA}`)
      .set('Authorization', HR);
    expect(body<{ total: number }>(justA).total).toBe(1);

    // status filter (both are `new`).
    const newOnes = await request(ctx.app)
      .get(`${BASE}/applications?status=new`)
      .set('Authorization', HR);
    expect(body<{ total: number }>(newOnes).total).toBe(2);
    const hired = await request(ctx.app)
      .get(`${BASE}/applications?status=hired`)
      .set('Authorization', HR);
    expect(body<{ total: number }>(hired).total).toBe(0);

    // paging: limit 1 → 1 item, total still 2.
    const paged = await request(ctx.app)
      .get(`${BASE}/applications?limit=1`)
      .set('Authorization', HR);
    const p = body<{ items: unknown[]; total: number }>(paged);
    expect(p.items.length).toBe(1);
    expect(p.total).toBe(2);
  });

  it('403 for a candidate, 401 without a token (RBAC)', async () => {
    const asCand = await request(ctx.app)
      .get(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    expect((await request(ctx.app).get(`${BASE}/applications`)).status).toBe(401);
  });
});

describe('GET /applications/:id (HR any, candidate self-only)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('HR reads any application; the owning candidate reads their own; another candidate gets 403', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const owner = seedLiveCandidate(ctx.db, 'c_owner');
    seedLiveCandidate(ctx.db, 'c_other');
    const created = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', owner))
      .send({ roleId });
    const appId = body<Application>(created).id;

    const asHr = await request(ctx.app)
      .get(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(asHr.status).toBe(200);
    expect(body<ApplicationWithCandidate>(asHr).candidate?.id).toBe('c_owner');

    const asOwner = await request(ctx.app)
      .get(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('candidate', owner));
    expect(asOwner.status).toBe(200);

    const asOther = await request(ctx.app)
      .get(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('candidate', 'c_other'));
    expect(asOther.status).toBe(403);

    const missing = await request(ctx.app)
      .get(`${BASE}/applications/app_nope`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    expect(missing.status).toBe(404);
  });
});

describe('PATCH /applications/:id (HR decision)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  async function seedApplication(
    roleTitle = 'Robotics Engineer',
  ): Promise<{ roleId: string; appId: string }> {
    const roleId = await seedLiveRole(ctx.app, roleTitle);
    const candId = seedLiveCandidate(ctx.db, `c_dec_${roleTitle.replace(/\W/g, '')}`);
    const created = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    return { roleId, appId: body<Application>(created).id };
  }

  it('shortlist sets status+stage and fires the shortlisted email + audit (invariant #9)', async () => {
    const { appId } = await seedApplication('Role S');
    const res = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    expect(res.status).toBe(200);
    const app = body<Application>(res);
    expect(app.status).toBe('shortlisted');
    expect(app.stage).toBe('shortlisted');

    const mail = ctx.db
      .prepare('SELECT kind FROM outbox WHERE related_application_id = ? AND kind = ?')
      .get(appId, 'shortlisted') as { kind: string } | undefined;
    expect(mail?.kind).toBe('shortlisted');
    expect(auditActions(ctx.db)).toContain('application.shortlisted');
  });

  it('reject fires the rejection email and sets stage rejected', async () => {
    const { appId } = await seedApplication('Role R');
    const res = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'rejected', note: 'not a fit right now' });
    expect(body<Application>(res).stage).toBe('rejected');
    const mail = ctx.db
      .prepare('SELECT kind FROM outbox WHERE related_application_id = ? AND kind = ?')
      .get(appId, 'rejection') as { kind: string } | undefined;
    expect(mail?.kind).toBe('rejection');
  });

  it('reviewed keeps the applied stage and sends NO email', async () => {
    const { appId } = await seedApplication('Role V');
    const res = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'reviewed' });
    expect(body<Application>(res).status).toBe('reviewed');
    expect(body<Application>(res).stage).toBe('applied');
    const mails = ctx.db
      .prepare(
        `SELECT COUNT(*) c FROM outbox WHERE related_application_id = ? AND kind IN ('shortlisted','rejection')`,
      )
      .get(appId) as { c: number };
    expect(mails.c).toBe(0);
  });

  it('a no-op decision to the same status does NOT re-send the email (single email per transition)', async () => {
    const { appId } = await seedApplication('Role N');
    await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    const count = ctx.db
      .prepare(
        `SELECT COUNT(*) c FROM outbox WHERE related_application_id = ? AND kind = 'shortlisted'`,
      )
      .get(appId) as { c: number };
    expect(count.c).toBe(1);
  });

  it('does not mutate the immutable FIT snapshot on a decision (invariant #1/#3)', async () => {
    const { appId } = await seedApplication('Role F');
    const before = ctx.db
      .prepare('SELECT fit_breakdown_json, fit_score FROM applications WHERE id = ?')
      .get(appId) as { fit_breakdown_json: string; fit_score: number };
    await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    const after = ctx.db
      .prepare('SELECT fit_breakdown_json, fit_score FROM applications WHERE id = ?')
      .get(appId) as { fit_breakdown_json: string; fit_score: number };
    expect(after.fit_breakdown_json).toBe(before.fit_breakdown_json);
    expect(after.fit_score).toBe(before.fit_score);
  });

  it('rejects `new` as a decision (400) and enforces RBAC (403 candidate, 404 unknown)', async () => {
    const { appId } = await seedApplication('Role G');
    const badStatus = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'new' });
    expect(badStatus.status).toBe(400);

    const asCand = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('candidate', 'c_z'))
      .send({ status: 'shortlisted' });
    expect(asCand.status).toBe(403);

    const missing = await request(ctx.app)
      .patch(`${BASE}/applications/app_nope`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    expect(missing.status).toBe(404);
  });
});

// 3.A.1 — notification completeness: BOTH apply paths confirm exactly once; decisions are exactly-once
// per real transition (across a shortlist→reject→shortlist cycle). The notification bus is the delivery
// seam; these assert the end-to-end outbox outcome via the real API.
describe('notification completeness (3.A.1)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  const confirmCount = (appId: string): number =>
    (
      ctx.db
        .prepare(
          `SELECT COUNT(*) c FROM outbox WHERE related_application_id = ? AND kind = 'application_confirm'`,
        )
        .get(appId) as { c: number }
    ).c;

  const kindCount = (appId: string, kind: string): number =>
    (
      ctx.db
        .prepare(`SELECT COUNT(*) c FROM outbox WHERE related_application_id = ? AND kind = ?`)
        .get(appId, kind) as { c: number }
    ).c;

  it('profile-apply triggers EXACTLY ONE confirmation email', async () => {
    const roleId = await seedLiveRole(ctx.app, 'Role PA');
    const candId = seedLiveCandidate(ctx.db, 'c_confirm_once');
    const res = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    const appId = body<Application>(res).id;
    expect(confirmCount(appId)).toBe(1);
  });

  it('sends exactly one email per REAL transition along the legal path (CS2.1)', async () => {
    const roleId = await seedLiveRole(ctx.app, 'Role Cycle');
    const candId = seedLiveCandidate(ctx.db, 'c_cycle');
    const created = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    const appId = body<Application>(created).id;

    const decide = (status: string) =>
      request(ctx.app)
        .patch(`${BASE}/applications/${appId}`)
        .set('Authorization', authHeader('hr', 'hr_1'))
        .send({ status });

    await decide('shortlisted'); // new→shortlisted           → 1 shortlisted email
    await decide('shortlisted'); // no-op                     → still 1
    const hired = await decide('hired'); // shortlisted→hired → 1 hired email
    expect(hired.status).toBe(200);
    expect(body<Application>(hired).status).toBe('hired');

    // Exactly one email per real transition; the no-op re-sent nothing.
    expect(kindCount(appId, 'shortlisted')).toBe(1);
    expect(kindCount(appId, 'hired')).toBe(1);
    expect(kindCount(appId, 'rejection')).toBe(0);
  });

  it('enforces legal status transitions (rejected/hired terminal) with 422 (CS2.1)', async () => {
    const roleId = await seedLiveRole(ctx.app, 'Role Legal');
    const candId = seedLiveCandidate(ctx.db, 'c_legal');
    const created = await request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ roleId });
    const appId = body<Application>(created).id;
    const decide = (status: string) =>
      request(ctx.app)
        .patch(`${BASE}/applications/${appId}`)
        .set('Authorization', authHeader('hr', 'hr_1'))
        .send({ status });

    // hired is illegal directly from `new` (must shortlist first).
    expect((await decide('hired')).status).toBe(422);
    await decide('rejected'); // new→rejected (legal)
    // rejected is terminal — no re-open to shortlisted.
    const reopen = await decide('shortlisted');
    expect(reopen.status).toBe(422);
    expect(body<ErrorBody>(reopen).error.code).toBe('INVALID_STATUS_TRANSITION');
    expect(kindCount(appId, 'shortlisted')).toBe(0);
    expect(kindCount(appId, 'rejection')).toBe(1);
  });

  it('a decision on an application whose candidate has NO email does not crash and sends nothing', async () => {
    // A legacy profile-incomplete application, then delete the candidate's email so there's no recipient.
    const roleId = await seedLiveRole(ctx.app, 'Role NoEmail');
    const { appId } = insertLegacyIncompleteApplication(
      ctx.db,
      roleId,
      'nomail@example.com',
      'NoMail',
    );
    ctx.db.prepare(`UPDATE candidates SET email = NULL WHERE email = ?`).run('nomail@example.com');

    const res = await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'shortlisted' });
    expect(res.status).toBe(200); // the decision still succeeds
    expect(kindCount(appId, 'shortlisted')).toBe(0); // but no mail was sent (no recipient)
  });
});

describe('re-score on go-live (legacy profile-incomplete → real FIT)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it("re-scores a legacy profile-incomplete candidate's open application once they build + go live", async () => {
    const roleId = await seedLiveRole(ctx.app);
    // A legacy profile-incomplete application mints a shell candidate (pre-CS3.5 name+email shape).
    const { appId, candidateId: candId } = insertLegacyIncompleteApplication(
      ctx.db,
      roleId,
      'grow@example.com',
      'Grow Me',
    );

    // The candidate signs in and completes their profile via the real wizard, then goes live.
    await request(ctx.app)
      .post(`${BASE}/candidates`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ consent: true });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/1`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ firstName: 'Grow', email: 'grow@example.com' });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/2`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ city: 'Bangalore', notice: 'immediate', workModes: ['on_site'] });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/3`)
      .set('Authorization', authHeader('candidate', candId))
      .send({
        tracks: ['artpark'],
        categories: ['Robotics'],
        jobTypes: ['full_time'],
        experience: '4-6',
      });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/5`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ orgMatrix: { nonprofit: 'pref' }, compPhilosophy: 'mission', expectedCtc: 20 });
    const live = await request(ctx.app)
      .post(`${BASE}/candidates/me/go-live`)
      .set('Authorization', authHeader('candidate', candId));
    expect(live.status).toBe(200);

    // The open application now carries a REAL FIT breakdown (no longer profile-incomplete).
    const after = ctx.db
      .prepare('SELECT fit_breakdown_json, fit_score FROM applications WHERE id = ?')
      .get(appId) as { fit_breakdown_json: string; fit_score: number };
    const fit = JSON.parse(after.fit_breakdown_json) as {
      profileIncomplete?: boolean;
      breakdown: unknown[];
    };
    expect(fit.profileIncomplete).toBeFalsy();
    expect(fit.breakdown.length).toBe(9);
    expect(after.fit_score).toBeGreaterThan(0);
    expect(auditActions(ctx.db)).toContain('application.rescored');
  });

  it('does NOT re-score an application that was already decided', async () => {
    const roleId = await seedLiveRole(ctx.app);
    const { appId, candidateId: candId } = insertLegacyIncompleteApplication(
      ctx.db,
      roleId,
      'decided@example.com',
      'Decided D',
    );

    // HR rejects the placeholder application BEFORE the candidate builds a profile.
    await request(ctx.app)
      .patch(`${BASE}/applications/${appId}`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ status: 'rejected' });

    // Candidate then completes + goes live.
    await request(ctx.app)
      .post(`${BASE}/candidates`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ consent: true });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/1`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ firstName: 'Decided', email: 'decided@example.com' });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/2`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ city: 'Bangalore', notice: 'immediate', workModes: ['on_site'] });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/3`)
      .set('Authorization', authHeader('candidate', candId))
      .send({
        tracks: ['artpark'],
        categories: ['Robotics'],
        jobTypes: ['full_time'],
        experience: '4-6',
      });
    await request(ctx.app)
      .patch(`${BASE}/candidates/me/steps/5`)
      .set('Authorization', authHeader('candidate', candId))
      .send({ orgMatrix: { nonprofit: 'pref' }, compPhilosophy: 'mission', expectedCtc: 20 });
    await request(ctx.app)
      .post(`${BASE}/candidates/me/go-live`)
      .set('Authorization', authHeader('candidate', candId));

    // The decided (rejected) application keeps its frozen placeholder — not re-scored.
    const after = ctx.db
      .prepare('SELECT fit_breakdown_json, status FROM applications WHERE id = ?')
      .get(appId) as { fit_breakdown_json: string; status: string };
    expect(after.status).toBe('rejected');
    const fit = JSON.parse(after.fit_breakdown_json) as { profileIncomplete?: boolean };
    expect(fit.profileIncomplete).toBe(true);
  });
});
