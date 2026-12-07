import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { AuthSession, OutboxMessage, Principal } from '@artpark/shared-types';
import {
  makeTestContext,
  seedUser,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';
import { OTP_MAX_ATTEMPTS } from '../auth/otp.js';
import { latestOtpForEmail } from '../repositories/outbox.repo.js';

const BASE = '/api/v1';

/**
 * Request an OTP for an email and return the plaintext code. The code is read straight from the DB
 * outbox row — `/ops/outbox` now REDACTS OTP bodies, so it can no longer be scraped over HTTP (that
 * is exactly what the redaction test asserts). Tests that need the real code use the DB (or the
 * dev-only /ops/dev/latest-otp endpoint, which is exercised separately in ops.dev.test.ts).
 */
async function requestAndReadOtp(app: Express, db: Db, email: string): Promise<string> {
  const res = await request(app).post(`${BASE}/auth/candidate/otp/request`).send({ email });
  expect(res.status).toBe(200);
  const row = latestOtpForEmail(db, email.toLowerCase());
  const code = row?.body?.match(/\d{6}/)?.[0];
  if (!code) throw new Error('no OTP code found in outbox');
  return code;
}

function auditActions(db: Db): string[] {
  return (
    db.prepare('SELECT action FROM audit_log ORDER BY created_at').all() as { action: string }[]
  ).map((r) => r.action);
}

interface AuditRow {
  action: string;
  actor_id: string | null;
  persona: string | null;
  entity_type: string | null;
  entity_id: string | null;
  payload_json: string | null;
}

/** The full audit rows for a given action, in insertion order. */
function auditRows(db: Db, action: string): AuditRow[] {
  return db
    .prepare(
      'SELECT action, actor_id, persona, entity_type, entity_id, payload_json FROM audit_log WHERE action = ? ORDER BY created_at',
    )
    .all(action) as AuditRow[];
}

describe('candidate OTP auth', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('request → 200 { sent, devHint }, writes an otp row (hashed) + an outbox row + audit', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/request`)
      .send({ email: 'Alice@Example.com' });
    expect(res.status).toBe(200);
    expect(body<{ sent: boolean; devHint?: string }>(res).sent).toBe(true);

    // otp_codes row stores a HASH, never the plaintext code.
    const otp = ctx.db.prepare('SELECT email, code_hash FROM otp_codes').get() as {
      email: string;
      code_hash: string;
    };
    expect(otp.email).toBe('alice@example.com'); // normalized
    expect(otp.code_hash).toMatch(/^[0-9a-f]{64}$/);

    // outbox has the code in its body, kind 'otp'.
    const outbox = ctx.db.prepare('SELECT kind, body FROM outbox').get() as {
      kind: string;
      body: string;
    };
    expect(outbox.kind).toBe('otp');
    expect(outbox.body).toMatch(/\d{6}/);

    expect(auditActions(ctx.db)).toContain('otp.requested');
  });

  it('verify with the correct code → AuthSession, creates a candidate shell, /auth/me works', async () => {
    const code = await requestAndReadOtp(ctx.app, ctx.db, 'new@example.com');
    const res = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'new@example.com', code });
    expect(res.status).toBe(200);
    const session = body<AuthSession>(res);
    expect(session.token).toBeTruthy();
    expect(session.principal.persona).toBe('candidate');
    expect(session.principal.candidateId).toBeTruthy();

    // A candidate row was created for the email.
    const cand = ctx.db
      .prepare('SELECT id, status FROM candidates WHERE email = ?')
      .get('new@example.com') as { id: string; status: string } | undefined;
    expect(cand?.status).toBe('draft');
    expect(cand?.id).toBe(session.principal.candidateId);

    // The issued token is accepted by /auth/me.
    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${session.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me).persona).toBe('candidate');

    const actions = auditActions(ctx.db);
    expect(actions).toContain('candidate.created');
    expect(actions).toContain('otp.verified');
  });

  it('reuses an existing candidate on verify (no duplicate shell)', async () => {
    // First sign-in creates the shell.
    let code = await requestAndReadOtp(ctx.app, ctx.db, 'repeat@example.com');
    const first = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'repeat@example.com', code }),
    );
    // Second sign-in reuses it.
    code = await requestAndReadOtp(ctx.app, ctx.db, 'repeat@example.com');
    const second = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'repeat@example.com', code }),
    );
    expect(second.principal.candidateId).toBe(first.principal.candidateId);
    const count = ctx.db
      .prepare('SELECT COUNT(*) c FROM candidates WHERE email = ?')
      .get('repeat@example.com') as {
      c: number;
    };
    expect(count.c).toBe(1);
  });

  it('rejects a wrong code with 401 and increments attempts', async () => {
    await requestAndReadOtp(ctx.app, ctx.db, 'x@example.com');
    const res = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'x@example.com', code: '000000' });
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.code).toBe('UNAUTHORIZED');
    const otp = ctx.db
      .prepare('SELECT attempts FROM otp_codes WHERE email = ?')
      .get('x@example.com') as {
      attempts: number;
    };
    expect(otp.attempts).toBe(1);
  });

  it('rejects a replayed (already-consumed) code with 401', async () => {
    const code = await requestAndReadOtp(ctx.app, ctx.db, 'replay@example.com');
    const ok = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'replay@example.com', code });
    expect(ok.status).toBe(200);
    // Same code again → the row is consumed → no active OTP → 401.
    const again = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'replay@example.com', code });
    expect(again.status).toBe(401);
  });

  it('rejects an expired code with 401', async () => {
    await requestAndReadOtp(ctx.app, ctx.db, 'exp@example.com');
    // Force-expire the stored code.
    ctx.db
      .prepare("UPDATE otp_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE email = ?")
      .run('exp@example.com');
    const res = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'exp@example.com', code: '123456' });
    expect(res.status).toBe(401);
  });

  it('does not reveal whether an email exists (request always 200)', async () => {
    // No candidate/user exists for this email; request still succeeds.
    const res = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/request`)
      .send({ email: 'stranger@nowhere.com' });
    expect(res.status).toBe(200);
    expect(body<{ sent: boolean }>(res).sent).toBe(true);
  });

  it('rate-limits repeated OTP requests at the ROUTE level → 429 RATE_LIMITED (no unbounded inbox spam)', async () => {
    const email = 'spammed@example.com';
    // The OTP-request limiter allows a fixed number per window per (ip, email); keep going till blocked.
    let allowed = 0;
    let blockedStatus = 0;
    let blockedCode = '';
    for (let i = 0; i < 25; i++) {
      const res = await request(ctx.app).post(`${BASE}/auth/candidate/otp/request`).send({ email });
      if (res.status === 429) {
        blockedStatus = res.status;
        blockedCode = body<ErrorBody>(res).error.code;
        break;
      }
      expect(res.status).toBe(200);
      allowed++;
    }
    expect(blockedStatus, 'expected the OTP-request route to eventually 429').toBe(429);
    expect(blockedCode).toBe('RATE_LIMITED');
    // Only the allowed requests reached the mailer — the blocked one wrote no outbox row.
    const count = ctx.db.prepare('SELECT COUNT(*) c FROM outbox WHERE to_email = ?').get(email) as {
      c: number;
    };
    expect(count.c).toBe(allowed);
  });

  it('rejects a malformed email/code with 400 VALIDATION_ERROR', async () => {
    const badEmail = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/request`)
      .send({ email: 'not-email' });
    expect(badEmail.status).toBe(400);
    expect(body<ErrorBody>(badEmail).error.code).toBe('VALIDATION_ERROR');

    const badCode = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'a@b.com', code: '1' }); // too short
    expect(badCode.status).toBe(400);
  });

  it('locks out after OTP_MAX_ATTEMPTS wrong codes — even the CORRECT code is then rejected', async () => {
    const code = await requestAndReadOtp(ctx.app, ctx.db, 'lock@example.com');
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      const wrong = await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'lock@example.com', code: '000000' });
      expect(wrong.status).toBe(401);
    }
    // attempts is now at the cap.
    const otp = ctx.db
      .prepare('SELECT attempts FROM otp_codes WHERE email = ?')
      .get('lock@example.com') as { attempts: number };
    expect(otp.attempts).toBe(OTP_MAX_ATTEMPTS);

    // The genuine code no longer works: the lockout is on the code, not just the guess.
    const now = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'lock@example.com', code });
    expect(now.status).toBe(401);
    expect(body<ErrorBody>(now).error.message).toBe('Invalid or expired code');

    // No candidate was ever established despite knowing the right code.
    const cand = ctx.db
      .prepare('SELECT id FROM candidates WHERE email = ?')
      .get('lock@example.com');
    expect(cand).toBeUndefined();
  });

  it('a fresh request issues a NEW code and invalidates the previous one (latest-active wins)', async () => {
    const first = await requestAndReadOtp(ctx.app, ctx.db, 'rotate@example.com');
    // Age the first row so ORDER BY created_at DESC is deterministic (same-ms inserts otherwise tie).
    ctx.db
      .prepare("UPDATE otp_codes SET created_at = '2000-01-01T00:00:00.000Z' WHERE email = ?")
      .run('rotate@example.com');
    const second = await requestAndReadOtp(ctx.app, ctx.db, 'rotate@example.com');

    // Two distinct codes now exist as two rows.
    expect(second).not.toBe(first);
    const count = ctx.db
      .prepare('SELECT COUNT(*) c FROM otp_codes WHERE email = ?')
      .get('rotate@example.com') as { c: number };
    expect(count.c).toBe(2);

    // The OLD code is rejected (only the latest-active is honoured)...
    const old = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'rotate@example.com', code: first });
    expect(old.status).toBe(401);

    // ...and the NEW code works.
    const fresh = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/verify`)
      .send({ email: 'rotate@example.com', code: second });
    expect(fresh.status).toBe(200);
  });

  it('the created candidate shell has a valid, parseable profile_json skeleton', async () => {
    const code = await requestAndReadOtp(ctx.app, ctx.db, 'shell@example.com');
    const session = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'shell@example.com', code }),
    );
    const row = ctx.db
      .prepare(
        'SELECT profile_json, job_families_json, hide_from_json, consent FROM candidates WHERE email = ?',
      )
      .get('shell@example.com') as {
      profile_json: string;
      job_families_json: string;
      hide_from_json: string;
      consent: number;
    };
    // profile_json parses and carries the identity fields (never null/garbage).
    const profile = JSON.parse(row.profile_json) as { id: string; status: string; email: string };
    expect(profile.id).toBe(session.principal.candidateId);
    expect(profile.status).toBe('draft');
    expect(profile.email).toBe('shell@example.com');
    // The JSON list columns are valid empty arrays, and consent defaults off.
    expect(JSON.parse(row.job_families_json)).toEqual([]);
    expect(JSON.parse(row.hide_from_json)).toEqual([]);
    expect(row.consent).toBe(0);
  });

  it('the otp.verified audit row carries the candidate actor + persona (not just the action string)', async () => {
    const code = await requestAndReadOtp(ctx.app, ctx.db, 'audit@example.com');
    const session = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'audit@example.com', code }),
    );
    const rows = auditRows(ctx.db, 'otp.verified');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: session.principal.candidateId,
      persona: 'candidate',
      entity_type: 'candidate',
      entity_id: session.principal.candidateId,
    });

    // The otp.requested row is anonymous (no candidate yet) and keyed by email.
    const req = auditRows(ctx.db, 'otp.requested');
    expect(req[0]).toMatchObject({
      actor_id: null,
      persona: 'candidate',
      entity_id: 'audit@example.com',
    });
  });
});

