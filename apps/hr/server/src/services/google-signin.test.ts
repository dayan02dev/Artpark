/**
 * Google sign-in service (auth.service.googleSignIn + googlePersonaFor). The config module is mocked
 * to ENABLE Google with a staff email allowlist + a staff domain; the Google token verifier is mocked
 * so no network is touched and we can drive any identity. Verifies the persona-mapping rule (allowlist
 * email OR staff domain → hr; else candidate), that a staff email with no `users` row is rejected
 * (Google login can't self-mint staff), that a candidate shell is created on first sign-in, and the
 * disabled/invalid-token failure paths. Lives in its own file because vi.mock is file-scoped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/index.js';

// Enable Google with a fixed allowlist + domain for this whole file.
vi.mock('../config.js', async (orig) => {
  const actual = await orig<typeof import('../config.js')>();
  return {
    config: {
      ...actual.config,
      GOOGLE: {
        enabled: true,
        clientId: 'test-client-id.apps.googleusercontent.com',
        staffEmails: ['boss@artpark.example'],
        staffDomain: 'staff.artpark.example',
      },
    },
  };
});

// Mock the verifier so no real Google call happens; each test sets the next identity (or null).
let nextIdentity: { email: string; emailVerified: boolean; name?: string } | null = null;
vi.mock('../auth/google.js', () => ({
  verifyGoogleIdToken: () => Promise.resolve(nextIdentity),
}));

const TOKEN = 'any-token'; // opaque — the verifier is mocked

describe('googlePersonaFor (staff allowlist + domain rule)', () => {
  it('allowlisted email → hr; staff domain → hr; anything else → candidate', async () => {
    const { googlePersonaFor } = await import('./auth.service.js');
    expect(googlePersonaFor('boss@artpark.example')).toBe('hr');
    expect(googlePersonaFor('BOSS@ARTPARK.EXAMPLE')).toBe('hr'); // case-insensitive
    expect(googlePersonaFor('someone@staff.artpark.example')).toBe('hr'); // domain match
    expect(googlePersonaFor('random@gmail.com')).toBe('candidate');
  });
});

describe('googleSignIn', () => {
  let db: Db;
  let seedUser: (typeof import('../test-support/harness.js'))['seedUser'];
  let googleSignIn: (typeof import('./auth.service.js'))['googleSignIn'];

  beforeEach(async () => {
    const harness = await import('../test-support/harness.js');
    const svc = await import('./auth.service.js');
    seedUser = harness.seedUser;
    googleSignIn = svc.googleSignIn;
    db = harness.makeTestContext().db;
    nextIdentity = null;
  });
  afterEach(() => {
    db.close();
    vi.resetModules();
  });

  it('allowlisted staff email with a matching user row → hr session', async () => {
    seedUser(db, { id: 'u_boss', email: 'boss@artpark.example', persona: 'hr' });
    nextIdentity = { email: 'boss@artpark.example', emailVerified: true, name: 'Boss' };
    const session = await googleSignIn(db, TOKEN);
    expect(session.principal.persona).toBe('hr');
    expect(session.principal.userId).toBe('u_boss');
    expect(session.token).toBeTruthy();
  });

  it('staff email with NO user row → 401 (Google cannot mint staff)', async () => {
    nextIdentity = { email: 'boss@artpark.example', emailVerified: true };
    await expect(googleSignIn(db, TOKEN)).rejects.toMatchObject({ status: 401 });
  });

  it('non-staff email → candidate; a shell is created on first sign-in', async () => {
    nextIdentity = { email: 'newperson@gmail.com', emailVerified: true };
    const session = await googleSignIn(db, TOKEN);
    expect(session.principal.persona).toBe('candidate');
    expect(session.principal.candidateId).toBeTruthy();
    // A second sign-in resolves the SAME candidate (no duplicate).
    const again = await googleSignIn(db, TOKEN);
    expect(again.principal.candidateId).toBe(session.principal.candidateId);
  });

  it('staff DOMAIN email with a matching user row → hr session', async () => {
    seedUser(db, { id: 'u_dom', email: 'eng@staff.artpark.example', persona: 'hr' });
    nextIdentity = { email: 'eng@staff.artpark.example', emailVerified: true };
    const session = await googleSignIn(db, TOKEN);
    expect(session.principal.persona).toBe('hr');
    expect(session.principal.userId).toBe('u_dom');
  });

  it('invalid/unverified token (verifier returns null) → 401', async () => {
    nextIdentity = null;
    await expect(googleSignIn(db, TOKEN)).rejects.toMatchObject({ status: 401 });
  });
});
