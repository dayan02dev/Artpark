/**
 * Dev-mode ops surface. Two guarantees, both in the default (non-production) environment:
 *   1. `GET /ops/outbox` REDACTS OTP plaintext — `kind:'otp'` rows come back with no `body`, so an
 *      unauthenticated reader can never scrape a live code from the listing.
 *   2. `GET /ops/dev/latest-otp?email=` returns the plaintext code (the SignIn dev hint's source),
 *      404s for an unknown email, and 400s on a malformed query.
 * The production 404 guards for both routes live in ops.production.test.ts (vi.mock is file-scoped).
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OutboxMessage } from '@artpark/shared-types';
import {
  makeTestContext,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import { insertOutbox } from '../repositories/outbox.repo.js';

const BASE = '/api/v1';

describe('dev ops surface', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  describe('GET /ops/outbox (dev) redacts OTP bodies', () => {
    it('omits the body of an OTP message but keeps status-email bodies', async () => {
      insertOutbox(ctx.db, {
        toEmail: 'otp@example.com',
        subject: 'Your ARTPARK sign-in code',
        body: 'Your one-time sign-in code is 654321. It expires in 10 minutes.',
        kind: 'otp',
      });
      insertOutbox(ctx.db, {
        toEmail: 'app@example.com',
        subject: 'Application received',
        body: 'Thanks for applying — we have your application.',
        kind: 'application_confirm',
      });

      const res = await request(ctx.app).get(`${BASE}/ops/outbox`);
      expect(res.status).toBe(200);
      const msgs = body<OutboxMessage[]>(res);

      const otp = msgs.find((m) => m.kind === 'otp');
      expect(otp).toBeDefined();
      expect(otp?.body).toBeUndefined();
      // The secret must not appear ANYWHERE in the serialized response.
      expect(JSON.stringify(res.body)).not.toContain('654321');

      // A non-secret status email keeps its body.
      const confirm = msgs.find((m) => m.kind === 'application_confirm');
      expect(confirm?.body).toContain('we have your application');
    });
  });

  describe('GET /ops/dev/latest-otp', () => {
    it('returns the plaintext code for the most recent OTP to an email (case-insensitive)', async () => {
      insertOutbox(ctx.db, {
        toEmail: 'user@example.com',
        subject: 'Your ARTPARK sign-in code',
        body: 'Your one-time sign-in code is 111111. It expires in 10 minutes.',
        kind: 'otp',
      });
      insertOutbox(ctx.db, {
        toEmail: 'user@example.com',
        subject: 'Your ARTPARK sign-in code',
        body: 'Your one-time sign-in code is 222222. It expires in 10 minutes.',
        kind: 'otp',
      });

      const res = await request(ctx.app)
        .get(`${BASE}/ops/dev/latest-otp`)
        .query({ email: 'USER@example.com' });
      expect(res.status).toBe(200);
      expect(body<{ code: string }>(res).code).toBe('222222');
    });

    it('reads the code the OTP request flow actually generated (end-to-end)', async () => {
      const reqRes = await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/request`)
        .send({ email: 'flow@example.com' });
      expect(reqRes.status).toBe(200);

      const otpRes = await request(ctx.app)
        .get(`${BASE}/ops/dev/latest-otp`)
        .query({ email: 'flow@example.com' });
      expect(otpRes.status).toBe(200);
      const code = body<{ code: string }>(otpRes).code;
      expect(code).toMatch(/^\d{6}$/);

      // And that code verifies → a real session (proves the SignIn dev-hint path works).
      const verify = await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'flow@example.com', code });
      expect(verify.status).toBe(200);
    });

    it('404s when no OTP exists for the email', async () => {
      const res = await request(ctx.app)
        .get(`${BASE}/ops/dev/latest-otp`)
        .query({ email: 'nobody@example.com' });
      expect(res.status).toBe(404);
      expect(body<ErrorBody>(res).error.code).toBe('NOT_FOUND');
    });

    it('400s on a malformed email query', async () => {
      const res = await request(ctx.app)
        .get(`${BASE}/ops/dev/latest-otp`)
        .query({ email: 'not-an-email' });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /ops/dev/redrive-ai-scoring (V3.4 ops recovery)', () => {
    /** Seed a role + candidate + a fit-v3 application stuck in the terminal `failed` state. */
    function seedFailedApp(id = 'app_failed'): void {
      ctx.db
        .prepare(
          `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
             created_at, updated_at)
           VALUES ('r_rd', 't', 'on_site', 'full_time', '3_6',
             'Systems, Hardware & Advanced Engineering', 'live', 't', 't')`,
        )
        .run();
      ctx.db
        .prepare(
          `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('c_rd', '{}', 't', 't')`,
        )
        .run();
      ctx.db
        .prepare(
          `INSERT INTO applications
             (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
              scoring_version, scoring_status, ai_scoring_attempts, created_at, updated_at)
           VALUES (@id, 'r_rd', 'c_rd', '{}', '{}', 42, 'fit-v3', 'failed', 5, 't', 't')`,
        )
        .run({ id });
    }

    function statusOf(id: string): string {
      return (
        ctx.db.prepare('SELECT scoring_status FROM applications WHERE id = ?').get(id) as {
          scoring_status: string;
        }
      ).scoring_status;
    }

    it('resets a specific failed application off the terminal state', async () => {
      seedFailedApp('app_failed');
      const res = await request(ctx.app)
        .post(`${BASE}/ops/dev/redrive-ai-scoring`)
        .send({ applicationId: 'app_failed' });
      expect(res.status).toBe(200);
      expect(body<{ reset: number }>(res).reset).toBe(1);
      // No LLM key in tests → the row is reset off 'failed' (it does not stay terminal).
      expect(statusOf('app_failed')).not.toBe('failed');
    });

    it('re-drives ALL failed rows when no applicationId is given', async () => {
      seedFailedApp('app_failed');
      const res = await request(ctx.app).post(`${BASE}/ops/dev/redrive-ai-scoring`).send({});
      expect(res.status).toBe(200);
      const b = body<{ reset: number; sweep: { attempted: number } }>(res);
      expect(b.reset).toBe(1);
      expect(b.sweep.attempted).toBeGreaterThanOrEqual(1);
    });

    it('400s on an unexpected body field (strict validation)', async () => {
      const res = await request(ctx.app)
        .post(`${BASE}/ops/dev/redrive-ai-scoring`)
        .send({ scoringStatus: 'complete' });
      expect(res.status).toBe(400);
    });
  });
});
