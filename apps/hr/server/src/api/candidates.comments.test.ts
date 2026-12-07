/**
 * HR candidate-comments API tests (contract 1.14.0) — the internal staff "feedback" feature.
 * Exercises the real middleware stack via supertest against an in-memory DB:
 *   • POST creates a comment attributed to the authenticated staff user (author from principal, not body)
 *   • GET lists a candidate's comments newest-first with the `canDelete` flag per caller
 *   • DELETE is AUTHOR-ONLY (403 for another staff user), unknown ids → 404, success → 204
 *   • hide-from is enforced (a candidate hidden from the caller's org → 404, invariant #6)
 *   • RBAC: 401 without a token, 403 for a candidate, 403 for finance (no comment_candidate)
 *   • validation: an empty body → 400
 *   • an audit row is written on create + delete (invariant #7)
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CandidateComment } from '@artpark/shared-types';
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

interface CommentsPage {
  items: CandidateComment[];
  total: number;
}

/** Seed a LIVE candidate (comments target any visible candidate, incl. cohort applicants). */
function seedCandidate(db: Db, id: string): string {
  const now = '2026-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO candidates
       (id, email, status, consent, search_status, profile_version,
        profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 'active', 1, @profile_json, '[]', '[]', @now, @now)`,
  ).run({
    id,
    email: `${id}@example.com`,
    profile_json: JSON.stringify({ id, status: 'live', firstName: 'Test', lastName: id }),
    now,
  });
  return id;
}

function auditCount(db: Db, action: string, entityId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND entity_id = ?`)
    .get(action, entityId) as { n: number };
  return row.n;
}

