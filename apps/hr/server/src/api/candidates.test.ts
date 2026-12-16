/**
 * Candidate profile API tests (task 1.A.3). Exercises the real middleware stack via supertest:
 * draft create, per-step autosave, self read, and go-live, plus the RBAC/validation/self-scoping
 * failure paths. Invariants asserted: #7 (every state change audits), #8 (RBAC server-side — HR
 * lacks `manage_own_profile` → 403; unauthenticated → 401; `/me` is always the token subject, so a
 * candidate can never reach another's row), #10 (zod-validated, strict per-step bodies).
 */
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { rm } from 'node:fs/promises';
import type { Express } from 'express';
import type { CandidateProfile } from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import {
  makePdfBuffer,
  makeDocxBuffer,
  PDF_MIME,
  DOCX_MIME,
} from '../test-support/resume-fixtures.js';
import type { Db } from '../db/index.js';
import type { ParsedResumeResult } from '@artpark/shared-types';

const BASE = '/api/v1';
const CID = 'c_priya';
const CAND = () => authHeader('candidate', CID);
const OTHER = () => authHeader('candidate', 'c_other');
const HR = () => authHeader('hr', 'hr_1');

function auditActions(db: Db): string[] {
  return (db.prepare('SELECT action FROM audit_log ORDER BY id').all() as { action: string }[]).map(
    (r) => r.action,
  );
}

/** POST a valid draft (consent) so the row has a started profile. */
async function startDraft(app: Express) {
  return request(app)
    .post(`${BASE}/candidates`)
    .set('Authorization', CAND())
    .send({ consent: true, firstName: 'Priya', lastName: 'Sharma' });
}

/** Walk every required step so go-live can succeed. */
async function fillWizard(app: Express): Promise<void> {
  await startDraft(app);
  const patch = (step: number, data: Record<string, unknown>) =>
    request(app)
      .patch(`${BASE}/candidates/me/steps/${step}`)
      .set('Authorization', CAND())
      .send(data);
  await patch(1, { searchStatus: 'active' });
  await patch(2, { city: 'Bangalore', notice: '30', workModes: ['on_site'] });
  await patch(3, {
    tracks: ['startup'],
    categories: ['Engineering'],
    jobTypes: ['full_time'],
    experience: '4-6',
  });
  await patch(5, {
    orgMatrix: { nonprofit: 'pref' },
    compPhilosophy: 'mission',
    expectedCtc: 30,
  });
}