describe('HR login', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, {
      id: 'u_hr',
      email: 'hr@artpark.in',
      persona: 'hr',
      password: 'artpark-dev',
    });
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('correct credentials → AuthSession with hr persona + capabilities + audit', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'hr@artpark.in', password: 'artpark-dev' });
    expect(res.status).toBe(200);
    const session = body<AuthSession>(res);
    expect(session.principal.persona).toBe('hr');
    expect(session.principal.userId).toBe('u_hr');
    // CS3: HR no longer authors (no create_role); it edits/publishes + owns the pool.
    expect(session.principal.capabilities).toContain('publish_website');
    expect(session.principal.capabilities).toContain('edit_role');
    expect(session.principal.capabilities).not.toContain('create_role');
    expect(auditActions(ctx.db)).toContain('staff.login');
  });

  it('wrong password → 401 (generic) + staff.login_failed audit', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'hr@artpark.in', password: 'nope' });
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.message).toBe('Invalid email or password');
    expect(auditActions(ctx.db)).toContain('staff.login_failed');
  });

  it('unknown email → 401 with the SAME generic message (no enumeration)', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'ghost@artpark.in', password: 'whatever' });
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.message).toBe('Invalid email or password');
  });

  it('a disabled-persona user (marketing) cannot log in → 401 + audit', async () => {
    seedUser(ctx.db, {
      id: 'u_mkt',
      email: 'mkt@artpark.in',
      persona: 'marketing',
      password: 'artpark-dev',
    });
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'mkt@artpark.in', password: 'artpark-dev' });
    expect(res.status).toBe(401);
    expect(auditActions(ctx.db)).toContain('staff.login_failed');
  });

  it('an hr user with a NULL password_hash is rejected → 401 (cannot log in with any password)', async () => {
    // A staff row that was never given a credential (NULL hash) must not authenticate.
    seedUser(ctx.db, { id: 'u_nopw', email: 'nopw@artpark.in', persona: 'hr' }); // no password ⇒ NULL
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'nopw@artpark.in', password: 'anything-at-all' });
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.message).toBe('Invalid email or password');
    expect(auditActions(ctx.db)).toContain('staff.login_failed');
    // No session was minted.
    expect(res.body).not.toHaveProperty('token');
  });

  it('unknown-email and wrong-password failures are indistinguishable (message AND status)', async () => {
    const unknown = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'ghost@artpark.in', password: 'whatever' });
    const wrong = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'hr@artpark.in', password: 'nope' });
    expect(unknown.status).toBe(wrong.status);
    expect(body<ErrorBody>(unknown).error).toEqual(body<ErrorBody>(wrong).error);
  });

  it('the staff.login audit row carries the user actor + hr persona', async () => {
    await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'hr@artpark.in', password: 'artpark-dev' });
    const rows = auditRows(ctx.db, 'staff.login');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: 'u_hr',
      persona: 'hr',
      entity_type: 'user',
      entity_id: 'u_hr',
    });
  });
});