describe('candidate comments (staff)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    // Two HR staff (distinct authors) + a finance user (no comment_candidate).
    seedUser(ctx.db, { id: 'hr_1', email: 'hr1@artpark.in', persona: 'hr' });
    seedUser(ctx.db, { id: 'hr_2', email: 'hr2@artpark.in', persona: 'hr' });
    seedUser(ctx.db, { id: 'fin_1', email: 'fin@artpark.in', persona: 'finance' });
    ctx.db
      .prepare(
        `UPDATE users SET org = ?, name = 'Alice Reviewer', avatar_initials = 'AR', avatar_color = '#3213b7' WHERE id = 'hr_1'`,
      )
      .run(HR_ORG);
    ctx.db
      .prepare(`UPDATE users SET org = ?, name = 'Bob Interviewer' WHERE id = 'hr_2'`)
      .run(HR_ORG);
    ctx.db.prepare(`UPDATE users SET org = ? WHERE id = 'fin_1'`).run(HR_ORG);
    seedCandidate(ctx.db, 'c_1');
  });
  afterEach(() => {
    ctx.db.close();
  });

  const post = (cid: string, bodyText: string, sub = 'hr_1') =>
    request(ctx.app)
      .post(`${BASE}/candidates/${cid}/comments`)
      .set('Authorization', authHeader('hr', sub))
      .send({ body: bodyText });

  const list = (cid: string, sub = 'hr_1') =>
    request(ctx.app)
      .get(`${BASE}/candidates/${cid}/comments`)
      .set('Authorization', authHeader('hr', sub));

  const del = (cid: string, commentId: string, sub = 'hr_1') =>
    request(ctx.app)
      .delete(`${BASE}/candidates/${cid}/comments/${commentId}`)
      .set('Authorization', authHeader('hr', sub));

  it('POST creates a comment attributed to the authenticated staff user + audits it', async () => {
    const res = await post('c_1', 'Strong hardware background, follow up on SLAM.');
    expect(res.status).toBe(201);
    const c = body<CandidateComment>(res);
    expect(c.candidateId).toBe('c_1');
    expect(c.body).toBe('Strong hardware background, follow up on SLAM.');
    // Author comes from the users row (denormalized), NOT the request body.
    expect(c.authorId).toBe('hr_1');
    expect(c.authorName).toBe('Alice Reviewer');
    expect(c.authorInitials).toBe('AR');
    expect(c.authorColor).toBe('#3213b7');
    expect(c.canDelete).toBe(true); // the caller is the author
    expect(auditCount(ctx.db, 'candidate.comment_created', 'c_1')).toBe(1);
  });

  it('GET lists comments newest-first with a per-caller canDelete flag', async () => {
    await post('c_1', 'first', 'hr_1');
    await post('c_1', 'second', 'hr_2');

    // hr_1 sees both; canDelete true only on their own ("first").
    const page = body<CommentsPage>(await list('c_1', 'hr_1'));
    expect(page.total).toBe(2);
    expect(page.items.map((c) => c.body)).toEqual(['second', 'first']); // newest first
    const byBody = Object.fromEntries(page.items.map((c) => [c.body, c]));
    expect(byBody['first']!.canDelete).toBe(true);
    expect(byBody['second']!.canDelete).toBe(false);

    // hr_2 sees the inverse.
    const page2 = body<CommentsPage>(await list('c_1', 'hr_2'));
    const byBody2 = Object.fromEntries(page2.items.map((c) => [c.body, c]));
    expect(byBody2['second']!.canDelete).toBe(true);
    expect(byBody2['first']!.canDelete).toBe(false);
  });

  it("DELETE removes the author's own comment (204) + audits it", async () => {
    const created = body<CandidateComment>(await post('c_1', 'to be removed', 'hr_1'));
    const res = await del('c_1', created.id, 'hr_1');
    expect(res.status).toBe(204);
    expect(body<CommentsPage>(await list('c_1')).total).toBe(0);
    expect(auditCount(ctx.db, 'candidate.comment_deleted', 'c_1')).toBe(1);
  });

  it('DELETE by a non-author is 403 (author-only) and leaves the comment intact', async () => {
    const created = body<CandidateComment>(await post('c_1', 'hr_1 owns this', 'hr_1'));
    const res = await del('c_1', created.id, 'hr_2');
    expect(res.status).toBe(403);
    expect(body<CommentsPage>(await list('c_1')).total).toBe(1);
  });

  it('404s for an unknown comment id and an unknown candidate id', async () => {
    expect((await del('c_1', 'cmt_nope', 'hr_1')).status).toBe(404);
    expect((await list('c_unknown')).status).toBe(404);
    expect((await post('c_unknown', 'x')).status).toBe(404);
  });

  it('enforces hide-from: commenting on a candidate hidden from the org → 404 (invariant #6)', async () => {
    seedCandidate(ctx.db, 'c_hidden');
    ctx.db
      .prepare(`INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES (?, ?)`)
      .run('c_hidden', HR_ORG);
    expect((await post('c_hidden', 'should not land')).status).toBe(404);
    expect((await list('c_hidden')).status).toBe(404);
  });

  it('validation: an empty comment body is a 400', async () => {
    const res = await post('c_1', '   ');
    expect(res.status).toBe(400);
    expect(body<ErrorBody>(res).error).toBeDefined();
  });

  it('stores + returns an interview scorecard (five 1–5 ratings) alongside the note', async () => {
    const ratings = { roleFit: 5, skills: 4, communication: 3, collaboration: 4, motivation: 5 };
    const res = await request(ctx.app)
      .post(`${BASE}/candidates/c_1/comments`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .send({ body: 'Great interview — strong on systems.', ratings });
    expect(res.status).toBe(201);
    expect(body<CandidateComment>(res).ratings).toEqual(ratings);
    // …and it round-trips on the list read.
    const page = body<CommentsPage>(await list('c_1'));
    expect(page.items[0]!.ratings).toEqual(ratings);
  });

  it('a plain note (no ratings) has ratings = null', async () => {
    await post('c_1', 'Just a quick note.');
    expect(body<CommentsPage>(await list('c_1')).items[0]!.ratings).toBeNull();
  });

  it('rejects an out-of-range or incomplete scorecard with 400', async () => {
    const bad = (ratings: unknown) =>
      request(ctx.app)
        .post(`${BASE}/candidates/c_1/comments`)
        .set('Authorization', authHeader('hr', 'hr_1'))
        .send({ body: 'x', ratings });
    // score above 5
    expect(
      (await bad({ roleFit: 6, skills: 4, communication: 3, collaboration: 4, motivation: 5 }))
        .status,
    ).toBe(400);
    // score below 1
    expect(
      (await bad({ roleFit: 0, skills: 4, communication: 3, collaboration: 4, motivation: 5 }))
        .status,
    ).toBe(400);
    // missing a parameter
    expect((await bad({ roleFit: 4, skills: 4, communication: 3, collaboration: 4 })).status).toBe(
      400,
    );
  });

  it('RBAC: 401 without a token, 403 for a candidate, 403 for finance (no comment_candidate)', async () => {
    expect((await request(ctx.app).get(`${BASE}/candidates/c_1/comments`)).status).toBe(401);
    const asCand = await request(ctx.app)
      .get(`${BASE}/candidates/c_1/comments`)
      .set('Authorization', authHeader('candidate', 'c_x'));
    expect(asCand.status).toBe(403);
    const asFin = await request(ctx.app)
      .post(`${BASE}/candidates/c_1/comments`)
      .set('Authorization', authHeader('finance', 'fin_1'))
      .send({ body: 'finance cannot comment' });
    expect(asFin.status).toBe(403);
  });
});
