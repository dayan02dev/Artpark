/**
 * Production guard for the dev-only ops surface. `GET /ops/outbox` exposes OTP codes + email bodies,
 * so it MUST NOT be reachable when NODE_ENV=production (contract's `x-env: dev-only`). The route
 * reads `config.isProduction` at request time, so we mock the config module to production for this
 * whole file. It lives in its own file because vi.mock is file-scoped — mocking production in the
 * main auth suite would poison every other test's environment.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config.js', async (orig) => {
  const actual = await orig<typeof import('../config.js')>();
  return { config: { ...actual.config, NODE_ENV: 'production', isProduction: true } };
});

const BASE = '/api/v1';

describe('GET /ops/outbox in production (dev-only guard)', () => {
  let ctx: { db: import('../db/index.js').Db; app: import('express').Express };

  beforeEach(async () => {
    // Import the harness AFTER the mock is registered so the app wires up the mocked config.
    const { makeTestContext } = await import('../test-support/harness.js');
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
    vi.resetModules();
  });

  it('returns 404 NOT_FOUND (no outbox content leaks in production)', async () => {
    // Seed an outbox row directly so we prove the 404 is the guard, not an empty table.
    const { insertOutbox } = await import('../repositories/outbox.repo.js');
    insertOutbox(ctx.db, {
      toEmail: 'leak@example.com',
      subject: 'secret',
      body: 'code 424242',
      kind: 'otp',
    });

    const res = await request(ctx.app).get(`${BASE}/ops/outbox`);
    expect(res.status).toBe(404);
    expect((res.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    // The response must not carry the outbox payload.
    expect(JSON.stringify(res.body)).not.toContain('424242');
    expect(JSON.stringify(res.body)).not.toContain('leak@example.com');
  });

  it('GET /ops/dev/latest-otp is 404 in production (no code leaks via the dev seam)', async () => {
    const { insertOutbox } = await import('../repositories/outbox.repo.js');
    insertOutbox(ctx.db, {
      toEmail: 'leak@example.com',
      subject: 'Your ARTPARK sign-in code',
      body: 'Your one-time sign-in code is 424242.',
      kind: 'otp',
    });

    const res = await request(ctx.app)
      .get(`${BASE}/ops/dev/latest-otp`)
      .query({ email: 'leak@example.com' });
    expect(res.status).toBe(404);
    expect((res.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    // The plaintext code must not leak in the production 404 response.
    expect(JSON.stringify(res.body)).not.toContain('424242');
  });

  it('POST /ops/dev/redrive-ai-scoring is 404 in production (ops mutation surface is dev-only)', async () => {
    const res = await request(ctx.app).post(`${BASE}/ops/dev/redrive-ai-scoring`).send({});
    expect(res.status).toBe(404);
    expect((res.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });
});
