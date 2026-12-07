/**
 * Google sign-in when it is NOT configured. With the default (unmocked) config there is no
 * GOOGLE_CLIENT_ID under test, so `config.GOOGLE.enabled` is false and `googleSignIn` must fail fast
 * with 503 (service unavailable) WITHOUT verifying a token — OTP/password login stays unaffected.
 * Separate file because it relies on the real (disabled) config, unlike google-signin.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { makeTestContext } from '../test-support/harness.js';
import { googleSignIn } from './auth.service.js';
import type { Db } from '../db/index.js';

describe('googleSignIn when Google is not configured', () => {
  let db: Db;
  beforeEach(() => {
    db = makeTestContext().db;
  });
  afterEach(() => {
    db.close();
  });

  it('config.GOOGLE.enabled is false under the test env', () => {
    expect(config.GOOGLE.enabled).toBe(false);
  });

  it('googleSignIn throws 503 (not configured), never touches a token', async () => {
    await expect(googleSignIn(db, 'irrelevant-token')).rejects.toMatchObject({ status: 503 });
  });
});