describe('candidates API', () => {
  let ctx: TestContext;
  let app: Express;
  let db: Db;

  // The project-upload tests write real files under server/storage/projects/<CID>; clean up after.
  afterAll(async () => {
    await rm(new URL('../../storage/projects/' + CID, import.meta.url), {
      recursive: true,
      force: true,
    }).catch(() => {});
  });

  beforeEach(() => {
    ctx = makeTestContext();
    app = ctx.app;
    db = ctx.db;
    // First sign-in mints a shell before the wizard; mirror that so `/me` has a row for the subject.
    db.prepare(
      `INSERT INTO candidates (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
       VALUES (@id, @email, 'draft', 0, '{"id":"${CID}","status":"draft"}', '[]', '[]', @now, @now)`,
    ).run({ id: CID, email: 'priya@example.artpark.in', now: '2026-01-01T00:00:00.000Z' });
  });

  describe('POST /candidates (start draft)', () => {
    it('records consent and returns 201 draft', async () => {
      const res = await startDraft(app);
      expect(res.status).toBe(201);
      const p = body<CandidateProfile>(res);
      expect(p.consent).toBe(true);
      expect(p.status).toBe('draft');
      expect(p.firstName).toBe('Priya');
      expect(auditActions(db)).toContain('candidate.draft_started');
    });

    it('400s when consent is false', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates`)
        .set('Authorization', CAND())
        .send({ consent: false });
      expect(res.status).toBe(400);
      expect(body<ErrorBody>(res).error.code).toBe('CONSENT_REQUIRED');
    });

    it('400s on an unknown field (strict body)', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates`)
        .set('Authorization', CAND())
        .send({ consent: true, nickname: 'P' });
      expect(res.status).toBe(400);
    });

    it('409s when consent was already captured', async () => {
      await startDraft(app);
      const res = await startDraft(app);
      expect(res.status).toBe(409);
      expect(body<ErrorBody>(res).error.code).toBe('PROFILE_EXISTS');
    });

    it('401s without a token', async () => {
      const res = await request(app).post(`${BASE}/candidates`).send({ consent: true });
      expect(res.status).toBe(401);
    });

    it('403s for HR (lacks manage_own_profile) and audits the denial', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates`)
        .set('Authorization', HR())
        .send({ consent: true });
      expect(res.status).toBe(403);
      expect(auditActions(db)).toContain('access_denied');
    });
  });

  describe('GET /candidates/me', () => {
    it('returns the caller own profile', async () => {
      await startDraft(app);
      const res = await request(app).get(`${BASE}/candidates/me`).set('Authorization', CAND());
      expect(res.status).toBe(200);
      expect(body<CandidateProfile>(res).id).toBe(CID);
    });

    it('404s when the caller has no row (a different candidate subject)', async () => {
      const res = await request(app).get(`${BASE}/candidates/me`).set('Authorization', OTHER());
      expect(res.status).toBe(404);
    });

    it('401s without a token', async () => {
      const res = await request(app).get(`${BASE}/candidates/me`);
      expect(res.status).toBe(401);
    });
  });

  describe('PATCH /candidates/me/steps/:step', () => {
    beforeEach(async () => {
      await startDraft(app);
    });

    it('saves a step and returns the merged profile', async () => {
      const res = await request(app)
        .patch(`${BASE}/candidates/me/steps/2`)
        .set('Authorization', CAND())
        .send({ city: 'Bangalore', notice: '30' });
      expect(res.status).toBe(200);
      const p = body<CandidateProfile>(res);
      expect(p.city).toBe('Bangalore');
      expect(auditActions(db)).toContain('candidate.step_saved');
    });

    it('400s a field that does not belong to the step (strict per-step body)', async () => {
      // `tagline` is a step-6 field; sending it to step 2 is rejected.
      const res = await request(app)
        .patch(`${BASE}/candidates/me/steps/2`)
        .set('Authorization', CAND())
        .send({ tagline: 'nope' });
      expect(res.status).toBe(400);
    });

    it('400s an invalid enum value', async () => {
      const res = await request(app)
        .patch(`${BASE}/candidates/me/steps/1`)
        .set('Authorization', CAND())
        .send({ searchStatus: 'invalid' });
      expect(res.status).toBe(400);
    });

    it('400s an out-of-range step', async () => {
      const res = await request(app)
        .patch(`${BASE}/candidates/me/steps/9`)
        .set('Authorization', CAND())
        .send({ city: 'x' });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /candidates/me/go-live', () => {
    it('goes live from a complete profile', async () => {
      await fillWizard(app);
      const res = await request(app)
        .post(`${BASE}/candidates/me/go-live`)
        .set('Authorization', CAND());
      expect(res.status).toBe(200);
      const p = body<CandidateProfile>(res);
      expect(p.status).toBe('live');
      expect(p.profileVersion).toBe(1);
      expect(p.jobFamilies?.length).toBeGreaterThan(0);
      expect(typeof p.cultureFit).toBe('number');
      expect(auditActions(db)).toContain('candidate.went_live');
    });

    it('422s an incomplete profile', async () => {
      await startDraft(app);
      const res = await request(app)
        .post(`${BASE}/candidates/me/go-live`)
        .set('Authorization', CAND());
      expect(res.status).toBe(422);
      expect(body<ErrorBody>(res).error.code).toBe('PROFILE_INCOMPLETE');
    });

    it('401s without a token', async () => {
      const res = await request(app).post(`${BASE}/candidates/me/go-live`);
      expect(res.status).toBe(401);
    });
  });

  // ── PRE.3 résumé parse. No LLM key in the test env → NullLlmClient, so the parse honestly reports
  //    `source: 'unparsed'` (reason `no_key`) with EMPTY sections — NEVER canned mock data (the honesty
  //    fix). The LLM-success path is covered by the injected-client unit tests. Invariant #4: nothing
  //    is persisted. ──
  describe('POST /candidates/me/resume/parse (file)', () => {
    it('uploaded PDF, no LLM key → 200 source=unparsed (empty, honest), audits, saves nothing', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', CAND())
        .attach('file', makePdfBuffer(), { filename: 'cv.pdf', contentType: PDF_MIME });
      expect(res.status).toBe(200);
      const r = body<ParsedResumeResult>(res);
      expect(r.source).toBe('unparsed');
      expect(r).toMatchObject({ reason: 'no_key' });
      // No fabricated data — empty sections.
      expect(r.parsed.skills).toEqual([]);
      expect(r.parsed.experience).toEqual([]);
      expect(auditActions(db)).toContain('resume.parsed');
      // Invariant #4: the profile row is untouched.
      const row = db.prepare('SELECT profile_json FROM candidates WHERE id = ?').get(CID) as {
        profile_json: string;
      };
      expect(row.profile_json).not.toContain('Python');
    });

    it('uploaded DOCX, no key → 200 source=unparsed (empty)', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', CAND())
        .attach('file', await makeDocxBuffer(), { filename: 'cv.docx', contentType: DOCX_MIME });
      expect(res.status).toBe(200);
      const r = body<ParsedResumeResult>(res);
      expect(r.source).toBe('unparsed');
      expect(r.parsed.links).toEqual([]);
    });

    it('415s an unsupported file type (e.g. an image)', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', CAND())
        .attach('file', Buffer.from('GIF89a'), { filename: 'x.gif', contentType: 'image/gif' });
      expect(res.status).toBe(415);
      expect(body<ErrorBody>(res).error.code).toBe('UNSUPPORTED_FILE_TYPE');
    });

    it('413s a file over 5MB', async () => {
      const big = Buffer.concat([makePdfBuffer(), Buffer.alloc(5 * 1024 * 1024 + 1)]);
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', CAND())
        .attach('file', big, { filename: 'big.pdf', contentType: PDF_MIME });
      expect(res.status).toBe(413);
      expect(body<ErrorBody>(res).error.code).toBe('FILE_TOO_LARGE');
    });

    it('422s a PDF with no extractable text', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', CAND())
        .attach('file', Buffer.from('not a real pdf'), {
          filename: 'x.pdf',
          contentType: PDF_MIME,
        });
      expect(res.status).toBe(422);
    });

    it('403s HR (lacks manage_own_profile) and 401s without a token', async () => {
      const hr = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .set('Authorization', HR())
        .attach('file', makePdfBuffer(), { filename: 'cv.pdf', contentType: PDF_MIME });
      expect(hr.status).toBe(403);
      const anon = await request(app)
        .post(`${BASE}/candidates/me/resume/parse`)
        .attach('file', makePdfBuffer(), { filename: 'cv.pdf', contentType: PDF_MIME });
      expect(anon.status).toBe(401);
    });
  });

  describe('POST /candidates/me/resume/parse-text (pasted text)', () => {
    it('pasted text, no key → 200 source=unparsed (honest, empty), audits, saves nothing', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse-text`)
        .set('Authorization', CAND())
        .send({ text: 'Priya Sharma, ML Engineer at Acme. Skills: Python, ROS2. IIT Bombay.' });
      expect(res.status).toBe(200);
      const r = body<ParsedResumeResult>(res);
      expect(r.source).toBe('unparsed');
      expect(r.parsed.skills).toEqual([]);
      expect(auditActions(db)).toContain('resume.parsed');
    });

    it('422s text that is too short (< 30 chars)', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse-text`)
        .set('Authorization', CAND())
        .send({ text: 'too short' });
      expect(res.status).toBe(400); // zod min(30) → VALIDATION_ERROR
      expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
    });

    it('401s without a token', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/resume/parse-text`)
        .send({ text: 'Priya Sharma, ML Engineer at Acme. Skills: Python.' });
      expect(res.status).toBe(401);
    });
  });

  // ── PRE.6 project file upload + fetch. Files are stored server-side; the profile record is updated
  //    separately by the step-6 PATCH (this endpoint only stores + returns metadata). ──
  describe('project files (upload + fetch)', () => {
    it('uploads a PDF → 201 ProjectFile, audits; owner can fetch it back', async () => {
      const up = await request(app)
        .post(`${BASE}/candidates/me/projects/upload`)
        .set('Authorization', CAND())
        .attach('file', Buffer.from('%PDF-1.4 project'), {
          filename: 'demo.pdf',
          contentType: 'application/pdf',
        });
      expect(up.status).toBe(201);
      const stored = body<{ id: string; filename: string; url: string }>(up);
      expect(stored.id).toMatch(/\.pdf$/);
      expect(stored.filename).toBe('demo.pdf');
      expect(auditActions(db)).toContain('project.uploaded');

      // Owner fetches the bytes back.
      const get = await request(app)
        .get(`${BASE}/candidates/${CID}/projects/${stored.id}`)
        .set('Authorization', CAND());
      expect(get.status).toBe(200);
      expect(get.headers['content-type']).toContain('application/pdf');
    });

    it('415s an unsupported type (e.g. an .exe)', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/projects/upload`)
        .set('Authorization', CAND())
        .attach('file', Buffer.from('MZ'), {
          filename: 'x.exe',
          contentType: 'application/x-msdownload',
        });
      expect(res.status).toBe(415);
      expect(body<ErrorBody>(res).error.code).toBe('UNSUPPORTED_FILE_TYPE');
    });

    it('413s a file over 10MB', async () => {
      const big = Buffer.alloc(10 * 1024 * 1024 + 1);
      const res = await request(app)
        .post(`${BASE}/candidates/me/projects/upload`)
        .set('Authorization', CAND())
        .attach('file', big, { filename: 'big.zip', contentType: 'application/zip' });
      expect(res.status).toBe(413);
      expect(body<ErrorBody>(res).error.code).toBe('FILE_TOO_LARGE');
    });

    it('HR (view_pool) can fetch a candidate’s project file; a stranger gets 404', async () => {
      const up = await request(app)
        .post(`${BASE}/candidates/me/projects/upload`)
        .set('Authorization', CAND())
        .attach('file', Buffer.from('img'), { filename: 'p.png', contentType: 'image/png' });
      const id = body<{ id: string }>(up).id;

      const hr = await request(app)
        .get(`${BASE}/candidates/${CID}/projects/${id}`)
        .set('Authorization', HR());
      expect(hr.status).toBe(200);

      // A different candidate (no view_pool, not the owner) is denied — 404, never confirms existence.
      const stranger = await request(app)
        .get(`${BASE}/candidates/${CID}/projects/${id}`)
        .set('Authorization', OTHER());
      expect(stranger.status).toBe(404);
    });

    it('upload 401s without a token', async () => {
      const res = await request(app)
        .post(`${BASE}/candidates/me/projects/upload`)
        .attach('file', Buffer.from('x'), { filename: 'p.pdf', contentType: 'application/pdf' });
      expect(res.status).toBe(401);
    });
  });
});
