import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { errorHandler } from '../http/error-middleware.js';
import { authenticate, optionalAuth } from './authenticate.js';
import { body, tokenFor, type ErrorBody } from '../test-support/harness.js';

function guardedApp(db: Db): express.Express {
  const app = express();
  app.locals.db = db;
  app.get('/whoami', authenticate, (req, res) => {
    res.status(200).json({
      persona: req.principal?.persona,
      capabilities: req.principal?.capabilities,
      userId: req.principal?.userId,
      candidateId: req.principal?.candidateId,
    });
  });
  app.use(errorHandler);
  return app;
}

/** Public-style route: attaches a principal if a token is present, but never rejects its absence. */
function optionalAuthApp(db: Db): express.Express {
  const app = express();
  app.locals.db = db;
  app.get('/public', optionalAuth, (req, res) => {
    res
      .status(200)
      .json({ signedIn: Boolean(req.principal), persona: req.principal?.persona ?? null });
  });
  app.use(errorHandler);
  return app;
}

describe('authenticate middleware', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
  });
  afterEach(() => {
    db.close();
  });

  it('401s when no token is present', async () => {
    const res = await request(guardedApp(db)).get('/whoami');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
  });

  it('401s on a malformed / unverifiable token', async () => {
    const res = await request(guardedApp(db))
      .get('/whoami')
      .set('Authorization', 'Bearer not.a.jwt');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
  });

  it('401s when the Authorization header is present but not a Bearer scheme', async () => {
    const res = await request(guardedApp(db)).get('/whoami').set('Authorization', 'Basic abc123');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
  });

  it('attaches an HR principal to req.principal.userId (staff id slot)', async () => {
    const res = await request(guardedApp(db))
      .get('/whoami')
      .set('Authorization', `Bearer ${tokenFor('hr', 'u_hr1')}`);
    expect(res.status).toBe(200);
    const b = body<{
      persona: string;
      capabilities: string[];
      userId?: string;
      candidateId?: string;
    }>(res);
    expect(b.persona).toBe('hr');
    expect(b.capabilities).toContain('publish_website'); // CS3: HR publishes (no longer authors)
    expect(b.userId).toBe('u_hr1');
    expect(b.candidateId).toBeUndefined();
  });

  it('maps a candidate token to req.principal.candidateId (not userId)', async () => {
    const res = await request(guardedApp(db))
      .get('/whoami')
      .set('Authorization', `Bearer ${tokenFor('candidate', 'c01')}`);
    expect(res.status).toBe(200);
    const b = body<{ persona: string; userId?: string; candidateId?: string }>(res);
    expect(b.persona).toBe('candidate');
    expect(b.candidateId).toBe('c01');
    expect(b.userId).toBeUndefined();
  });
});

describe('optionalAuth middleware', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
  });
  afterEach(() => {
    db.close();
  });

  it('serves the route WITHOUT a token (no principal, 200 — public access preserved)', async () => {
    const res = await request(optionalAuthApp(db)).get('/public');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signedIn: false, persona: null });
  });

  it('attaches a principal when a valid token IS present', async () => {
    const res = await request(optionalAuthApp(db))
      .get('/public')
      .set('Authorization', `Bearer ${tokenFor('candidate', 'c01')}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signedIn: true, persona: 'candidate' });
  });

  it('does NOT reject (still 200) when an INVALID token is present — just no principal', async () => {
    const res = await request(optionalAuthApp(db))
      .get('/public')
      .set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signedIn: false, persona: null });
  });
});
