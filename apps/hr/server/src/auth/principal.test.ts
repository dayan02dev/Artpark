import { describe, expect, it } from 'vitest';
import { principalActorId, type Principal } from './principal.js';

describe('principalActorId', () => {
  it('returns userId for a staff principal', () => {
    const p: Principal = { persona: 'hr', userId: 'u_hr1', capabilities: [] };
    expect(principalActorId(p)).toBe('u_hr1');
  });

  it('returns candidateId for a candidate principal', () => {
    const p: Principal = { persona: 'candidate', candidateId: 'c01', capabilities: [] };
    expect(principalActorId(p)).toBe('c01');
  });

  it('returns null when neither id slot is set (audit actor_id is nullable)', () => {
    const p: Principal = { persona: 'hr', capabilities: [] };
    expect(principalActorId(p)).toBeNull();
  });
});
