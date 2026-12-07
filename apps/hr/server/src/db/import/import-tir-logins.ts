/**
 * Import the TIR 2026 roster as hiring-manager (TIR) logins (TIR workflow points 1, 4, 5).
 *
 * Each TIR is a founder who hires for their own project. This provisions a staff user per TIR so they
 * can sign in to the Hiring Engine, publish their own roles, and be notified when candidates apply —
 * and it stores their project/entity label (migration 016) so their roles + candidate emails carry it.
 *
 * PII: the roster lives ONLY in a gitignored CSV under docs/imports/ (never committed). This script
 * reads it; nothing here hardcodes a name or email.
 *
 * Idempotent: keyed by email (users.email is UNIQUE). A re-run UPDATES the name/entity/password of an
 * existing row rather than inserting a duplicate. Rows without an email are SKIPPED (a login needs one).
 * Dev login: every TIR gets the shared dev password (artpark-hm) in dev — real auth/SSO is separate.
 *
 * Run:  TIR_CSV=../docs/imports/tir-2026-roster.csv \
 *         tsx --env-file-if-exists=../.env src/db/import/import-tir-logins.ts
 */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { parseCsv } from './import-applicants.js';
import { hashPassword } from '../../auth/password.js';
import { HM_DEV_PASSWORD } from '../seed-data/users.js';
import { nowIso } from '../ids.js';

const CSV_PATH = process.env['TIR_CSV'] ?? '../docs/imports/tir-2026-roster.csv';

interface TirRow {
  name: string;
  email: string;
  entity: string;
  overview: string;
}

/** A deterministic, stable user id from the email local-part (so re-runs target the same row). */
function tirUserId(email: string): string {
  const local = email.split('@')[0] ?? email;
  const slug = local
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `u_tir_${slug}`;
}

/** Two-letter avatar initials from a name (first + last word), uppercased. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TR';
  const a = parts[0]![0] ?? 'T';
  const b = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '';
  return (a + b).toUpperCase();
}

/** Parse the roster CSV → rows with the three columns we need (header row is name,email,entity). */
export function parseTirRoster(csv: string): TirRow[] {
  const rows = parseCsv(csv);
  if (rows.length === 0) return [];
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const iName = header.indexOf('name');
  const iEmail = header.indexOf('email');
  const iEntity = header.indexOf('entity');
  const iOverview = header.indexOf('overview');
  const out: TirRow[] = [];
  for (const r of rows.slice(1)) {
    const name = (r[iName] ?? '').trim();
    const email = (r[iEmail] ?? '').trim().toLowerCase();
    const entity = (r[iEntity] ?? '').trim();
    const overview = iOverview >= 0 ? (r[iOverview] ?? '').trim() : '';
    if (!name && !email) continue; // blank line
    out.push({ name, email, entity, overview });
  }
  return out;
}

export interface TirImportResult {
  created: number;
  updated: number;
  skipped: Array<{ name: string; reason: string }>;
  /** When per-TIR passwords are generated, the plaintext to hand out (printed once, never stored). */
  credentials: Array<{ name: string; email: string; password: string }>;
}

export interface TirImportOptions {
  /**
   * true → generate a UNIQUE strong password per TIR (returned in `credentials` for one-time
   * distribution). false (default) → the shared dev password (local/dev only).
   */
  randomPasswords?: boolean;
}

/** A readable, strong one-off password: 3 words-ish token + digits. Not stored (only the hash is). */
function generatePassword(): string {
  const bytes = randomBytes(9).toString('base64').replace(/[+/=]/g, '');
  return `artpark-${bytes.slice(0, 12)}`;
}

