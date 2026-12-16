/**
 * Dev-mode ops surface, in the default (non-production) environment: `GET /ops/outbox` lists the
 * mock mailer's messages newest-first in the contract shape and REDACTS (historic) OTP plaintext —
 * `kind:'otp'` rows come back with no `body`, so an unauthenticated reader can never scrape a code —
 * and the redrive recovery hatch works. The production 404 guards live in ops.production.test.ts
 * (vi.mock is file-scoped).
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OutboxMessage } from '@artpark/shared-types';
import { makeTestContext, body, type TestContext } from '../test-support/harness.js';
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

  describe('GET /ops/outbox (dev)', () => {
    it('lists messages newest-first with the contract shape', async () => {
      insertOutbox(ctx.db, {
        toEmail: 'old@example.com',
        subject: 'Application received',
        body: 'Thanks for applying.',
        kind: 'application_confirm',
      });
      ctx.db.prepare("UPDATE outbox SET created_at = '2000-01-01T00:00:00.000Z'").run();
      insertOutbox(ctx.db, {
        toEmail: 'new@example.com',
        subject: 'You have been shortlisted',
        body: 'Good news.',
        kind: 'shortlisted',
      });

      const res = await request(ctx.app).get(`${BASE}/ops/outbox`);
      expect(res.status).toBe(200);
      const msgs = body<OutboxMessage[]>(res);
      expect(msgs.map((m) => m.to)).toEqual(['new@example.com', 'old@example.com']);
      expect(msgs[0]).toMatchObject({
        to: 'new@example.com',
        subject: 'You have been shortlisted',
        kind: 'shortlisted',
        body: 'Good news.',
      });
      expect(msgs[0]?.id).toBeTruthy();
      expect(msgs[0]?.createdAt).toBeTruthy();
    });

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
