import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { issueToken, signToken, verifyToken } from './jwt.js';

/**
 * Security-critical: an untested verify is a risk. These assert that verifyToken accepts ONLY a
 * token signed by this server with a well-formed claim set, and returns null (→ 401) for every
 * forgery/tamper/expiry/shape attack. verifyToken must never throw.
 */
describe('jwt verifyToken (security)', () => {
  it('round-trips a token signed by this server', () => {
    const claims = verifyToken(signToken({ sub: 'u_hr1', persona: 'hr' }));
    expect(claims).toEqual({ sub: 'u_hr1', persona: 'hr' });
  });

  it('rejects a token forged with a different secret (bad signature) → null', () => {
    const forged = jwt.sign({ sub: 'c1', persona: 'candidate' }, 'not-the-server-secret');
    expect(verifyToken(forged)).toBeNull();
  });

  it('rejects an alg:none / unsigned token → null', () => {
    const none = jwt.sign({ sub: 'c1', persona: 'candidate' }, '', { algorithm: 'none' });
    expect(verifyToken(none)).toBeNull();
  });

  it('rejects an expired token → null', () => {
    const expired = jwt.sign({ sub: 'c1', persona: 'candidate' }, config.JWT_SECRET, {
      expiresIn: '-1h',
    });
    expect(verifyToken(expired)).toBeNull();
  });

  it('rejects a token whose payload was tampered after signing → null', () => {
    const good = signToken({ sub: 'c1', persona: 'candidate' });
    const parts = good.split('.');
    const payload = parts[1] ?? '';
    parts[1] = payload.slice(0, -2) + (payload.slice(-2) === 'AA' ? 'BB' : 'AA');
    expect(verifyToken(parts.join('.'))).toBeNull();
  });

  it('rejects garbage / non-JWT strings → null (never throws)', () => {
    expect(verifyToken('not.a.jwt')).toBeNull();
    expect(verifyToken('')).toBeNull();
    expect(verifyToken('...')).toBeNull();
  });

  it('rejects a validly-signed token missing the persona claim → null', () => {
    const noPersona = jwt.sign({ sub: 'u1' }, config.JWT_SECRET);
    expect(verifyToken(noPersona)).toBeNull();
  });

  it('rejects a validly-signed token missing the sub claim → null', () => {
    const noSub = jwt.sign({ persona: 'hr' }, config.JWT_SECRET);
    expect(verifyToken(noSub)).toBeNull();
  });

  it('rejects a validly-signed token whose sub is not a string → null', () => {
    const numericSub = jwt.sign({ sub: 123, persona: 'hr' }, config.JWT_SECRET);
    expect(verifyToken(numericSub)).toBeNull();
  });

  it('decodes an UNKNOWN persona string (shape is valid) — authorize, not verify, denies it', () => {
    // verifyToken only vouches for signature + claim SHAPE. An unrecognised persona is a valid
    // shape, so it passes here and is rejected downstream by the CAN map (isPersonaEnabled=false).
    // This documents the trust boundary: verify != authorize.
    const unknown = jwt.sign({ sub: 'x', persona: 'root' }, config.JWT_SECRET);
    expect(verifyToken(unknown)).toEqual({ sub: 'x', persona: 'root' });
  });
});

describe('jwt issueToken (expiry)', () => {
  it('returns a real, parseable, FUTURE ISO-8601 expiresAt matching the token exp claim', () => {
    const before = Date.now();
    const { token, expiresAt } = issueToken({ sub: 'u_hr1', persona: 'hr' });

    // expiresAt is a non-empty, parseable ISO-8601 string in the future.
    expect(expiresAt).not.toBe('');
    const expMs = Date.parse(expiresAt);
    expect(Number.isNaN(expMs)).toBe(false);
    expect(new Date(expMs).toISOString()).toBe(expiresAt); // round-trips → canonical ISO
    expect(expMs).toBeGreaterThan(before);

    // It equals the token's own exp claim (×1000), i.e. it's derived from the JWT, not guessed.
    const decoded = jwt.decode(token) as { exp: number };
    expect(expMs).toBe(decoded.exp * 1000);

    // And it's ~2h out (the configured lifetime), well within a generous window.
    const twoHours = 2 * 60 * 60 * 1000;
    expect(expMs - before).toBeGreaterThan(twoHours - 60_000);
    expect(expMs - before).toBeLessThan(twoHours + 60_000);
  });
});
