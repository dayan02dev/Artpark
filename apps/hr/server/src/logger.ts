/**
 * Minimal logging seam. One place the server writes to stderr/stdout, so a real structured logger
 * can replace it later without touching call sites. Silent under `NODE_ENV=test` to keep the test
 * output clean.
 */
import { config } from './config.js';

// This module is the single console boundary; everywhere else routes through it.

/** Log a server-side error (never sent to the client). */
export function logError(context: string, err: unknown): void {
  if (config.NODE_ENV === 'test') return;
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[error] ${context}: ${detail}`);
}

/** Log an informational line (startup, etc.). */
export function logInfo(message: string): void {
  if (config.NODE_ENV === 'test') return;
  console.log(`[info] ${message}`);
}
