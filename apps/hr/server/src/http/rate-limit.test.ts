import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { rateLimit } from './rate-limit.js';
import { errorHandler } from './error-middleware.js';
import { body, type ErrorBody } from '../test-support/harness.js';

/** App with a rate-limited route driven by an injectable clock. */
function limitedApp(max: number, windowMs: number, clock: () => number) {
  const app = express();
  app.get('/ping', rateLimit({ windowMs, max, keyFn: () => 'fixed', now: clock }), (_req, res) =>
    res.status(200).json({ ok: true }),
  );
  app.use(errorHandler);
  return app;
}

describe('rateLimit middleware', () => {
  it('allows up to `max` requests then returns 429 with the envelope', async () => {
    const app = limitedApp(2, 1000, () => 1000);
    expect((await request(app).get('/ping')).status).toBe(200);
    expect((await request(app).get('/ping')).status).toBe(200);
    const blocked = await request(app).get('/ping');
    expect(blocked.status).toBe(429);
    expect(body<ErrorBody>(blocked).error.code).toBe('RATE_LIMITED');
  });

  it('resets after the window elapses (injected clock)', async () => {
    let t = 1000;
    const app = limitedApp(1, 1000, () => t);
    expect((await request(app).get('/ping')).status).toBe(200);
    expect((await request(app).get('/ping')).status).toBe(429); // within window
    t = 2500; // past the 1000ms window
    expect((await request(app).get('/ping')).status).toBe(200);
  });
});
