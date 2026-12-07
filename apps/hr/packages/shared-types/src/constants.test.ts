import { describe, expect, it } from 'vitest';
import { MATCHED_THRESHOLD, SCORING_VERSION } from './constants.js';

describe('constants', () => {
  it('SCORING_VERSION is the frozen fit-v1 marker (invariant #1)', () => {
    expect(SCORING_VERSION).toBe('fit-v1');
  });

  it('MATCHED_THRESHOLD is 70 (contract FitConfig.matchedThreshold)', () => {
    expect(MATCHED_THRESHOLD).toBe(70);
  });
});
