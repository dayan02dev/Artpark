/**
 * exchangeIdentitySession — how a verified ARTPARK identity resolves to a portal principal.
 * careers: the linked candidate, else the email match (linked now; relinked when it pointed at another
 * identity), else a fresh linked shell. hiring: the staff row resolved the same way, else 403
 * NO_PORTAL_ACCESS — a hiring sign-in never creates anyone. Token verification with Supabase is
 * covered over HTTP in api/auth.test.ts.
 *
 * staffPasswordSignIn / requestStaffOtp — the identity-linking edge cases of the staff doors (relink,
 * already linked) and how outbound failures surface; the main flows are covered over HTTP in
 * api/auth.test.ts. Supabase and the identity API are stubbed through global `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Db } from '../db/index.js';
import type { Config } from '../config.js';
import type { Persona } from '../auth/principal.js';
import { makeTestContext, seedUser } from '../test-support/harness.js';
import { createCandidateShell } from '../repositories/candidates.repo.js';
import { ApiError } from '../http/errors.js';
import { exchangeIdentitySession, requestStaffOtp, staffPasswordSignIn } from './auth.service.js';

vi.mock('../config.js', async (orig) => {
  const actual = await orig<{ config: Config }>();
  return {
    config: {
      ...actual.config,
      SUPABASE: { enabled: true, url: 'https://idp.test', anonKey: 'anon-key' },
      IDENTITY_PROVISION: { enabled: true, url: 'https://identity.test', key: 'provision-key' },
    },
  };
});

/** Assert that `fn` throws an `ApiError` with the given status and code. */
function expectApiError(fn: () => unknown, status: number, code: string): void {
  try {
    fn();
    expect.unreachable('expected an ApiError to be thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status, code });
  }
}

describe('exchangeIdentitySession', () => {
  let db: Db;
  beforeEach(() => {
    db = makeTestContext().db;
  });
  afterEach(() => {
    db.close();
  });

  function audits(action: string) {
    return (
      db
        .prepare(
          'SELECT actor_id, persona, entity_type, entity_id, payload_json FROM audit_log WHERE action = ?',
        )
        .all(action) as {
        actor_id: string | null;
        persona: string | null;
        entity_type: string;
        entity_id: string;
        payload_json: string | null;
      }[]
    ).map(({ payload_json, ...row }) => ({
      ...row,
      payload: payload_json ? (JSON.parse(payload_json) as unknown) : null,
    }));
  }

  function candidates() {
    return db.prepare('SELECT id, email, auth_user_id FROM candidates').all() as {
      id: string;
      email: string;
      auth_user_id: string | null;
    }[];
  }

  function linkedIdentity(table: 'users' | 'candidates', id: string): string | null {
    return (
      db.prepare(`SELECT auth_user_id FROM ${table} WHERE id = ?`).get(id) as {
        auth_user_id: string | null;
      }
    ).auth_user_id;
  }

  describe('careers', () => {
    it('first sign-in creates a draft candidate linked to the identity, with a valid profile skeleton', () => {
      const session = exchangeIdentitySession(
        db,
        { id: 'idp-1', email: ' Ada@Example.com ' },
        'careers',
      );
      const id = session.principal.candidateId!;
      expect(session.principal.persona).toBe('candidate');
      expect(candidates()).toEqual([{ id, email: 'ada@example.com', auth_user_id: 'idp-1' }]);

      const row = db
        .prepare(
          'SELECT status, consent, profile_json, job_families_json, hide_from_json FROM candidates WHERE id = ?',
        )
        .get(id) as Record<string, string | number>;
      expect(row).toMatchObject({
        status: 'draft',
        consent: 0,
        job_families_json: '[]',
        hide_from_json: '[]',
      });
      expect(JSON.parse(row['profile_json'] as string)).toEqual({
        id,
        status: 'draft',
        email: 'ada@example.com',
      });

      const subject = {
        actor_id: id,
        persona: 'candidate',
        entity_type: 'candidate',
        entity_id: id,
      };
      expect(audits('candidate.created')).toEqual([{ ...subject, payload: null }]);
      expect(audits('identity.login')).toEqual([{ ...subject, payload: null }]);
    });

    it('links an existing email-only candidate instead of creating a duplicate', () => {
      const existing = createCandidateShell(db, { email: 'imported@example.com' });

      const session = exchangeIdentitySession(
        db,
        { id: 'idp-2', email: 'Imported@example.com' },
        'careers',
      );
      expect(session.principal.candidateId).toBe(existing.id);
      expect(candidates()).toEqual([
        { id: existing.id, email: 'imported@example.com', auth_user_id: 'idp-2' },
      ]);
      expect(audits('identity.linked')).toEqual([
        {
          actor_id: existing.id,
          persona: 'candidate',
          entity_type: 'candidate',
          entity_id: existing.id,
          payload: { authUserId: 'idp-2' },
        },
      ]);
      expect(audits('candidate.created')).toEqual([]);
    });

    it('a later sign-in resolves by the linked identity even after the email changed at the provider', () => {
      const first = exchangeIdentitySession(
        db,
        { id: 'idp-3', email: 'old@example.com' },
        'careers',
      );
      const second = exchangeIdentitySession(
        db,
        { id: 'idp-3', email: 'new@example.com' },
        'careers',
      );
      expect(second.principal.candidateId).toBe(first.principal.candidateId);
      expect(candidates()).toHaveLength(1);
    });

    it('relinks a candidate whose email the provider verified for a DIFFERENT identity', () => {
      const existing = createCandidateShell(db, {
        email: 'moved@example.com',
        authUserId: 'idp-old',
      });

      const session = exchangeIdentitySession(
        db,
        { id: 'idp-new', email: 'moved@example.com' },
        'careers',
      );
      expect(session.principal.candidateId).toBe(existing.id);
      expect(linkedIdentity('candidates', existing.id)).toBe('idp-new');
      expect(audits('identity.relinked')).toEqual([
        expect.objectContaining({
          entity_id: existing.id,
          payload: { authUserId: 'idp-new', previousAuthUserId: 'idp-old' },
        }),
      ]);
    });
  });

  describe('hiring', () => {
    it.each<Persona>(['hr', 'hiring_manager'])(
      'links a %s staff row by verified email, then resolves it by identity',
      (persona) => {
        seedUser(db, { id: 'u_staff', email: 'staff@artpark.in', persona });

        const session = exchangeIdentitySession(
          db,
          { id: 'idp-staff', email: 'STAFF@artpark.in' },
          'hiring',
        );
        expect(session.principal).toMatchObject({ persona, userId: 'u_staff' });
        expect(linkedIdentity('users', 'u_staff')).toBe('idp-staff');
        expect(audits('identity.linked')).toEqual([
          {
            actor_id: 'u_staff',
            persona,
            entity_type: 'user',
            entity_id: 'u_staff',
            payload: { authUserId: 'idp-staff' },
          },
        ]);

        // Email changed at the provider: the identity link still finds the same staff row.
        const again = exchangeIdentitySession(
          db,
          { id: 'idp-staff', email: 'renamed@artpark.in' },
          'hiring',
        );
        expect(again.principal.userId).toBe('u_staff');
        expect(audits('identity.login')).toHaveLength(2);
        expect(candidates()).toEqual([]); // a hiring sign-in never mints a candidate
      },
    );

    it('relinks a staff row whose email the provider verified for a DIFFERENT identity', () => {
      seedUser(db, { id: 'u_hr', email: 'hr@artpark.in', persona: 'hr' });
      db.prepare(`UPDATE users SET auth_user_id = 'idp-old' WHERE id = 'u_hr'`).run();

      const session = exchangeIdentitySession(
        db,
        { id: 'idp-new', email: 'hr@artpark.in' },
        'hiring',
      );
      expect(session.principal.userId).toBe('u_hr');
      expect(linkedIdentity('users', 'u_hr')).toBe('idp-new');
      expect(audits('identity.relinked')).toEqual([
        expect.objectContaining({
          entity_id: 'u_hr',
          payload: { authUserId: 'idp-new', previousAuthUserId: 'idp-old' },
        }),
      ]);
    });

    it('refuses an identity with no staff row (403 NO_PORTAL_ACCESS, audited) and creates no one', () => {
      expectApiError(
        () => exchangeIdentitySession(db, { id: 'idp-x', email: 'Someone@example.com' }, 'hiring'),
        403,
        'NO_PORTAL_ACCESS',
      );

      expect(db.prepare('SELECT COUNT(*) n FROM users').get()).toEqual({ n: 0 });
      expect(candidates()).toEqual([]);
      expect(audits('identity.login_denied')).toEqual([
        {
          actor_id: null,
          persona: null,
          entity_type: 'email',
          entity_id: 'someone@example.com',
          payload: { reason: 'no_staff_user', authUserId: 'idp-x' },
        },
      ]);
    });

    it.each<Persona>(['finance', 'interviewer', 'marketing', 'candidate'])(
      'refuses a %s users row (persona not admitted) without linking it',
      (persona) => {
        seedUser(db, { id: 'u_other', email: 'other@artpark.in', persona });

        expectApiError(
          () => exchangeIdentitySession(db, { id: 'idp-o', email: 'other@artpark.in' }, 'hiring'),
          403,
          'NO_PORTAL_ACCESS',
        );
        expect(linkedIdentity('users', 'u_other')).toBeNull();
        expect(audits('identity.login_denied')).toEqual([
          expect.objectContaining({
            actor_id: 'u_other',
            persona,
            payload: { reason: 'persona_not_permitted', authUserId: 'idp-o' },
          }),
        ]);
      },
    );
  });
});

describe('staff sign-in doors', () => {
  const PASSWORD = 'Hr#Issued2026';
  const PROVISION_URL = 'https://identity.test/auth/provision';
  const OTP_URL = 'https://idp.test/auth/v1/otp';
  let db: Db;
  let fetchMock: Mock<typeof fetch>;
  /** The stubbed outbound answers; Supabase refuses every password grant. */
  let provisionReply: () => Response;
  let otpReply: () => Response;

  beforeEach(() => {
    db = makeTestContext().db;
    seedUser(db, { id: 'u_hr', email: 'hr@artpark.in', persona: 'hr', password: PASSWORD });
    provisionReply = () => Response.json({ id: 'idp-hr', created: false, password_copied: false });
    otpReply = () => Response.json({});
    fetchMock = vi.fn<typeof fetch>((input) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url === PROVISION_URL) return Promise.resolve(provisionReply());
      if (url === OTP_URL) return Promise.resolve(otpReply());
      return Promise.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  function staffRow() {
    return db.prepare(`SELECT auth_user_id, password_hash FROM users WHERE id = 'u_hr'`).get() as {
      auth_user_id: string | null;
      password_hash: string | null;
    };
  }

  function linkAudits() {
    return db
      .prepare(
        `SELECT action, payload_json FROM audit_log WHERE action IN ('identity.linked', 'identity.relinked')`,
      )
      .all() as { action: string; payload_json: string }[];
  }

  it('HR password: relinks a row linked to a DIFFERENT identity, keeps the hash when nothing was copied', async () => {
    db.prepare(`UPDATE users SET auth_user_id = 'idp-old' WHERE id = 'u_hr'`).run();
    const hash = staffRow().password_hash;

    const session = await staffPasswordSignIn(db, 'hr@artpark.in', PASSWORD);
    expect(session.principal.userId).toBe('u_hr');
    expect(staffRow()).toEqual({ auth_user_id: 'idp-hr', password_hash: hash });
    expect(linkAudits()).toEqual([
      {
        action: 'identity.relinked',
        payload_json: JSON.stringify({ authUserId: 'idp-hr', previousAuthUserId: 'idp-old' }),
      },
    ]);
  });

  it('HR password: a row already linked to the issued identity is not re-linked', async () => {
    db.prepare(`UPDATE users SET auth_user_id = 'idp-hr' WHERE id = 'u_hr'`).run();

    await staffPasswordSignIn(db, 'hr@artpark.in', PASSWORD);
    expect(staffRow().auth_user_id).toBe('idp-hr');
    expect(linkAudits()).toEqual([]);
  });

  it('code request: a failing Supabase send is swallowed (still "sent"); a 429 surfaces', async () => {
    otpReply = () => new Response('upstream error', { status: 500 });
    await expect(requestStaffOtp(db, 'hr@artpark.in')).resolves.toEqual({ sent: true });

    otpReply = () => new Response('', { status: 429 });
    await expect(requestStaffOtp(db, 'hr@artpark.in')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
  });

  it('code request: the code is still sent when issuing the identity fails (row stays unlinked)', async () => {
    provisionReply = () => new Response('boom', { status: 502 });

    await expect(requestStaffOtp(db, 'hr@artpark.in')).resolves.toEqual({ sent: true });
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([PROVISION_URL, OTP_URL]);
    expect(staffRow().auth_user_id).toBeNull();
  });
});
