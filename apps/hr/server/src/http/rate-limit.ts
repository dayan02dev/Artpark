/**
 * A small in-memory fixed-window rate limiter for /auth/*. Dev-grade: the store is a per-process
 * Map, so it does NOT survive restarts or coordinate across instances. On exceeding the limit it
 * responds `429` via the error envelope.
 *
 * KNOWN LIMITATIONS — all deferred to task 4.A.1 (which replaces the store):
 *   • The `hits` Map is never evicted, so a key-rotating attacker grows it unbounded (memory DoS).
 *   • IP keying relies on `req.ip`; behind a proxy this needs `app.set('trust proxy', …)` or every
 *     client collapses into one bucket. Not set in v1 (dev runs direct).
 *   • Per-IP only. A distributed attacker can mint fresh OTP codes for one victim email from many
 *     IPs; 4.A.1 should add a per-email global budget independent of IP.
 */
import type { Request, RequestHandler } from 'express';
import { ApiError } from './errors.js';

// Registry of every limiter's reset fn, so tests can clear per-process state between cases (the
// /auth limiters are module-level singletons). Not used in production request handling.
const resetFns = new Set<() => void>();

/** Test-only: clear the in-memory hit counters of every limiter created in this process. */
export function __resetAllRateLimits(): void {
  for (const reset of resetFns) reset();
}

export interface RateLimitOptions {
  /** Window length in ms. */
  windowMs: number;
  /** Max requests allowed per key per window. */
  max: number;
  /** Derives the bucket key from the request (defaults to client IP). */
  keyFn?: (req: Request) => string;
  /** Injectable clock (ms) for deterministic tests. Defaults to Date.now via a bound fn. */
  now?: () => number;
}

/** Create a rate-limit middleware with its own isolated in-memory store. */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  const { windowMs, max } = options;
  const keyFn = options.keyFn ?? ((req) => req.ip ?? 'unknown');
  const clock = options.now ?? (() => Date.now());

  // key → timestamps (ms) of hits within the current tracking horizon.
  const hits = new Map<string, number[]>();
  resetFns.add(() => hits.clear());

  return (req, _res, next) => {
    const key = keyFn(req);
    const nowMs = clock();
    const windowStart = nowMs - windowMs;

    const recent = (hits.get(key) ?? []).filter((t) => t > windowStart);
    if (recent.length >= max) {
      next(ApiError.tooManyRequests('Too many requests — please wait and try again'));
      return;
    }
    recent.push(nowMs);
    hits.set(key, recent);
    next();
  };
}
