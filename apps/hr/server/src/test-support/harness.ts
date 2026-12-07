/**
 * Shared test harness: an in-memory DB (migrated) + the real app factory, so suites exercise the
 * actual middleware stack via supertest. Also re-exports `signToken` for minting principal tokens.
 */
import type { Express } from 'express';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { createApp } from '../app.js';
import { signToken } from '../auth/jwt.js';
import { hashPassword } from '../auth/password.js';
import { __resetAllRateLimits } from '../http/rate-limit.js';
import type { Persona } from '../auth/principal.js';

export interface TestContext {
  db: Db;
  app: Express;
}

/**
 * Fresh in-memory DB + migrated schema + app. Call `db.close()` in afterEach if desired.
 *
 * Also clears the process-wide /auth rate-limit counters: those limiters are module-level
 * singletons, so without this reset each supertest case (same loopback IP) would accumulate hits
 * across the whole file and eventually 429 unrelated tests. Production is unaffected.
 */
export function makeTestContext(): TestContext {
  __resetAllRateLimits();
  const db = openDb(':memory:');
  runMigrations(db);
  const app = createApp({ db });
  return { db, app };
}

/** Mint a bearer token string for a persona + subject id (defaults to a stable id per persona). */
export function tokenFor(persona: Persona, sub = `${persona}_test`): string {
  return signToken({ sub, persona });
}

/** Convenience: the Authorization header value for a persona. */
export function authHeader(persona: Persona, sub?: string): string {
  return `Bearer ${tokenFor(persona, sub)}`;
}

/** supertest types `res.body` as `any`; this narrows it for assertions without unsafe access. */
export function body<T = unknown>(res: { body: unknown }): T {
  return res.body as T;
}

/** The error envelope shape, for typing failure-response bodies in tests. */
export interface ErrorBody {
  error: { code: string; message: string };
}

/** Insert a staff user (with a password hash) for auth tests. Returns the user id. */
export function seedUser(
  db: Db,
  params: { id?: string; email: string; persona: Persona; password?: string },
): string {
  const id = params.id ?? `${params.persona}_test`;
  const passwordHash = params.password ? hashPassword(params.password) : null;
  db.prepare(
    `INSERT INTO users (id, email, name, persona, password_hash, created_at, updated_at)
     VALUES (@id, @email, @name, @persona, @password_hash, @now, @now)`,
  ).run({
    id,
    email: params.email.toLowerCase(),
    name: `${params.persona} user`,
    persona: params.persona,
    password_hash: passwordHash,
    now: '2026-01-01T00:00:00.000Z',
  });
  return id;
}
