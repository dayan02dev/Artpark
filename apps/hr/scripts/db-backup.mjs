/**
 * scripts/db-backup.mjs — snapshot the app SQLite database to a timestamped file OUTSIDE the repo.
 *
 * Uses SQLite's ONLINE backup (better-sqlite3 `db.backup()`), which produces a consistent snapshot even
 * while the app has the DB open in WAL mode — safer than a raw `cp` (which can copy a torn WAL state).
 *
 * WHY this exists: the 62 imported People & Culture Lead applicants are REAL PII that lives ONLY in the
 * local DB (the raw CSV is gitignored and single-machine). A disk failure or an accidental
 * `--force-wipe-imports` seed would lose them. A backup outside the repo is the safety net. See
 * docs/RUNBOOK.md.
 *
 * Backups are written to `$ARTPARK_BACKUP_DIR` (default: `~/artpark-backups/`) — deliberately OUTSIDE
 * the repo so they are never committed (they contain the same PII as the live DB) and survive a
 * `git clean`. Restore with `scripts/db-restore.mjs`.
 *
 * Usage:
 *   node scripts/db-backup.mjs                 # snapshot the default DB
 *   ARTPARK_BACKUP_DIR=/mnt/ext node scripts/db-backup.mjs   # to an external drive
 *   DATABASE_PATH=... node scripts/db-backup.mjs             # snapshot a specific DB
 */
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { resolveLiveDbPath } from './db-path.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const dbPath = resolveLiveDbPath();
if (!existsSync(dbPath)) {
  console.error(
    `[backup] no database at ${dbPath} — nothing to back up. Run \`npm run seed\` first.`,
  );
  process.exit(1);
}

const backupDir = process.env['ARTPARK_BACKUP_DIR'] ?? join(homedir(), 'artpark-backups');
mkdirSync(backupDir, { recursive: true });

// A sortable, filesystem-safe timestamp (UTC): artpark-YYYYMMDDTHHMMSSZ.db
const stamp = new Date()
  .toISOString()
  .replace(/[-:]/g, '')
  .replace(/\.\d+Z$/, 'Z');
const outPath = join(backupDir, `artpark-${stamp}.db`);

const db = new Database(dbPath, { readonly: true });
try {
  await db.backup(outPath); // online, WAL-consistent snapshot
} finally {
  db.close();
}

const sizeKb = Math.round(statSync(outPath).size / 1024);
console.log(`[backup] ${dbPath}`);
console.log(`[backup] → ${outPath} (${sizeKb} KB)`);
console.log(`[backup] restore with:  node scripts/db-restore.mjs "${outPath}"`);
