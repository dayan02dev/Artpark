/**
 * scripts/db-path.mjs — resolve the ONE on-disk SQLite file the running app actually uses.
 *
 * This is genuinely fiddly, so it lives in one place. The server npm scripts launch from the `server/`
 * workspace with `--env-file-if-exists=../.env`, and the repo-root `.env` sets a RELATIVE
 * `DATABASE_PATH=./server/db/artpark.db`. Resolved from the server cwd that becomes
 * `server/server/db/artpark.db` — NOT `server/db/artpark.db` (which is a stale seed DB). These
 * root-level scripts don't inherit that env, so we reproduce the exact resolution here: read the
 * repo-root `.env`, and resolve DATABASE_PATH relative to `server/`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..');

/** Minimal .env reader — just enough to pull DATABASE_PATH (no deps, ignores comments/quotes). */
function readEnvValue(key) {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return undefined;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/i);
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '').trim();
  }
  return undefined;
}

/** The absolute path to the live app DB — process.env wins, then .env, then the on-disk default. */
export function resolveLiveDbPath() {
  const fromEnv = process.env['DATABASE_PATH'] ?? readEnvValue('DATABASE_PATH');
  // DATABASE_PATH is resolved relative to the SERVER workspace cwd (that's where the server runs).
  if (fromEnv) return resolve(REPO_ROOT, 'server', fromEnv);
  return resolve(REPO_ROOT, 'server', 'db', 'artpark.db');
}
