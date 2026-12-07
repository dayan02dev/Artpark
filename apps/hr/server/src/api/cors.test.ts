/**
 * CORS behaviour — the two SPAs (talent :5173, hiring :5174) call the API on :4000 cross-origin, so
 * the server MUST send Access-Control-Allow-Origin and answer preflight OPTIONS. Without this a real
 * browser blocks the request ("Failed to fetch") even though curl and supertest — which send no
 * Origin — succeed. These tests send an explicit Origin to lock the behaviour in.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestContext, type TestContext } from '../test-support/harness.js';

const HIRING_ORIGIN = 'http://localhost:5174';
const TALENT_ORIGIN = 'http://localhost:5173';

describe('CORS (cross-origin browser access)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('reflects the hiring dev origin on an actual request', async () => {
    const res = await request(ctx.app).get('/api/v1/health').set('Origin', HIRING_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(HIRING_ORIGIN);
  });

  it('reflects the talent dev origin on an actual request', async () => {
    const res = await request(ctx.app).get('/api/v1/health').set('Origin', TALENT_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(TALENT_ORIGIN);
  });

  it('answers the login preflight (OPTIONS) with allow-origin/methods/headers', async () => {
    const res = await request(ctx.app)
      .options('/api/v1/auth/hr/login')
      .set('Origin', HIRING_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');
    // A successful preflight is 2xx (cors uses 204 by default) and carries the ACAO header.
    expect(res.status).toBeLessThan(300);
    expect(res.headers['access-control-allow-origin']).toBe(HIRING_ORIGIN);
    expect(res.headers['access-control-allow-methods']).toMatch(/POST/);
    expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain('authorization');
  });

  it('does NOT reflect a disallowed origin', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/health')
      .set('Origin', 'http://evil.example.com');
    // The request still resolves (cors does not error), but the browser-critical ACAO header is
    // absent for an off-allowlist origin, so a browser would block it.
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
