/**
 * Auth routes over the real middleware stack: `POST /auth/session` (ARTPARK single login), the hiring
 * staff sign-in (`POST /auth/hr/login`, `POST /auth/hr/otp/request`), the central sign-in page's
 * hand-off to the hiring portal (`POST /auth/handoff*`), plus refresh/me. Supabase and
 * the identity API are never contacted — global `fetch` is stubbed per suite — and the config is
 * mocked so single login (and, where a test turns it on, identity provisioning) is configured. The
 * principal-resolution rules (link / relink / denial) are covered at the service level in
 * services/auth.service.test.ts.
 */
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Express } from 'express';
import type { AuthSession, Principal } from '@artpark/shared-types';
import {
  makeTestContext,
  seedUser,
  tokenFor,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import type { Db } from '../db/index.js';
import type { Config } from '../config.js';
import type { Persona } from '../auth/principal.js';
import { __resetHandoffs } from '../auth/handoff.js';

// The mocked config's single-login + provisioning settings: set before each test; a test may change them.
const idp = vi.hoisted(
  (): { supabase: Config['SUPABASE']; provision: Config['IDENTITY_PROVISION'] } => ({
    supabase: { enabled: false },
    provision: { enabled: false },
  }),
);
vi.mock('../config.js', async (orig) => {
  const actual = await orig<{ config: Config }>();
  return {
    config: {
      ...actual.config,
      get SUPABASE() {
        return idp.supabase;
      },
      get IDENTITY_PROVISION() {
        return idp.provision;
      },
    },
  };
});

const BASE = '/api/v1';
const CONFIRMED_AT = '2026-01-01T00:00:00.000Z';

interface IdpUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
}

/** What the stubbed Supabase answers for `GET /auth/v1/user`, keyed by access token. */
let idpUsers: Record<string, IdpUser>;
let fetchMock: Mock<typeof fetch>;

function exchange(app: Express, accessToken: string, portal: 'careers' | 'hiring') {
  return request(app).post(`${BASE}/auth/session`).send({ accessToken, portal });
}

