import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from './errors.js';
import { asyncHandler, errorHandler, notFoundHandler } from './error-middleware.js';
import { body, type ErrorBody } from '../test-support/harness.js';

/** Build a throwaway app whose one route runs `handler`, wired to the real error middleware. */
function appThatThrows(handler: express.RequestHandler): express.Express {
  const app = express();
  app.use(express.json());
  app.get('/boom', handler);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('error envelope', () => {
  it('renders an ApiError with its status + { error: { code, message } }', async () => {
    const app = appThatThrows(() => {
      throw ApiError.conflict('Already applied', 'ALREADY_APPLIED');
    });
    const res = await request(app).get('/boom');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: 'ALREADY_APPLIED', message: 'Already applied' } });
  });

  it('maps a rejected async handler to the envelope via asyncHandler', async () => {
    const app = appThatThrows(
      asyncHandler(async () => {
        await Promise.resolve();
        throw ApiError.notFound('Nope', 'NOT_FOUND');
      }),
    );
    const res = await request(app).get('/boom');
    expect(res.status).toBe(404);
    expect(body<ErrorBody>(res).error.code).toBe('NOT_FOUND');
  });

  it('maps an unexpected throw to a 500 INTERNAL envelope without leaking a stack', async () => {
    const app = appThatThrows(() => {
      throw new Error('secret internal detail with stack');
    });
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(body<ErrorBody>(res).error.code).toBe('INTERNAL');
    // The response body never contains a stack trace.
    expect(JSON.stringify(res.body)).not.toMatch(/\bat \w/);
  });

  it('maps a raw ZodError that reaches the terminal handler to a 400 VALIDATION_ERROR envelope', async () => {
    // Defence in depth: a ZodError thrown outside validate() (e.g. a schema.parse in a handler)
    // still becomes the 400 validation envelope, not a 500.
    const app = appThatThrows(() => {
      z.object({ name: z.string() }).parse({ name: 123 });
    });
    const res = await request(app).get('/boom');
    expect(res.status).toBe(400);
    const b = body<ErrorBody>(res);
    expect(b.error.code).toBe('VALIDATION_ERROR');
    expect(b.error.message).toMatch(/name/);
  });

  it('the 404 handler renders the standard envelope for unmatched routes', async () => {
    const app = appThatThrows(() => {
      /* never hit */
    });
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(body<ErrorBody>(res).error.code).toBe('NOT_FOUND');
  });
});
