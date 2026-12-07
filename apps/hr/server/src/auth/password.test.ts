import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies a correct password against its own hash', () => {
    const stored = hashPassword('artpark-dev');
    expect(verifyPassword('artpark-dev', stored)).toBe(true);
  });

  it('rejects a wrong password', () => {
    const stored = hashPassword('artpark-dev');
    expect(verifyPassword('wrong', stored)).toBe(false);
  });

  it('produces a salted salt:hash (different hashes for the same password)', () => {
    const a = hashPassword('same');
    const b = hashPassword('same');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
    expect(verifyPassword('same', a)).toBe(true);
    expect(verifyPassword('same', b)).toBe(true);
  });

  it('returns false (no throw) for null/empty/malformed stored hashes', () => {
    expect(verifyPassword('x', null)).toBe(false);
    expect(verifyPassword('x', undefined)).toBe(false);
    expect(verifyPassword('x', '')).toBe(false);
    expect(verifyPassword('x', 'no-colon')).toBe(false);
    expect(verifyPassword('x', 'salt:not-hex-zz')).toBe(false);
    expect(verifyPassword('x', 'salt:abcd')).toBe(false); // wrong length
  });

  it('matches the scheme used by the seed (salt:hash hex, keylen 64 → 128 hex chars)', () => {
    const stored = hashPassword('demo');
    const hex = stored.split(':')[1] ?? '';
    expect(hex).toHaveLength(128);
  });
});
