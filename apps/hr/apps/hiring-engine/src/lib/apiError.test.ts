import { describe, it, expect } from 'vitest';
import type { ApiResult } from '@artpark/api-client';
import { ApiRequestError, retryOnlyServerErrors, unwrap } from './apiError.js';

// `ok`/`err`/`networkErr` are intentionally NOT exported from the api-client; ApiResult is a plain
// structural union, so build the fixtures inline.
const ok = <T>(status: number, data: T): ApiResult<T> => ({ ok: true, status, data });
const err = (status: number, error: { code: string; message: string }): ApiResult<never> => ({
  ok: false,
  status,
  error,
});
const networkErr = (message: string): ApiResult<never> => ({
  ok: false,
  status: 0,
  error: { code: 'NETWORK_ERROR', message },
});

describe('ApiRequestError', () => {
  it('carries the status + code and classifies client errors', () => {
    const e = new ApiRequestError(403, 'FORBIDDEN', 'nope');
    expect(e.status).toBe(403);
    expect(e.code).toBe('FORBIDDEN');
    expect(e.isForbidden).toBe(true);
    expect(e.isClientError).toBe(true);
    expect(new ApiRequestError(404, 'NOT_FOUND', 'x').isNotFound).toBe(true);
    expect(new ApiRequestError(500, 'INTERNAL', 'x').isClientError).toBe(false);
    expect(new ApiRequestError(0, 'NETWORK_ERROR', 'x').isClientError).toBe(false);
  });
});

describe('unwrap', () => {
  it('returns data on ok, throws an ApiRequestError (status + code) on err', () => {
    expect(unwrap(ok(200, { a: 1 }))).toEqual({ a: 1 });
    try {
      unwrap(err(403, { code: 'FORBIDDEN', message: 'nope' }));
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ApiRequestError);
      expect((e as ApiRequestError).status).toBe(403);
      expect((e as ApiRequestError).code).toBe('FORBIDDEN');
    }
  });

  it('preserves status 0 for a transport failure', () => {
    try {
      unwrap(networkErr('fetch failed'));
    } catch (e) {
      expect((e as ApiRequestError).status).toBe(0);
    }
  });
});

describe('retryOnlyServerErrors (the retry-storm fix)', () => {
  it('NEVER retries a 4xx — 401/403/404/409/422 (a re-try can only hammer, never help)', () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      const e = new ApiRequestError(status, 'X', 'x');
      expect(retryOnlyServerErrors(0, e), `${status} must not retry`).toBe(false);
    }
  });

  it('retries a transport/5xx failure exactly once', () => {
    const net = new ApiRequestError(0, 'NETWORK_ERROR', 'x');
    const five = new ApiRequestError(503, 'X', 'x');
    // first failure → retry; second failure → stop (one retry total).
    expect(retryOnlyServerErrors(0, net)).toBe(true);
    expect(retryOnlyServerErrors(1, net)).toBe(false);
    expect(retryOnlyServerErrors(0, five)).toBe(true);
    expect(retryOnlyServerErrors(1, five)).toBe(false);
  });

  it('does not retry a non-ApiRequestError past the first attempt (defensive)', () => {
    expect(retryOnlyServerErrors(0, new Error('weird'))).toBe(true);
    expect(retryOnlyServerErrors(1, new Error('weird'))).toBe(false);
  });
});
