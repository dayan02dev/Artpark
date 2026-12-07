/**
 * scripts/db-restore.mjs — restore the app SQLite database from a backup made by db-backup.mjs.
 *
 * SAFETY: before overwriting the live DB it takes a `*.pre-restore` snapshot of the current file (so a
 * mistaken restore is itself reversible), then replaces the DB. It refuses to run while the DB looks
 * open (a `-wal` sidecar present) unless `--force` is passed, so you don't restore under a running app.
 *
 * Usage:
 *   node scripts/db-restore.mjs ~/artpark-backups/artpark-20260731T....db
 *   node scripts/db-restore.mjs <backup> --force     # restore even if a -wal sidecar is present
 *
 * After restoring, RESTART the app (a running server holds the old file handle / WAL). See docs/RUNBOOK.md.
 */
import { existsSync, copyFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveLiveDbPath } from './db-path.mjs';

const args = process.argv.slice(2);
const force = args.includes('--force');
const backupArg = args.find((a) => !a.startsWith('--'));

if (!backupArg) {
  console.error('[restore] usage: node scripts/db-restore.mjs <backup.db> [--force]');
  process.exit(1);
}
const backupPath = resolve(process.cwd(), backupArg);
if (!existsSync(backupPath)) {
  console.error(`[restore] backup not found: ${backupPath}`);
  process.exit(1);
}

const dbPath = resolveLiveDbPath();
const walPath = `${dbPath}-wal`;
if (existsSync(walPath) && !force) {
  console.error(
    `[restore] a WAL sidecar exists (${walPath}) — the app may be RUNNING. Stop it first, or pass --force.`,
  );
  process.exit(1);
}

// Preserve the current DB so this restore is itself reversible.
if (existsSync(dbPath)) {
  const safety = `${dbPath}.pre-restore`;
  copyFileSync(dbPath, safety);
  console.log(`[restore] saved current DB → ${safety}`);
}
// Drop stale WAL/SHM sidecars so the restored file isn't reinterpreted against an old journal.
for (const side of [`${dbPath}-wal`, `${dbPath}-shm`]) {
  if (existsSync(side)) rmSync(side);
}
copyFileSync(backupPath, dbPath);

console.log(`[restore] ${backupPath}`);
console.log(`[restore] → ${dbPath}`);
console.log('[restore] done. RESTART the app so it reopens the restored file.');
