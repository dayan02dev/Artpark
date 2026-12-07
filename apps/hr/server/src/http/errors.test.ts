import { describe, expect, it } from 'vitest';
import { ApiError, errorEnvelope } from './errors.js';

/**
 * The ApiError factories are the contract's status/code vocabulary. A wrong default status here
 * silently mislabels every error that uses it, so we pin each factory's (status, code) pair.
 */
describe('ApiError factories', () => {
  const cases: Array<[() => ApiError, number, string]> = [
    [() => ApiError.badRequest(), 400, 'BAD_REQUEST'],
    [() => ApiError.validation(), 400, 'VALIDATION_ERROR'],
    [() => ApiError.unauthorized(), 401, 'UNAUTHORIZED'],
    [() => ApiError.forbidden(), 403, 'FORBIDDEN'],
    [() => ApiError.notFound(), 404, 'NOT_FOUND'],
    [() => ApiError.conflict(), 409, 'CONFLICT'],
    [() => ApiError.unprocessable(), 422, 'UNPROCESSABLE'],
    [() => ApiError.tooManyRequests(), 429, 'RATE_LIMITED'],
    [() => ApiError.notImplemented(), 501, 'NOT_IMPLEMENTED'],
    [() => ApiError.internal(), 500, 'INTERNAL'],
  ];

  it.each(cases)('pins the factory to (status, code)', (make, status, code) => {
    const err = make();
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(status);
    expect(err.code).toBe(code);
  });

  it('renders toEnvelope() as { error: { code, message } }', () => {
    const err = ApiError.conflict('Already applied', 'ALREADY_APPLIED');
    expect(err.toEnvelope()).toEqual({
      error: { code: 'ALREADY_APPLIED', message: 'Already applied' },
    });
  });

  it('accepts a custom code + message override on a factory', () => {
    const err = ApiError.unprocessable('Bad transition', 'INVALID_TRANSITION');
    expect(err.status).toBe(422);
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(err.message).toBe('Bad transition');
  });

  it('errorEnvelope() builds a bare envelope for non-ApiError paths', () => {
    expect(errorEnvelope('NOT_FOUND', 'Resource not found')).toEqual({
      error: { code: 'NOT_FOUND', message: 'Resource not found' },
    });
  });
});