function count(db: Db, table: 'users' | 'candidates'): number {
  return (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n;
}

describe('POST /auth/session (ARTPARK single login)', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
    idp.supabase = { enabled: true, url: 'https://idp.test', anonKey: 'anon-key' };
    idpUsers = {};
    fetchMock = vi.fn<typeof fetch>((_input, init) => {
      const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? '';
      const user = idpUsers[token];
      return Promise.resolve(
        user ? Response.json(user) : Response.json({ msg: 'invalid JWT' }, { status: 401 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    ctx.db.close();
  });

  it('careers: verifies the token with Supabase, then signs in a new candidate linked to the identity', async () => {
    idpUsers['tok-new'] = {
      id: 'idp-new',
      email: 'New@Example.com',
      email_confirmed_at: CONFIRMED_AT,
    };

    const res = await exchange(ctx.app, 'tok-new', 'careers');
    expect(res.status).toBe(200);
    const session = body<AuthSession>(res);
    expect(session.principal.persona).toBe('candidate');

    // The token was checked with Supabase's user endpoint, with the anon key + the bearer token.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://idp.test/auth/v1/user');
    const headers = new Headers(init?.headers);
    expect(headers.get('apikey')).toBe('anon-key');
    expect(headers.get('authorization')).toBe('Bearer tok-new');

    const row = ctx.db
      .prepare('SELECT id, status, auth_user_id FROM candidates WHERE email = ?')
      .get('new@example.com') as { id: string; status: string; auth_user_id: string };
    expect(row).toEqual({
      id: session.principal.candidateId,
      status: 'draft',
      auth_user_id: 'idp-new',
    });

    // The issued portal token is accepted downstream.
    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${session.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me)).toMatchObject({
      persona: 'candidate',
      candidateId: session.principal.candidateId,
    });
  });

  it('hiring: signs in the staff member whose row has the verified email', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: 'hr@artpark.in', persona: 'hr' });
    idpUsers['tok-hr'] = { id: 'idp-hr', email: 'hr@artpark.in', email_confirmed_at: CONFIRMED_AT };

    const res = await exchange(ctx.app, 'tok-hr', 'hiring');
    expect(res.status).toBe(200);
    expect(body<AuthSession>(res).principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });
    const user = ctx.db.prepare(`SELECT auth_user_id FROM users WHERE id = 'u_hr'`).get() as {
      auth_user_id: string;
    };
    expect(user.auth_user_id).toBe('idp-hr');
  });

  it('hiring: an identity with no staff row → 403 NO_PORTAL_ACCESS, and nothing is created', async () => {
    idpUsers['tok-out'] = {
      id: 'idp-out',
      email: 'out@example.com',
      email_confirmed_at: CONFIRMED_AT,
    };

    const res = await exchange(ctx.app, 'tok-out', 'hiring');
    expect(res.status).toBe(403);
    expect(body<ErrorBody>(res).error).toEqual({
      code: 'NO_PORTAL_ACCESS',
      message: "This account doesn't have access to the hiring portal. Ask ARTPARK HR to add you.",
    });
    expect(count(ctx.db, 'users')).toBe(0);
    expect(count(ctx.db, 'candidates')).toBe(0);
  });

  it.each([401, 403])(
    'a token Supabase rejects (%i) → 401, and nothing is created',
    async (status) => {
      fetchMock.mockResolvedValueOnce(Response.json({ msg: 'invalid JWT' }, { status }));

      const res = await exchange(ctx.app, 'tok-expired', 'careers');
      expect(res.status).toBe(401);
      expect(body<ErrorBody>(res).error).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired sign-in',
      });
      expect(count(ctx.db, 'candidates')).toBe(0);
    },
  );

  it.each<[string, IdpUser]>([
    ['an unconfirmed email', { id: 'idp-u', email: 'u@example.com', email_confirmed_at: null }],
    ['no email at all', { id: 'idp-p', email_confirmed_at: CONFIRMED_AT }],
  ])('an identity with %s → 401 (principals are matched by verified email)', async (_, user) => {
    idpUsers['tok'] = user;
    const res = await exchange(ctx.app, 'tok', 'careers');
    expect(res.status).toBe(401);
    expect(count(ctx.db, 'candidates')).toBe(0);
  });

  it('Supabase unreachable or failing → 503, never a 401', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const down = await exchange(ctx.app, 'tok', 'careers');
    expect(down.status).toBe(503);
    expect(body<ErrorBody>(down).error).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Identity provider unavailable',
    });

    fetchMock.mockResolvedValueOnce(new Response('upstream error', { status: 502 }));
    expect((await exchange(ctx.app, 'tok', 'careers')).status).toBe(503);
  });

  it('single login not configured → 503 without contacting Supabase', async () => {
    idp.supabase = { enabled: false };
    const res = await exchange(ctx.app, 'tok', 'careers');
    expect(res.status).toBe(503);
    expect(body<ErrorBody>(res).error.message).toBe('Single sign-in is not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { accessToken: '', portal: 'careers' },
    { accessToken: 'tok', portal: 'admin' },
    { accessToken: 'tok', portal: 'careers', email: 'x@example.com' },
  ])('rejects a malformed body %j with 400 before contacting Supabase', async (payload) => {
    const res = await request(ctx.app).post(`${BASE}/auth/session`).send(payload);
    expect(res.status).toBe(400);
    expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rate-limits repeated exchanges → 429 RATE_LIMITED', async () => {
    let blocked: ErrorBody | undefined;
    for (let i = 0; i < 25 && !blocked; i++) {
      const res = await exchange(ctx.app, 'tok-bad', 'careers');
      if (res.status === 429) blocked = body<ErrorBody>(res);
      else expect(res.status).toBe(401);
    }
    expect(blocked?.error.code).toBe('RATE_LIMITED');
  });
});

// ─────────────────────────── hiring staff sign-in ───────────────────────────

const SUPABASE_URL = 'https://idp.test';
const IDENTITY_API_URL = 'https://identity.test';
const PROVISION_KEY = 'provision-key';
const TOKEN_URL = `${SUPABASE_URL}/auth/v1/token?grant_type=password`;
const OTP_URL = `${SUPABASE_URL}/auth/v1/otp`;
const PROVISION_URL = `${IDENTITY_API_URL}/auth/provision`;

const HR_EMAIL = 'hr@artpark.in';
const HR_PASSWORD = 'Hr#Issued2026';
const IDENTITY_PASSWORD = 'Identity#2026';
const NO_HIRING_ACCESS =
  "This account doesn't have access to the hiring portal. Ask ARTPARK HR to add you.";

interface OutboundCall {
  url: string;
  headers: Headers;
  body: unknown;
}

/** Every stubbed outbound request, in order, with its parsed JSON body. */
function outbound(mock: Mock<typeof fetch>): OutboundCall[] {
  return mock.mock.calls.map(([input, init]) => ({
    url: input instanceof Request ? input.url : input.toString(),
    headers: new Headers(init?.headers),
    body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
  }));
}

