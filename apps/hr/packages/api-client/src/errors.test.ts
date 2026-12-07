import { describe, expect, it } from 'vitest';
import { isApiError, isErr, isNetworkError } from './errors.js';
import { err, networkErr, ok, type ApiResult } from './result.js';

describe('isApiError', () => {
  it('accepts a well-formed contract envelope', () => {
    expect(isApiError({ error: { code: 'X', message: 'y' } })).toBe(true);
  });
  it('rejects non-envelopes', () => {
    expect(isApiError(null)).toBe(false);
    expect(isApiError({})).toBe(false);
    expect(isApiError({ error: {} })).toBe(false);
    expect(isApiError({ error: { code: 1, message: 'y' } })).toBe(false);
    expect(isApiError('nope')).toBe(false);
  });
});

describe('result narrowing', () => {
  it('isErr narrows to the failure branch', () => {
    const good: ApiResult<number> = ok(200, 5);
    const bad: ApiResult<number> = err(404, { code: 'NOT_FOUND', message: 'no' });
    expect(isErr(good)).toBe(false);
    expect(isErr(bad)).toBe(true);
    if (isErr(bad)) expect(bad.error.code).toBe('NOT_FOUND');
  });

  it('isNetworkError distinguishes transport failures from API errors', () => {
    expect(isNetworkError(networkErr('down'))).toBe(true);
    expect(isNetworkError(err(500, { code: 'INTERNAL', message: 'x' }))).toBe(false);
    expect(isNetworkError(ok(200, 1))).toBe(false);
  });
});
