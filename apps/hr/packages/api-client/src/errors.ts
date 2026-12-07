/**
 * Helpers for working with the error envelope on the client side. The envelope shape itself lives
 * in `@artpark/shared-types` (`ApiError`); these are runtime guards/narrowers.
 */
import type { ApiError } from '@artpark/shared-types';
import { NETWORK_ERROR, type ApiErr, type ApiResult } from './result.js';

/** True when `value` is a well-formed contract error envelope `{ error: { code, message } }`. */
export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null) return false;
  const err = (value as { error?: unknown }).error;
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

/** Narrow an `ApiResult` to its failure branch. */
export function isErr<T>(result: ApiResult<T>): result is ApiErr {
  return !result.ok;
}

/** True when the failure was a transport error rather than an API response. */
export function isNetworkError(result: ApiResult<unknown>): boolean {
  return !result.ok && result.error.code === NETWORK_ERROR;
}