describe('hiring staff sign-in (POST /auth/hr/login, POST /auth/hr/otp/request)', () => {
  let ctx: TestContext;
  /** The identities the stubbed Supabase knows: email → id + password. */
  let identities: Record<string, { id: string; password: string }>;
  /** What the stubbed identity API answers for `POST /auth/provision`. */
  let provisionReply: () => Response;
  let staffFetch: Mock<typeof fetch>;

  beforeEach(() => {
    ctx = makeTestContext();
    idp.supabase = { enabled: true, url: SUPABASE_URL, anonKey: 'anon-key' };
    idp.provision = { enabled: true, url: IDENTITY_API_URL, key: PROVISION_KEY };
    identities = {};
    provisionReply = () => Response.json({ id: 'idp-hr', created: true, password_copied: true });
    staffFetch = vi.fn<typeof fetch>((input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      const sent = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        email?: string;
        password?: string;
      };
      if (url === TOKEN_URL) {
        const identity = sent.email ? identities[sent.email] : undefined;
        return Promise.resolve(
          identity && identity.password === sent.password
            ? Response.json({
                access_token: 'sb-access',
                user: { id: identity.id, email: sent.email, email_confirmed_at: CONFIRMED_AT },
              })
            : Response.json({ error: 'invalid_grant' }, { status: 400 }),
        );
      }
      if (url === OTP_URL) return Promise.resolve(Response.json({}));
      if (url === PROVISION_URL) return Promise.resolve(provisionReply());
      return Promise.reject(new Error(`unexpected fetch to ${url}`));
    });
    vi.stubGlobal('fetch', staffFetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    ctx.db.close();
  });

  function login(email: string, password: string) {
    return request(ctx.app).post(`${BASE}/auth/hr/login`).send({ email, password });
  }

  function requestCode(email: string) {
    return request(ctx.app).post(`${BASE}/auth/hr/otp/request`).send({ email });
  }

  function staffRow(id: string) {
    return ctx.db.prepare('SELECT auth_user_id, password_hash FROM users WHERE id = ?').get(id) as {
      auth_user_id: string | null;
      password_hash: string | null;
    };
  }

  function audits(action: string) {
    return (
      ctx.db
        .prepare('SELECT actor_id, entity_id, payload_json FROM audit_log WHERE action = ?')
        .all(action) as {
        actor_id: string | null;
        entity_id: string;
        payload_json: string | null;
      }[]
    ).map(({ payload_json, ...row }) => ({
      ...row,
      payload: payload_json ? (JSON.parse(payload_json) as unknown) : null,
    }));
  }

  const urls = () => outbound(staffFetch).map((call) => call.url);

  describe('POST /auth/hr/login', () => {
    it('the identity password signs in the staff row with that email, links it, and drops the HR hash', async () => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
      identities[HR_EMAIL] = { id: 'idp-hr', password: IDENTITY_PASSWORD };

      const res = await login('HR@artpark.in', IDENTITY_PASSWORD);
      expect(res.status).toBe(200);
      const session = body<AuthSession>(res);
      expect(session.principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });
      expect(staffRow('u_hr')).toEqual({ auth_user_id: 'idp-hr', password_hash: null });

      // Only the Supabase password grant was consulted (normalised email, anon key) — no provisioning.
      const [grant, ...rest] = outbound(staffFetch);
      expect(rest).toEqual([]);
      expect(grant?.url).toBe(TOKEN_URL);
      expect(grant?.headers.get('apikey')).toBe('anon-key');
      expect(grant?.body).toEqual({ email: HR_EMAIL, password: IDENTITY_PASSWORD });
      expect(audits('identity.linked')).toEqual([
        { actor_id: 'u_hr', entity_id: 'u_hr', payload: { authUserId: 'idp-hr' } },
      ]);

      // The issued token authenticates downstream as that staff member.
      const me = await request(ctx.app)
        .get(`${BASE}/auth/me`)
        .set('Authorization', `Bearer ${session.token}`);
      expect(body<Principal>(me)).toMatchObject({ persona: 'hr', userId: 'u_hr' });

      // With the hash gone, the old HR password no longer signs in.
      expect((await login(HR_EMAIL, HR_PASSWORD)).status).toBe(401);
    });

    it('the identity password of an account with no hiring access → 403 NO_PORTAL_ACCESS', async () => {
      identities['priya@example.com'] = { id: 'idp-priya', password: IDENTITY_PASSWORD };

      const res = await login('priya@example.com', IDENTITY_PASSWORD);
      expect(res.status).toBe(403);
      expect(body<ErrorBody>(res).error).toEqual({
        code: 'NO_PORTAL_ACCESS',
        message: NO_HIRING_ACCESS,
      });
      expect(count(ctx.db, 'users')).toBe(0);
      expect(count(ctx.db, 'candidates')).toBe(0);
    });

    it.each([
      [true, null],
      [false, 'kept'],
    ] as const)(
      'identity rejects, the HR password matches → session; identity issued with it (password_copied %s → hash %s)',
      async (passwordCopied, hash) => {
        seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
        const hrHash = staffRow('u_hr').password_hash;
        provisionReply = () =>
          Response.json({ id: 'idp-hr', created: true, password_copied: passwordCopied });

        const res = await login(HR_EMAIL, HR_PASSWORD);
        expect(res.status).toBe(200);
        expect(body<AuthSession>(res).principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });

        const [grant, provision, ...rest] = outbound(staffFetch);
        expect(rest).toEqual([]);
        expect(grant?.url).toBe(TOKEN_URL);
        expect(provision?.url).toBe(PROVISION_URL);
        expect(provision?.headers.get('x-provision-key')).toBe(PROVISION_KEY);
        expect(provision?.body).toEqual({ email: HR_EMAIL, password: HR_PASSWORD });

        expect(staffRow('u_hr')).toEqual({
          auth_user_id: 'idp-hr',
          password_hash: hash === 'kept' ? hrHash : null,
        });
        expect(audits('identity.linked')).toEqual([
          { actor_id: 'u_hr', entity_id: 'u_hr', payload: { authUserId: 'idp-hr' } },
        ]);
        expect(audits('staff.login')).toEqual([
          {
            actor_id: 'u_hr',
            entity_id: 'u_hr',
            payload: { via: 'hr_password', identityIssued: true },
          },
        ]);
      },
    );

    it.each([
      ['provisioning is not configured', () => (idp.provision = { enabled: false })],
      [
        'the identity API fails (500)',
        () => (provisionReply = () => new Response('boom', { status: 500 })),
      ],
    ])('identity rejects, the HR password matches, %s → still a session', async (_, arrange) => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
      const before = staffRow('u_hr');
      arrange();

      const res = await login(HR_EMAIL, HR_PASSWORD);
      expect(res.status).toBe(200);
      expect(body<AuthSession>(res).principal.userId).toBe('u_hr');
      // Nothing issued: no link, and the HR password stays the way in.
      expect(staffRow('u_hr')).toEqual({ auth_user_id: null, password_hash: before.password_hash });
      expect(audits('identity.linked')).toEqual([]);
      expect(audits('staff.login')).toEqual([
        expect.objectContaining({ payload: { via: 'hr_password', identityIssued: false } }),
      ]);
    });

    it.each([
      ['answers 503', () => staffFetch.mockResolvedValueOnce(new Response('', { status: 503 }))],
      ['is unreachable', () => staffFetch.mockRejectedValueOnce(new TypeError('fetch failed'))],
      ['is not configured', () => (idp.supabase = { enabled: false })],
    ])('Supabase %s → the HR password still signs in', async (_, arrange) => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
      idp.provision = { enabled: false };
      arrange();

      const res = await login(HR_EMAIL, HR_PASSWORD);
      expect(res.status).toBe(200);
      expect(body<AuthSession>(res).principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });
    });

    it.each<[string, (db: Db) => void, string, string | null]>([
      [
        'a wrong password',
        (db) => seedUser(db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD }),
        'bad_password',
        'u_hr',
      ],
      ['an unknown email', () => undefined, 'unknown_email', null],
      [
        'staff with no HR password',
        (db) => seedUser(db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' }),
        'no_hr_password',
        'u_hr',
      ],
      [
        'a non-hiring persona holding an HR password',
        (db) =>
          seedUser(db, { id: 'u_fin', email: HR_EMAIL, persona: 'finance', password: 'Other#1' }),
        'no_hr_password',
        'u_fin',
      ],
    ])('%s → 401, audited staff.login_failed (%s)', async (_, arrange, reason, actorId) => {
      arrange(ctx.db);
      identities[HR_EMAIL] = { id: 'idp-hr', password: IDENTITY_PASSWORD };

      const res = await login(HR_EMAIL, 'Other#1');
      expect(res.status).toBe(401);
      expect(body<ErrorBody>(res).error).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
      expect(audits('staff.login_failed')).toEqual([
        { actor_id: actorId, entity_id: HR_EMAIL, payload: { reason } },
      ]);
      expect(urls()).toEqual([TOKEN_URL]); // nothing issued for a failed sign-in
    });

    it('Supabase rate-limits the password grant → 429, without trying the HR password', async () => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
      staffFetch.mockResolvedValueOnce(new Response('', { status: 429 }));

      const res = await login(HR_EMAIL, HR_PASSWORD);
      expect(res.status).toBe(429);
      expect(body<ErrorBody>(res).error.code).toBe('RATE_LIMITED');
      expect(urls()).toEqual([TOKEN_URL]);
      expect(audits('staff.login')).toEqual([]);
    });

    it.each([
      {},
      { email: 'not-an-email', password: 'x' },
      { email: HR_EMAIL, password: '' },
      { email: HR_EMAIL, password: 'x', persona: 'hr' },
    ])('rejects a malformed body %j with 400 before contacting Supabase', async (payload) => {
      const res = await request(ctx.app).post(`${BASE}/auth/hr/login`).send(payload);
      expect(res.status).toBe(400);
      expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
      expect(staffFetch).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/hr/otp/request', () => {
    it('staff: issues the identity (no password), links it, then has Supabase email the code', async () => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });
      provisionReply = () => Response.json({ id: 'idp-hr', created: true, password_copied: false });

      const res = await requestCode('HR@artpark.in');
      expect(res.status).toBe(200);
      expect(body(res)).toEqual({ sent: true });

      const [provision, otp, ...rest] = outbound(staffFetch);
      expect(rest).toEqual([]);
      expect(provision?.url).toBe(PROVISION_URL);
      expect(provision?.headers.get('x-provision-key')).toBe(PROVISION_KEY);
      expect(provision?.body).toEqual({ email: HR_EMAIL });
      expect(otp?.url).toBe(OTP_URL);
      expect(otp?.headers.get('apikey')).toBe('anon-key');
      expect(otp?.body).toEqual({ email: HR_EMAIL, create_user: false });

      expect(staffRow('u_hr').auth_user_id).toBe('idp-hr');
      expect(audits('otp.requested')).toEqual([
        { actor_id: 'u_hr', entity_id: HR_EMAIL, payload: { portal: 'hiring', staff: true } },
      ]);
    });

    it('an email with no staff row → 200 {sent:true} and nothing is sent anywhere', async () => {
      const res = await requestCode('stranger@example.com');
      expect(res.status).toBe(200);
      expect(body(res)).toEqual({ sent: true });
      expect(staffFetch).not.toHaveBeenCalled();
      expect(audits('otp.requested')).toEqual([
        {
          actor_id: null,
          entity_id: 'stranger@example.com',
          payload: { portal: 'hiring', staff: false },
        },
      ]);
    });

    it.each<Persona>(['finance', 'interviewer', 'marketing'])(
      'a %s users row (no hiring access) → 200 and nothing is sent',
      async (persona) => {
        seedUser(ctx.db, { id: 'u_other', email: 'other@artpark.in', persona });

        const res = await requestCode('other@artpark.in');
        expect(res.status).toBe(200);
        expect(body(res)).toEqual({ sent: true });
        expect(staffFetch).not.toHaveBeenCalled();
        expect(staffRow('u_other').auth_user_id).toBeNull();
      },
    );

    it('rate-limits per email: the 6th request in the window → 429, other emails unaffected', async () => {
      seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' });
      for (let i = 0; i < 5; i++) expect((await requestCode(HR_EMAIL)).status).toBe(200);

      const blocked = await requestCode(HR_EMAIL);
      expect(blocked.status).toBe(429);
      expect(body<ErrorBody>(blocked).error.code).toBe('RATE_LIMITED');
      expect(urls().filter((url) => url === OTP_URL)).toHaveLength(5);

      expect((await requestCode('someone@artpark.in')).status).toBe(200);
    });
  });
});

