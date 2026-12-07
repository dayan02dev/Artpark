import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validate } from './validate.js';
import { errorHandler } from './error-middleware.js';
import { body, type ErrorBody } from '../test-support/harness.js';

function appWithValidation(): express.Express {
  const app = express();
  app.use(express.json());
  app.post(
    '/echo',
    validate({ body: z.object({ name: z.string().min(1), age: z.coerce.number().int() }) }),
    (req, res) => {
      res.status(200).json(req.body);
    },
  );
  // params + query, incl. the coerce path that proves the in-place query mutation lands.
  app.get(
    '/roles/:id',
    validate({
      params: z.object({ id: z.string().regex(/^r\d+$/) }),
      query: z.object({
        page: z.coerce.number().int().min(1).default(1),
        q: z.string().optional(),
      }),
    }),
    (req, res) => {
      res.status(200).json({
        id: req.params['id'],
        page: req.query['page'],
        typeofPage: typeof req.query['page'],
      });
    },
  );
  app.use(errorHandler);
  return app;
}

describe('validate middleware', () => {
  it('passes and coerces a valid body', async () => {
    const res = await request(appWithValidation()).post('/echo').send({ name: 'Priya', age: '4' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: 'Priya', age: 4 }); // age coerced string→number
  });

  it('rejects an invalid body with a 400 VALIDATION_ERROR envelope', async () => {
    const res = await request(appWithValidation()).post('/echo').send({ age: 'nope' });
    expect(res.status).toBe(400);
    const b = body<ErrorBody>(res);
    expect(b.error.code).toBe('VALIDATION_ERROR');
    expect(b.error.message).toMatch(/name/); // mentions the failing field
  });

  it('validates params and coerces/defaults query IN PLACE (req.query is a read-only getter)', async () => {
    const res = await request(appWithValidation()).get('/roles/r12?page=3');
    expect(res.status).toBe(200);
    // page coerced string→number AND the mutation is visible on req.query in the handler.
    expect(res.body).toEqual({ id: 'r12', page: 3, typeofPage: 'number' });
  });

  it('applies query defaults when the param is absent (default lands on req.query)', async () => {
    const res = await request(appWithValidation()).get('/roles/r12');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, typeofPage: 'number' });
  });

  it('rejects invalid params with a 400 VALIDATION_ERROR naming the field', async () => {
    const res = await request(appWithValidation()).get('/roles/not-an-id');
    expect(res.status).toBe(400);
    const b = body<ErrorBody>(res);
    expect(b.error.code).toBe('VALIDATION_ERROR');
    expect(b.error.message).toMatch(/id/);
  });

  it('rejects an invalid query value with a 400 VALIDATION_ERROR', async () => {
    const res = await request(appWithValidation()).get('/roles/r12?page=0'); // min(1) fails
    expect(res.status).toBe(400);
    expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
  });
});
