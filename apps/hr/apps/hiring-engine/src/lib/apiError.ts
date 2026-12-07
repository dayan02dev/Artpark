/**
 * Query-layer error handling for the hiring app.
 *
 * The api-client RETURNS errors (`{ ok:false, status, error:{code,message} }`); TanStack Query needs a
 * THROWN error to populate its error channel. Hooks historically threw a bare `Error(message)`, which
 * DROPPED the HTTP status — so the retry layer couldn't tell a 403 (never retry) from a 503 (retry) and
 * the UI couldn't distinguish "forbidden" from "server down". `ApiRequestError` preserves both.
 */
import type { ApiResult } from '@artpark/api-client';

/** A thrown API error that carries the HTTP status + the contract error code, for retry + UX branching. */
export class ApiRequestError extends Error {
  /** HTTP status (0 for a transport/network failure — no response). */
  readonly status: number;
  /** The contract error `code` (e.g. `FORBIDDEN`, `NOT_FOUND`), or `NETWORK_ERROR`. */
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }

  /** True for a client error (4xx) — a deterministic failure that must NOT be retried. */
  get isClientError(): boolean {
    return this.status >= 400 && this.status < 500;
  }
  get isForbidden(): boolean {
    return this.status === 403;
  }
  get isNotFound(): boolean {
    return this.status === 404;
  }
  get isUnauthorized(): boolean {
    return this.status === 401;
  }
}

/** Unwrap a successful `ApiResult`, or throw an `ApiRequestError` carrying the status + code. */
export function unwrap<T>(res: ApiResult<T>): T {
  if (res.ok) return res.data;
  throw new ApiRequestError(res.status, res.error.code, res.error.message);
}

/**
 * TanStack Query `retry` predicate: NEVER retry a 4xx (a deterministic client error — 401/403/404/409/
 * 422 won't succeed on a re-try and just hammers the server). Retry a transport/5xx failure once. This
 * is the fix for the "8× 403" storm — one failed request, not eight.
 */
export function retryOnlyServerErrors(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiRequestError && error.isClientError) return false;
  return failureCount < 1;
}
