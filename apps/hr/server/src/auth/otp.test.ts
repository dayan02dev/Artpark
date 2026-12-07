import { describe, expect, it } from 'vitest';
import { generateOtp, hashOtp, verifyOtp, OTP_LENGTH } from './otp.js';

describe('otp codes', () => {
  it('generates a zero-padded numeric code of the configured length', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateOtp();
      expect(code).toMatch(new RegExp(`^\\d{${OTP_LENGTH}}$`));
    }
  });

  it('hashes to a stable sha256 hex and never stores plaintext', () => {
    const h = hashOtp('123456');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('123456');
    expect(hashOtp('123456')).toBe(h); // deterministic
  });

  it('verifies a code against its hash and rejects a wrong code', () => {
    const h = hashOtp('048213');
    expect(verifyOtp('048213', h)).toBe(true);
    expect(verifyOtp('000000', h)).toBe(false);
  });

  it('rejects against a malformed stored hash without throwing', () => {
    expect(verifyOtp('048213', 'short')).toBe(false);
    expect(verifyOtp('048213', '')).toBe(false);
  });
});
