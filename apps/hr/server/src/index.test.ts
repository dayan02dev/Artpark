import { describe, expect, it } from 'vitest';
import { API_VERSION, describeServer } from './index.js';

describe('@artpark/server scaffold', () => {
  it('exposes the v1 API version', () => {
    expect(API_VERSION).toBe('v1');
  });

  it('describes itself including the scoring version', () => {
    expect(describeServer()).toContain('fit-v1');
  });
});
