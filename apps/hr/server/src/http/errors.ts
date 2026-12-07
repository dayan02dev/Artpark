/**
 * The API error type + the canonical error envelope `{ error: { code, message } }`.
 *
 * Every non-2xx response in the contract uses this envelope (CLAUDE.md invariant). Throw an
 * `ApiError` anywhere in a handler/middleware and the terminal error handler renders it with the
 * right status + envelope. Codes are stable SCREAMING_SNAKE_CASE strings the contract documents
 * (e.g. `ALREADY_APPLIED`, `INVALID_TRANSITION`) — clients branch on `code`, never on `message`.
 */
import type { ApiError as ApiErrorEnvelope } from '@artpark/shared-types';

/** The `{ error: { code, message } }` wire shape (matches shared-types `ApiError`). */
export type ErrorEnvelope = ApiErrorEnvelope;

/** An error carrying an HTTP status and a stable client-facing code. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  /** Render as the contract error envelope. */
  toEnvelope(): ErrorEnvelope {
    return { error: { code: this.code, message: this.message } };
  }

  // ── factories (status is fixed; code defaults to a sensible per-status value) ──
  static badRequest(message = 'Bad request', code = 'BAD_REQUEST'): ApiError {
    return new ApiError(400, code, message);
  }
  static validation(message = 'Validation failed', code = 'VALIDATION_ERROR'): ApiError {
    return new ApiError(400, code, message);
  }
  static unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED'): ApiError {
    return new ApiError(401, code, message);
  }
  static forbidden(message = 'Forbidden', code = 'FORBIDDEN'): ApiError {
    return new ApiError(403, code, message);
  }
  static notFound(message = 'Not found', code = 'NOT_FOUND'): ApiError {
    return new ApiError(404, code, message);
  }
  static conflict(message = 'Conflict', code = 'CONFLICT'): ApiError {
    return new ApiError(409, code, message);
  }
  static unprocessable(message = 'Unprocessable', code = 'UNPROCESSABLE'): ApiError {
    return new ApiError(422, code, message);
  }
  static tooManyRequests(message = 'Too many requests', code = 'RATE_LIMITED'): ApiError {
    return new ApiError(429, code, message);
  }
  static notImplemented(message = 'Not implemented in v1', code = 'NOT_IMPLEMENTED'): ApiError {
    return new ApiError(501, code, message);
  }
  static internal(message = 'Internal server error', code = 'INTERNAL'): ApiError {
    return new ApiError(500, code, message);
  }
  static serviceUnavailable(
    message = 'Service unavailable',
    code = 'SERVICE_UNAVAILABLE',
  ): ApiError {
    return new ApiError(503, code, message);
  }
}

/** Build a bare envelope for a code/message pair (used by the terminal handler for non-ApiError). */
export function errorEnvelope(code: string, message: string): ErrorEnvelope {
  return { error: { code, message } };
}