// ─────────────── hand-off: central ARTPARK sign-in page → hiring portal ───────────────

interface HandoffCode {
  code: string;
  expiresAt: string;
}

describe('hand-off to the hiring portal (POST /auth/handoff, /auth/handoff/password, /auth/handoff/redeem)', () => {
  let ctx: TestContext;
  /** What the stubbed Supabase answers for `GET /auth/v1/user`, keyed by access token. */
  let users: Record<string, IdpUser>;
  /** The identities the stubbed Supabase password grant knows: email → id + password. */
  let identities: Record<string, { id: string; password: string }>;
  let handoffFetch: Mock<typeof fetch>;

  beforeEach(() => {
    ctx = makeTestContext();
    __resetHandoffs();
    idp.supabase = { enabled: true, url: SUPABASE_URL, anonKey: 'anon-key' };
    idp.provision = { enabled: true, url: IDENTITY_API_URL, key: PROVISION_KEY };
    users = {};
    identities = {};
    handoffFetch = vi.fn<typeof fetch>((input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url === `${SUPABASE_URL}/auth/v1/user`) {
        const token = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '');
        const user = token ? users[token] : undefined;
        return Promise.resolve(
          user ? Response.json(user) : Response.json({ msg: 'invalid JWT' }, { status: 401 }),
        );
      }
      if (url === TOKEN_URL) {
        const sent = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
          email?: string;
          password?: string;
        };
        const identity = sent.email ? identities[sent.email] : undefined;
        return Promise.resolve(
          identity && identity.password === sent.password
            ? Response.json({
                access_token: 'sb-access',
                user: { id: identity.id, email: sent.email, email_confirmed_at: CONFIRMED_AT },
              })
            : Response.json({ error: 'invalid_grant' }, { status: 400 }),
        );
      }
      if (url === PROVISION_URL)
        return Promise.resolve(
          Response.json({ id: 'idp-hr', created: true, password_copied: true }),
        );
      return Promise.reject(new Error(`unexpected fetch to ${url}`));
    });
    vi.stubGlobal('fetch', handoffFetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    ctx.db.close();
  });

  function handoff(accessToken: string) {
    return request(ctx.app).post(`${BASE}/auth/handoff`).send({ accessToken });
  }

  function handoffPassword(email: string, password: string) {
    return request(ctx.app).post(`${BASE}/auth/handoff/password`).send({ email, password });
  }

  function redeem(code: string) {
    return request(ctx.app).post(`${BASE}/auth/handoff/redeem`).send({ code });
  }

  function auditCount(action: string): number {
    return (
      ctx.db.prepare('SELECT COUNT(*) n FROM audit_log WHERE action = ?').get(action) as {
        n: number;
      }
    ).n;
  }

  const EXPIRED = {
    code: 'UNAUTHORIZED',
    message: 'This sign-in link has expired. Please sign in again.',
  };

  it('a staff identity → a one-time code that redeems once for that hiring session + email', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' });
    users['tok-hr'] = { id: 'idp-hr', email: 'HR@artpark.in', email_confirmed_at: CONFIRMED_AT };

    const issued = await handoff('tok-hr');
    expect(issued.status).toBe(200);
    const { code, expiresAt } = body<HandoffCode>(issued);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ttl = Date.parse(expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);

    const res = await redeem(code);
    expect(res.status).toBe(200);
    const redeemed = body<{ session: AuthSession; email: string }>(res);
    expect(redeemed.email).toBe(HR_EMAIL);
    expect(redeemed.session.principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });

    // The parked session's token authenticates downstream as that staff member.
    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${redeemed.session.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me)).toMatchObject({ persona: 'hr', userId: 'u_hr' });

    // Single use.
    const again = await redeem(code);
    expect(again.status).toBe(401);
    expect(body<ErrorBody>(again).error).toEqual(EXPIRED);
  });

  it('access probe: staff → their persona, others → 403; writes nothing', async () => {
    seedUser(ctx.db, { id: 'u_hm', email: 'hm@artpark.in', persona: 'hiring_manager' });
    users['tok-hm'] = { id: 'idp-hm', email: 'HM@artpark.in', email_confirmed_at: CONFIRMED_AT };
    users['tok-out'] = {
      id: 'idp-out',
      email: 'out@example.com',
      email_confirmed_at: CONFIRMED_AT,
    };
    const audits = () =>
      (ctx.db.prepare('SELECT COUNT(*) n FROM audit_log').get() as { n: number }).n;
    const before = audits();

    const ok = await request(ctx.app)
      .post(`${BASE}/auth/handoff/access`)
      .send({ accessToken: 'tok-hm' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ persona: 'hiring_manager' });

    const denied = await request(ctx.app)
      .post(`${BASE}/auth/handoff/access`)
      .send({ accessToken: 'tok-out' });
    expect(denied.status).toBe(403);
    expect(body<ErrorBody>(denied).error.code).toBe('NO_PORTAL_ACCESS');

    const bad = await request(ctx.app)
      .post(`${BASE}/auth/handoff/access`)
      .send({ accessToken: 'nope' });
    expect(bad.status).toBe(401);

    expect(audits()).toBe(before);
    const linked = ctx.db.prepare('SELECT auth_user_id FROM users WHERE id = ?').get('u_hm') as {
      auth_user_id: string | null;
    };
    expect(linked.auth_user_id).toBeNull();
  });

  it('each hand-off gets its own code', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' });
    users['tok-hr'] = { id: 'idp-hr', email: HR_EMAIL, email_confirmed_at: CONFIRMED_AT };

    const first = body<HandoffCode>(await handoff('tok-hr')).code;
    const second = body<HandoffCode>(await handoff('tok-hr')).code;
    expect(first).not.toBe(second);
    expect((await redeem(second)).status).toBe(200);
    expect((await redeem(first)).status).toBe(200);
  });

  it('a code redeemed after its 60 seconds → 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' });
    users['tok-hr'] = { id: 'idp-hr', email: HR_EMAIL, email_confirmed_at: CONFIRMED_AT };
    const fresh = body<HandoffCode>(await handoff('tok-hr')).code;
    const stale = body<HandoffCode>(await handoff('tok-hr')).code;

    vi.advanceTimersByTime(59_000);
    expect((await redeem(fresh)).status).toBe(200);

    vi.advanceTimersByTime(1_000);
    const res = await redeem(stale);
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error).toEqual(EXPIRED);
  });

  it('an identity without hiring access → 403 NO_PORTAL_ACCESS, no code, and no denial audit', async () => {
    seedUser(ctx.db, { id: 'u_fin', email: 'fin@artpark.in', persona: 'finance' });
    users['tok-out'] = {
      id: 'idp-out',
      email: 'out@example.com',
      email_confirmed_at: CONFIRMED_AT,
    };
    users['tok-fin'] = { id: 'idp-fin', email: 'fin@artpark.in', email_confirmed_at: CONFIRMED_AT };

    for (const token of ['tok-out', 'tok-fin']) {
      const res = await handoff(token);
      expect(res.status).toBe(403);
      expect(body<ErrorBody>(res).error).toEqual({
        code: 'NO_PORTAL_ACCESS',
        message: NO_HIRING_ACCESS,
      });
    }
    expect(auditCount('identity.login_denied')).toBe(0);
    expect(count(ctx.db, 'users')).toBe(1);
    expect(count(ctx.db, 'candidates')).toBe(0);
  });

  it('a token Supabase rejects → 401', async () => {
    const res = await handoff('tok-bad');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error).toEqual({
      code: 'UNAUTHORIZED',
      message: 'Invalid or expired sign-in',
    });
    expect(outbound(handoffFetch).map((call) => call.url)).toEqual([
      `${SUPABASE_URL}/auth/v1/user`,
    ]);
  });

  it('the HR-issued password (identity grant refused) → a code for that staff session', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });

    const issued = await handoffPassword('HR@artpark.in', HR_PASSWORD);
    expect(issued.status).toBe(200);
    expect(outbound(handoffFetch).map((call) => call.url)).toEqual([TOKEN_URL, PROVISION_URL]);

    const res = await redeem(body<HandoffCode>(issued).code);
    expect(res.status).toBe(200);
    const redeemed = body<{ session: AuthSession; email: string }>(res);
    expect(redeemed.email).toBe(HR_EMAIL);
    expect(redeemed.session.principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });
  });

  it('the identity password of a staff member → a code', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr' });
    identities[HR_EMAIL] = { id: 'idp-hr', password: IDENTITY_PASSWORD };

    const issued = await handoffPassword(HR_EMAIL, IDENTITY_PASSWORD);
    expect(issued.status).toBe(200);
    const redeemed = body<{ session: AuthSession }>(await redeem(body<HandoffCode>(issued).code));
    expect(redeemed.session.principal).toMatchObject({ persona: 'hr', userId: 'u_hr' });
  });

  it('a wrong password → 401 and no code', async () => {
    seedUser(ctx.db, { id: 'u_hr', email: HR_EMAIL, persona: 'hr', password: HR_PASSWORD });

    const res = await handoffPassword(HR_EMAIL, 'Wrong#Pass1');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error).toEqual({
      code: 'UNAUTHORIZED',
      message: 'Invalid email or password',
    });
    expect(body<Partial<HandoffCode>>(res).code).toBeUndefined();
  });

  it('an unknown code → 401', async () => {
    const res = await redeem('not-a-real-code');
    expect(res.status).toBe(401);
    expect(body<ErrorBody>(res).error).toEqual(EXPIRED);
  });

  it.each<[string, object]>([
    ['/auth/handoff', {}],
    ['/auth/handoff', { accessToken: '' }],
    ['/auth/handoff', { accessToken: 'tok', portal: 'hiring' }],
    ['/auth/handoff/password', {}],
    ['/auth/handoff/password', { email: 'not-an-email', password: 'x' }],
    ['/auth/handoff/password', { email: HR_EMAIL, password: '' }],
    ['/auth/handoff/redeem', {}],
    ['/auth/handoff/redeem', { code: '' }],
    ['/auth/handoff/redeem', { code: 'x'.repeat(201) }],
    ['/auth/handoff/redeem', { code: 'abc', email: HR_EMAIL }],
  ])(
    '%s rejects a malformed body %j with 400 before contacting Supabase',
    async (path, payload) => {
      const res = await request(ctx.app).post(`${BASE}${path}`).send(payload);
      expect(res.status).toBe(400);
      expect(body<ErrorBody>(res).error.code).toBe('VALIDATION_ERROR');
      expect(handoffFetch).not.toHaveBeenCalled();
    },
  );
});

