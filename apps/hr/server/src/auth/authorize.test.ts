import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { errorHandler } from '../http/error-middleware.js';
import { authenticate } from './authenticate.js';
import { requireCapability, requirePersonaEnabled } from './authorize.js';
import { body, tokenFor, type ErrorBody } from '../test-support/harness.js';

/** A validly-SIGNED token carrying a persona the CAN map does not recognise. */
function unknownPersonaToken(): string {
  return jwt.sign({ sub: 'x_root', persona: 'root' }, config.JWT_SECRET, { expiresIn: '2h' });
}

/** App with a staff-only route (persona-enabled + a capability) wired to the real guards. */
function guardedApp(db: Db): express.Express {
  const app = express();
  app.locals.db = db;
  app.post(
    '/roles',
    authenticate,
    requirePersonaEnabled,
    requireCapability('create_role'),
    (_req, res) => res.status(201).json({ ok: true }),
  );
  app.use(errorHandler);
  return app;
}

/** App whose guards run WITHOUT authenticate first — so req.principal is undefined. */
function unauthedGuardApp(db: Db): express.Express {
  const app = express();
  app.locals.db = db;
  app.post('/enabled-only', requirePersonaEnabled, (_req, res) =>
    res.status(200).json({ ok: true }),
  );
  app.post('/cap-only', requireCapability('create_role'), (_req, res) =>
    res.status(200).json({ ok: true }),
  );
  app.use(errorHandler);
  return app;
}

function auditRows(db: Db): {
  action: string;
  persona: string | null;
  entity_id: string | null;
  payload_json: string | null;
}[] {
  return db
    .prepare('SELECT action, persona, entity_id, payload_json FROM audit_log ORDER BY created_at')
    .all() as {
    action: string;
    persona: string | null;
    entity_id: string | null;
    payload_json: string | null;
  }[];
}

describe('CAN map authorization (invariant #8)', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
  });
  afterEach(() => {
    db.close();
  });

  it('lets an enabled persona with the capability through (hiring_manager → 201, no denial audit)', async () => {
    // The authoring route now gates on `create_role`, which the hiring manager holds (CS3).
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${tokenFor('hiring_manager', 'u_hm1')}`);
    expect(res.status).toBe(201);
    expect(auditRows(db).filter((r) => r.action === 'access_denied')).toHaveLength(0);
  });

  it('DENIES a disabled persona with 403 AND writes an access_denied audit row', async () => {
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${tokenFor('marketing', 'u_mkt1')}`);

    expect(res.status).toBe(403);
    expect(body<ErrorBody>(res).error.code).toBe('FORBIDDEN');

    const denials = auditRows(db).filter((r) => r.action === 'access_denied');
    expect(denials).toHaveLength(1);
    const row = denials[0]!;
    expect(row.persona).toBe('marketing');
    expect(row.entity_id).toContain('/roles');
    expect(JSON.parse(row.payload_json ?? '{}')).toMatchObject({ reason: 'persona_disabled' });
  });

  it('DENIES an enabled persona lacking the capability with 403 + audit (candidate → create_role)', async () => {
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${tokenFor('candidate', 'c_1')}`);

    expect(res.status).toBe(403);
    const denials = auditRows(db).filter((r) => r.action === 'access_denied');
    expect(denials).toHaveLength(1);
    expect(denials[0]!.persona).toBe('candidate');
    expect(JSON.parse(denials[0]!.payload_json ?? '{}')).toMatchObject({
      reason: 'missing_capability:create_role',
    });
  });

  it('DENIES the DISABLED finance persona with 403 + audit (1.18.0: the approver persona is retired)', async () => {
    // 1.18.0: finance is now DISABLED in the CAN map, so a finance token is blocked at the
    // persona-enabled gate (before any capability check) — server-side proof it can reach nothing.
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${tokenFor('finance', 'u_fin1')}`);

    expect(res.status).toBe(403);
    const denials = auditRows(db).filter((r) => r.action === 'access_denied');
    expect(denials).toHaveLength(1);
    expect(denials[0]!.persona).toBe('finance');
    expect(JSON.parse(denials[0]!.payload_json ?? '{}')).toMatchObject({
      reason: 'persona_disabled',
    });
  });

  it('DENIES an ENABLED hr lacking the authoring capability with 403 + audit (hr → create_role)', async () => {
    // CS3: HR no longer AUTHORS — it lacks `create_role`. HR is CAN-enabled, so it clears
    // requirePersonaEnabled but is blocked by the capability guard (missing, not disabled). This is
    // the server-side proof that authoring moved off HR to the hiring manager.
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${tokenFor('hr', 'u_hr1')}`);
    expect(res.status).toBe(403);
    const denials = auditRows(db).filter((r) => r.action === 'access_denied');
    expect(denials).toHaveLength(1);
    expect(denials[0]!.persona).toBe('hr');
    expect(JSON.parse(denials[0]!.payload_json ?? '{}')).toMatchObject({
      reason: 'missing_capability:create_role',
    });
  });

  it('DENIES an UNKNOWN persona (valid signature, unrecognised persona) as persona_disabled + 403 + audit', async () => {
    // A signed token can carry a garbage persona; the CAN map treats unknown as disabled (fail
    // closed). Guards must reject it and record WHICH persona attempted the route.
    const res = await request(guardedApp(db))
      .post('/roles')
      .set('Authorization', `Bearer ${unknownPersonaToken()}`);

    expect(res.status).toBe(403);
    expect(body<ErrorBody>(res).error.code).toBe('FORBIDDEN');
    const denials = auditRows(db).filter((r) => r.action === 'access_denied');
    expect(denials).toHaveLength(1);
    expect(denials[0]!.persona).toBe('root');
    expect(JSON.parse(denials[0]!.payload_json ?? '{}')).toMatchObject({
      reason: 'persona_disabled',
    });
  });

  it('requirePersonaEnabled 401s (no audit) when no principal is present (guard misordered / unauthenticated)', async () => {
    const res = await request(unauthedGuardApp(db)).post('/enabled-only');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
    // A missing principal is an auth failure, not an access DECISION — no denial row is written.
    expect(auditRows(db).filter((r) => r.action === 'access_denied')).toHaveLength(0);
  });

  it('requireCapability 401s (no audit) when no principal is present', async () => {
    const res = await request(unauthedGuardApp(db)).post('/cap-only');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
    expect(auditRows(db).filter((r) => r.action === 'access_denied')).toHaveLength(0);
  });
});
