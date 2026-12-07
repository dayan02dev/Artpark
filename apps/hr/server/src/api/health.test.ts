import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  body,
  makeTestContext,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';

describe('GET /api/v1/health', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('returns 200 with { status, version } and no auth required', async () => {
    const res = await request(ctx.app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: 'v1' });
  });

  it('returns the 404 envelope for an unknown route', async () => {
    const res = await request(ctx.app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    const b = body<ErrorBody>(res);
    expect(b.error.code).toBe('NOT_FOUND');
    expect(typeof b.error.message).toBe('string');
  });
});