describe('GET /auth/apply-portals (hiring portal role switcher)', () => {
  let ctx: TestContext;
  let portalsFetch: Mock<typeof fetch>;
  beforeEach(() => {
    ctx = makeTestContext();
    idp.provision = { enabled: true, url: IDENTITY_API_URL, key: PROVISION_KEY };
    portalsFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ roles: ['leadership', 'admin'] })),
    );
    vi.stubGlobal('fetch', portalsFetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    idp.provision = { enabled: false };
    ctx.db.close();
  });

  function portals(token?: string) {
    const req = request(ctx.app).get(`${BASE}/auth/apply-portals`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  }

  it("asks the identity API for the member's apply portals, by email, with the provisioning key", async () => {
    seedUser(ctx.db, { id: 'u_hm', email: 'hm@artpark.in', persona: 'hiring_manager' });
    const res = await portals(tokenFor('hiring_manager', 'u_hm'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ roles: ['leadership', 'admin'] });
    const [url, init] = portalsFetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${IDENTITY_API_URL}/auth/provision/portals`);
    expect(new Headers(init?.headers).get('x-provision-key')).toBe(PROVISION_KEY);
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'hm@artpark.in' });
  });

  it('identity API down, or a candidate → no portals; no token → 401', async () => {
    seedUser(ctx.db, { id: 'u_hm', email: 'hm@artpark.in', persona: 'hiring_manager' });
    portalsFetch.mockResolvedValueOnce(Response.json({ error: 'boom' }, { status: 502 }));
    expect((await portals(tokenFor('hiring_manager', 'u_hm'))).body).toEqual({ roles: [] });
    expect((await portals(tokenFor('candidate', 'c_1'))).body).toEqual({ roles: [] });
    expect((await portals()).status).toBe(401);
  });
});

describe('refresh + me', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => {
    ctx.db.close();
  });

  function auditRows(action: string) {
    return ctx.db
      .prepare('SELECT actor_id, persona FROM audit_log WHERE action = ? ORDER BY created_at')
      .all(action) as { actor_id: string; persona: string }[];
  }

  it('refresh with a valid token → a new session that authenticates /auth/me as the same subject', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/auth/refresh`)
      .set('Authorization', `Bearer ${tokenFor('hr', 'u_hr')}`);
    expect(res.status).toBe(200);
    const refreshed = body<AuthSession>(res);
    expect(refreshed.principal.persona).toBe('hr');
    expect(auditRows('token.refresh')).toEqual([{ actor_id: 'u_hr', persona: 'hr' }]);

    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${refreshed.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me)).toMatchObject({ persona: 'hr', userId: 'u_hr' });
  });

  it('a CANDIDATE can refresh, and the refreshed token authenticates /auth/me as that candidate', async () => {
    const refreshed = body<AuthSession>(
      await request(ctx.app)
        .post(`${BASE}/auth/refresh`)
        .set('Authorization', `Bearer ${tokenFor('candidate', 'c_ref')}`),
    );
    expect(refreshed.principal).toMatchObject({ persona: 'candidate', candidateId: 'c_ref' });

    const me = await request(ctx.app)
      .get(`${BASE}/auth/me`)
      .set('Authorization', `Bearer ${refreshed.token}`);
    expect(me.status).toBe(200);
    expect(body<Principal>(me).candidateId).toBe('c_ref');
    expect(auditRows('token.refresh')).toEqual([{ actor_id: 'c_ref', persona: 'candidate' }]);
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
