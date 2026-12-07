/**
 * Migration runner. Applies ordered `migrations/NNN_*.sql` files inside transactions, tracking
 * which have run in a `schema_migrations` table. Idempotent: re-running applies only new files.
 *
 * `runMigrations(db)` is exported so tests can build a fresh schema on an in-memory db; a thin CLI
 * (`npm run db:migrate`) runs it against the app database.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getDb, type Db } from './index.js';
import { nowIso } from './ids.js';

/**
 * Resolve the migrations directory. The `.sql` files live in `src/db/migrations` and are NOT
 * emitted by `tsc` (it only compiles `.ts`), so a compiled run from `dist/db/` finds nothing
 * module-adjacent. We therefore prefer the module-adjacent dir (correct under `tsx`, where this
 * module IS in `src/db/`) and fall back to the `src` tree relative to `dist/db/` when compiled —
 * keeping the SQL as the single source of truth with no build-time copy step or extra dependency.
 */
function resolveMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const adjacent = join(here, 'migrations'); // src/db/migrations under tsx
  if (existsSync(adjacent)) return adjacent;
  const fromDist = join(here, '../../src/db/migrations'); // dist/db → src/db/migrations
  if (existsSync(fromDist)) return fromDist;
  return adjacent; // let readdirSync throw a clear ENOENT if neither exists
}

const MIGRATIONS_DIR = resolveMigrationsDir();

/** Applied migration filenames, in lexicographic (= execution) order. */
function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/**
 * Apply all pending migrations. Returns the versions applied this run (empty when up to date).
 * Each file runs in its own transaction so a mid-file failure rolls back cleanly.
 */
export function runMigrations(db: Db): string[] {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version    TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL
     )`,
  );

  const applied = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((r) => (r as { version: string }).version),
  );

  const record = db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)');
  const ran: string[] = [];

  for (const version of migrationFiles()) {
    if (applied.has(version)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, version), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      record.run(version, nowIso());
    })();
    ran.push(version);
  }

  return ran;
}

// CLI: migrate the app database.
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = getDb();
  const ran = runMigrations(db);
  process.stdout.write(
    ran.length ? `migrate: applied ${ran.join(', ')}\n` : 'migrate: already up to date\n',
  );
  db.close();
}
