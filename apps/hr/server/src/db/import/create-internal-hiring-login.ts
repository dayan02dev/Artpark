/**
 * Create (or update) the ARTPARK INTERNAL hiring login — Sumangal.
 *
 * ARTPARK does its own internal hiring on the same platform as the TIRs. This account is a
 * `hiring_manager` (so it holds the full TIR-equivalent capability set — post roles, applications,
 * candidate pool, pipeline, settings), with `tir_entity = 'ARTPARK'` so any role it posts is branded
 * on the careers site as ARTPARK's own ("ARTPARK — Internal hiring"), not a TIR consulting engagement.
 *
 * Data isolation still applies (owner-scoped by user id), so this account sees ONLY the roles it posts
 * — exactly like a TIR. The HR admin (persona `hr`) continues to see everything.
 *
 * Idempotent: keyed by email. A re-run updates name/entity/password.
 *
 * Run:  DATABASE_PATH=... INTERNAL_HIRING_PASSWORD=... \
 *         npx tsx --env-file-if-exists=../.env src/db/import/create-internal-hiring-login.ts
 *       (omit INTERNAL_HIRING_PASSWORD to get a generated one, printed once.)
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { hashPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

const EMAIL = 'sumangal@artpark.in';
const USER_ID = 'u_internal_sumangal';
const NAME = 'Sumangal Paul';
const ENTITY = 'ARTPARK';

export interface InternalHiringResult {
  email: string;
  created: boolean;
  password: string;
}

export function createInternalHiringLogin(
  db: ReturnType<typeof openDb>,
  opts: { password?: string } = {},
): InternalHiringResult {
  const now = nowIso();
  const plain = opts.password ?? `artpark-internal-${randomBytes(4).toString('hex')}`;
  const pwHash = hashPassword(plain);
  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(EMAIL) as
    { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE users SET name = @name, persona = 'hiring_manager', password_hash = @pw,
         title = 'ARTPARK — Internal Hiring', tir_entity = @entity, updated_at = @now WHERE id = @id`,
    ).run({ id: existing.id, name: NAME, pw: pwHash, entity: ENTITY, now });
    return { email: EMAIL, created: false, password: plain };
  }

  db.prepare(
    `INSERT INTO users
       (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
        tir_entity, created_at, updated_at)
     VALUES
       (@id, @email, @name, 'hiring_manager', @pw, 'ARTPARK', 'ARTPARK — Internal Hiring', 'SP',
        '#3213b7', @entity, @now, @now)`,
  ).run({ id: USER_ID, email: EMAIL, name: NAME, pw: pwHash, entity: ENTITY, now });
  return { email: EMAIL, created: true, password: plain };
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  const password = process.env['INTERNAL_HIRING_PASSWORD'];
  const r = createInternalHiringLogin(db, password ? { password } : {});
  console.log(`ARTPARK internal hiring login ${r.created ? 'created' : 'updated'}.`);
  console.log('\n── Internal hiring login (distribute privately) ──');
  console.log(`  email:    ${r.email}`);
  console.log(`  password: ${r.password}`);
  console.log('── end ──');
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('create-internal-hiring-login.ts')) {
  main();
}