describe('finance login RETIRED (1.18.0 — the approver persona is disabled)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    // Even if a finance user row exists (legacy), login must be refused — the persona is disabled.
    seedUser(ctx.db, {
      id: 'u_fin',
      email: 'finance@artpark.in',
      persona: 'finance',
      password: 'artpark-finance',
    });
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('a finance user can no longer sign in (generic 401; the persona is disabled)', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'finance@artpark.in', password: 'artpark-finance' });
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error.message).toBe('Invalid email or password');
    // The audited reason is the persona gate (not a bad password).
    expect(auditActions(ctx.db)).toContain('staff.login_failed');
  });
});

describe('hiring manager login (CS3 — same staff endpoint)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, {
      id: 'u_hm',
      email: 'hm@artpark.in',
      persona: 'hiring_manager',
      password: 'artpark-hm',
    });
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('HM signs in via /auth/hr/login → a TIR token with the FULL HR-equivalent capability set', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/hr/login`)
      .send({ email: 'hm@artpark.in', password: 'artpark-hm' });
    expect(res.status).toBe(200);
    const session = body<AuthSession>(res);
    expect(session.principal.persona).toBe('hiring_manager');
    expect(session.principal.userId).toBe('u_hm');
    // A TIR runs a full portal; isolation to "my roles only" is server-side DATA scoping, not a
    // capability restriction — so the token carries the whole HR-equivalent set.
    expect(session.principal.capabilities).toEqual(
      expect.arrayContaining([
        'create_role',
        'view_roles',
        'edit_role',
        'submit_role',
        'transition_role',
        'publish_website',
        'view_pool',
        'decide_application',
        'manage_pipeline',
        'market_role',
        'view_fit_config',
      ]),
    );
    // The ONE cap a TIR never holds: the finance package side.
    expect(session.principal.capabilities).not.toContain('approve_role');
    expect(auditActions(ctx.db)).toContain('staff.login');
  });

  it('the HM token authenticates /auth/me and reflects the HM persona + capabilities', async () => {
    const login = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/hr/login`)
        .send({ email: 'hm@artpark.in', password: 'artpark-hm' }),
    );
    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${login.token}`);
    expect(me.status).toBe(200);
    const principal = body<Principal>(me);
    expect(principal.persona).toBe('hiring_manager');
    expect(principal.capabilities).toContain('submit_role');
  });
});

describe('refresh + me', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    seedUser(ctx.db, {
      id: 'u_hr',
      email: 'hr@artpark.in',
      persona: 'hr',
      password: 'artpark-dev',
    });
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('refresh with a valid token → a new AuthSession + token.refresh audit', async () => {
    const login = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/hr/login`)
        .send({ email: 'hr@artpark.in', password: 'artpark-dev' }),
    );
    const res = await request(ctx.app)
      .post(`${BASE}/auth/refresh`)
      .set('Authorization', `Bearer ${login.token}`);
    expect(res.status).toBe(200);
    expect(body<AuthSession>(res).principal.persona).toBe('hr');
    expect(auditActions(ctx.db)).toContain('token.refresh');
  });

  it('the refreshed token actually authenticates a subsequent /auth/me call (hr, same subject)', async () => {
    const login = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/hr/login`)
        .send({ email: 'hr@artpark.in', password: 'artpark-dev' }),
    );
    const refreshed = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/refresh`)
        .set('Authorization', `Bearer ${login.token}`),
    );
    expect(refreshed.token).toBeTruthy();
    // The NEW token is honoured downstream and resolves to the same principal.
    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${refreshed.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me).userId).toBe('u_hr');
    expect(body<Principal>(me).persona).toBe('hr');
  });

  it('a CANDIDATE can refresh, and the refreshed token authenticates /auth/me as that candidate', async () => {
    // Establish a candidate session via the OTP flow.
    const reqRes = await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/request`)
      .send({ email: 'cref@example.com' });
    expect(reqRes.status).toBe(200);
    // `/ops/outbox` redacts OTP bodies now — read the plaintext straight from the DB row.
    const code = latestOtpForEmail(ctx.db, 'cref@example.com')?.body?.match(/\d{6}/)?.[0] ?? '';
    const login = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/candidate/otp/verify`)
        .send({ email: 'cref@example.com', code }),
    );

    const refreshed = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/refresh`)
        .set('Authorization', `Bearer ${login.token}`),
    );
    expect(refreshed.principal.persona).toBe('candidate');
    expect(refreshed.principal.candidateId).toBe(login.principal.candidateId);

    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${refreshed.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me).candidateId).toBe(login.principal.candidateId);

    // The refresh was audited against the candidate subject.
    const rows = auditRows(ctx.db, 'token.refresh');
    expect(rows.at(-1)).toMatchObject({
      actor_id: login.principal.candidateId,
      persona: 'candidate',
    });
  });

  it('refresh without a token → 401', async () => {
    expect((await request(ctx.app).post(`${BASE}/auth/refresh`)).status).toBe(401);
  });

  it('/auth/me without a token → 401; with a bad token → 401', async () => {
    expect((await request(ctx.app).get(`${BASE}/auth/me`)).status).toBe(401);
    const bad = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', 'Bearer not.a.jwt');
    expect(bad.status).toBe(401);
  });
});

describe('GET /ops/outbox', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  it('lists outbox messages newest-first with the contract shape', async () => {
    await request(ctx.app)
      .post(`${BASE}/auth/candidate/otp/request`)
      .send({ email: 'a@example.com' });
    const res = await request(ctx.app).get(`${BASE}/ops/outbox`);
    expect(res.status).toBe(200);
    const messages = body<OutboxMessage[]>(res);
    expect(messages.length).toBe(1);
    expect(messages[0]).toMatchObject({ to: 'a@example.com', kind: 'otp' });
    expect(messages[0]?.id).toBeTruthy();
    expect(messages[0]?.createdAt).toBeTruthy();
    // The OTP plaintext is redacted from the listing (the code lives only in the DB row /
    // /ops/dev/latest-otp), so no live code can be scraped from the unauthenticated outbox.
    expect(messages[0]?.body).toBeUndefined();
  });
});
