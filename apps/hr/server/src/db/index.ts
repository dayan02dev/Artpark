/**
 * SQLite connection factory. The ONE place PRAGMAs are set — every connection (app or test)
 * must go through here so foreign-key enforcement and WAL are never accidentally skipped.
 *
 * `foreign_keys` is per-connection in SQLite and OFF by default; forgetting it lets orphan rows
 * insert silently. `busy_timeout` prevents `SQLITE_BUSY` throws when Vitest's parallel workers
 * touch the DB concurrently. WAL + `synchronous=NORMAL` is the standard durable-but-fast pairing.
 */
import Database, { type Database as Db } from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { config } from '../config.js';

export type { Db };

/**
 * Default on-disk location — resolved relative to THIS module (`server/src/db/` → `server/db/`), not
 * `process.cwd()`, so `npm run seed` lands the same file whether invoked from the repo root or the
 * server workspace. Overridden by `DATABASE_PATH`; tests pass ':memory:' instead.
 */
const DEFAULT_DB_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../db/artpark.db');

/** Apply the pragmas every ARTPARK connection needs. Exported for any code that opens its own db. */
export function applyPragmas(db: Db): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
}

/**
 * Open a database at `path` (an on-disk file or ':memory:'), with pragmas applied. Creates the
 * parent directory for file paths so a fresh checkout can seed without a manual `mkdir`.
 */
export function openDb(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  applyPragmas(db);
  return db;
}

/** Open the app database using the validated `config.DATABASE_PATH` (or the default). */
export function getDb(): Db {
  return openDb(config.DATABASE_PATH ?? DEFAULT_DB_PATH);
}

/**
 * Checkpoint the WAL into the main `.db` file and close the connection — for graceful shutdown. In WAL
 * mode recent writes live in the `-wal` sidecar until a checkpoint folds them into the `.db`; folding
 * on shutdown leaves a single consistent file so a backup/restart (or an EBS snapshot on the deploy
 * host) never misses the tail of committed data. A `:memory:` db has nothing to checkpoint. Best-effort:
 * never throws (shutdown must complete even if the checkpoint fails).
 */
export function checkpointAndClose(db: Db): void {
  try {
    if (db.open) {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.close();
    }
  } catch {
    // Swallow — a failed checkpoint/close must not block process exit.
  }
}
