/**
 * Reset an HR-admin account's password to a new, known value (ops utility).
 *
 * ONLY changes `password_hash` for an existing `hr` persona user — never the persona, email, or any
 * other field, and never creates an account. Safe: refuses if the email isn't an existing `hr` user.
 *
 * Run:  DATABASE_PATH=... ADMIN_EMAIL=sanjay.haritwal@artpark.in ADMIN_PASSWORD=... \
 *         npx tsx --env-file-if-exists=../.env src/db/import/reset-admin-password.ts
 *       (omit ADMIN_PASSWORD to get a generated one, printed once.)
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { hashPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

export interface ResetResult {
  email: string;
  reset: boolean;
  password: string | null;
}

/** Reset the password of an EXISTING hr-persona account. Returns reset:false if no such hr user. */
export function resetAdminPassword(
  db: ReturnType<typeof openDb>,
  email: string,
  opts: { password?: string } = {},
): ResetResult {
  const row = db.prepare(`SELECT id, persona FROM users WHERE email = ?`).get(email) as
    { id: string; persona: string } | undefined;
  if (!row || row.persona !== 'hr') {
    return { email, reset: false, password: null };
  }
  const plain = opts.password ?? `artpark-admin-${randomBytes(5).toString('hex')}`;
  db.prepare(`UPDATE users SET password_hash = @pw, updated_at = @now WHERE id = @id`).run({
    id: row.id,
    pw: hashPassword(plain),
    now: nowIso(),
  });
  return { email, reset: true, password: plain };
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  const email = process.env['ADMIN_EMAIL'];
  if (!email) {
    console.error('Set ADMIN_EMAIL (an existing hr-persona account).');
    process.exit(1);
  }
  const password = process.env['ADMIN_PASSWORD'];
  const r = resetAdminPassword(db, email, password ? { password } : {});
  if (!r.reset) {
    console.error(`No HR-admin account found for "${email}" — nothing changed.`);
    process.exit(1);
  }
  console.log('\n── Admin login reset (distribute privately) ──');
  console.log(`  email:    ${r.email}`);
  console.log(`  password: ${r.password}`);
  console.log('── end ──');
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('reset-admin-password.ts')) {
  main();
}