/** Upsert each roster row as a hiring_manager (TIR) user. Idempotent by email. */
export function importTirLogins(
  db: ReturnType<typeof openDb>,
  roster: TirRow[],
  opts: TirImportOptions = {},
): TirImportResult {
  const now = nowIso();
  const sharedHash = hashPassword(HM_DEV_PASSWORD);
  const findByEmail = db.prepare(`SELECT id FROM users WHERE email = ?`);
  const insert = db.prepare(
    `INSERT INTO users
       (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
        tir_entity, tir_overview, created_at, updated_at)
     VALUES
       (@id, @email, @name, 'hiring_manager', @pw, 'ARTPARK', @title, @initials, '#6B5CFF',
        @entity, @overview, @now, @now)`,
  );
  const update = db.prepare(
    `UPDATE users SET name = @name, title = @title, avatar_initials = @initials,
       tir_entity = @entity, tir_overview = @overview, password_hash = @pw, updated_at = @now WHERE id = @id`,
  );
  // An update that must NOT touch the password (a metadata-only re-run — e.g. backfilling overviews —
  // must never clobber a TIR's existing unique password).
  const updateNoPw = db.prepare(
    `UPDATE users SET name = @name, title = @title, avatar_initials = @initials,
       tir_entity = @entity, tir_overview = @overview, updated_at = @now WHERE id = @id`,
  );

  const result: TirImportResult = { created: 0, updated: 0, skipped: [], credentials: [] };
  const run = db.transaction((rows: TirRow[]) => {
    for (const row of rows) {
      if (!row.email || !row.email.includes('@')) {
        result.skipped.push({ name: row.name || '(unnamed)', reason: 'no email on file' });
        continue;
      }
      // Decide the password: a brand-new login always gets one; an existing login gets a NEW password
      // ONLY in randomPasswords mode. A plain re-run leaves an existing TIR's password untouched.
      const existingByEmail = findByEmail.get(row.email) as { id: string } | undefined;
      const id = existingByEmail?.id ?? tirUserId(row.email);
      let pw: string | null = null;
      if (opts.randomPasswords) {
        const plain = generatePassword();
        pw = hashPassword(plain);
        result.credentials.push({ name: row.name || row.email, email: row.email, password: plain });
      } else if (!existingByEmail) {
        pw = sharedHash; // a new login with no random mode → the shared dev password (local/dev)
      }
      const params = {
        id,
        email: row.email,
        name: row.name || row.email,
        title: row.entity ? `TIR — ${row.entity}` : 'TIR Hiring Manager',
        initials: initials(row.name || row.email),
        entity: row.entity || null,
        overview: row.overview || null,
        pw,
        now,
      };
      if (existingByEmail) {
        // pw set only in randomPasswords mode; otherwise preserve the existing password.
        (pw ? update : updateNoPw).run(params);
        result.updated += 1;
      } else {
        insert.run(params);
        result.created += 1;
      }
    }
  });
  run(roster);
  return result;
}

/** CLI entry: open the process DB, run migrations, import, print a summary. */
function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  let csv: string;
  try {
    csv = readFileSync(CSV_PATH, 'utf8');
  } catch {
    console.error(
      `Could not read the roster CSV at "${CSV_PATH}".\n` +
        `  Set TIR_CSV=/path/to/tir-2026-roster.csv (a gitignored file under docs/imports/).`,
    );
    process.exit(1);
  }
  const roster = parseTirRoster(csv);
  // TIR_RANDOM_PASSWORDS=1 → generate a unique password per TIR (for production onboarding).
  const randomPasswords = process.env['TIR_RANDOM_PASSWORDS'] === '1';
  const r = importTirLogins(db, roster, { randomPasswords });
  console.log(
    `TIR logins: created ${r.created}, updated ${r.updated}, skipped ${r.skipped.length}` +
      (r.skipped.length ? ` (${r.skipped.map((s) => `${s.name}: ${s.reason}`).join('; ')})` : ''),
  );
  if (r.credentials.length) {
    // Printed ONCE to stdout for the operator to distribute securely; only the hash is stored.
    console.log('\n── TIR credentials (distribute securely, then delete this output) ──');
    for (const c of r.credentials) {
      console.log(`${c.name}\t${c.email}\t${c.password}`);
    }
    console.log('── end credentials ──');
  }
  db.close();
}

// Run only when invoked directly (not when imported by a test).
if (process.argv[1] && process.argv[1].endsWith('import-tir-logins.ts')) {
  main();
}
