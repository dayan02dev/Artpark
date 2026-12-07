/**
 * The client's result type. Every call returns an `ApiResult<T>` — a discriminated union the
 * caller branches on via `.ok`. Errors (the contract `{ error: { code, message } }` envelope, or a
 * transport failure) are RETURNED, never thrown, so consumers have exactly one code path and no
 * try/catch. The error shape reuses `@artpark/shared-types`' `ApiError` — no duplicated types.
 */
import type { ApiError } from '@artpark/shared-types';

/** The inner `{ code, message }` of the contract error envelope. */
export type ApiErrorBody = ApiError['error'];

/** A successful response. `status` is the HTTP status; `data` is the typed response body. */
export interface ApiOk<T> {
  ok: true;
  status: number;
  data: T;
}

/** A failed response — an API error envelope or a synthesized transport error. `status` is 0 when there was no HTTP response. */
export interface ApiErr {
  ok: false;
  status: number;
  error: ApiErrorBody;
}

export type ApiResult<T> = ApiOk<T> | ApiErr;

/** Synthetic error code used when the request never produced an HTTP response (network/CORS/parse). */
export const NETWORK_ERROR = 'NETWORK_ERROR' as const;

export function ok<T>(status: number, data: T): ApiOk<T> {
  return { ok: true, status, data };
}

export function err(status: number, error: ApiErrorBody): ApiErr {
  return { ok: false, status, error };
}

/** Build a transport-level failure result (no HTTP response was received). */
export function networkErr(message: string): ApiErr {
  return { ok: false, status: 0, error: { code: NETWORK_ERROR, message } };
}
