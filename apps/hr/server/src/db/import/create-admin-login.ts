/**
 * Create (or update) an HR-ADMIN login — a full `hr` persona account.
 *
 * The `hr` persona is the platform admin: it is UNSCOPED (sees every TIR's roles, applications, pool,
 * and the admin-only "By TIR" rollup), holds the full HR capability set, and can publish/transition
 * roles and decide applications. Use this ONLY for trusted ARTPARK staff who should have that reach —
 * a normal internal recruiter who should only see their own roles is a `hiring_manager` instead
 * (see create-internal-hiring-login.ts).
 *
 * Idempotent, keyed by email:
 *   • no such user            → creates a new `hr` account.
 *   • existing `hr` user      → updates name + password (re-provision).
 *   • existing NON-`hr` user  → REFUSES (would be a silent privilege escalation, e.g. promoting a TIR
 *                               to full admin), unless ADMIN_FORCE_PROMOTE=1 is set explicitly.
 *
 * Run:  DATABASE_PATH=... ADMIN_EMAIL=rohan.sakpal@artpark.in ADMIN_NAME='Rohan Sakpal' ADMIN_PASSWORD=... \
 *         npx tsx --env-file-if-exists=../.env src/db/import/create-admin-login.ts
 *       (omit ADMIN_PASSWORD to get a generated one, printed once. Set ADMIN_FORCE_PROMOTE=1 to
 *        promote an existing non-hr account to admin.)
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { hashPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

export interface CreateAdminResult {
  email: string;
  /** 'created' | 'updated' | 'promoted' on success; 'refused' when a non-hr account blocks it. */
  outcome: 'created' | 'updated' | 'promoted' | 'refused';
  password: string | null;
  /** The blocking persona when outcome === 'refused'. */
  existingPersona?: string;
}

/** Up to two uppercase initials from a display name ("Rohan Sakpal" → "RS"). */
function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '');
  return letters.toUpperCase() || 'AD';
}

/** A stable, email-derived user id for a new admin account (e.g. "u_admin_rohan_sakpal"). */
function adminIdFor(email: string): string {
  const local = email.split('@')[0] ?? email;
  const slug = local
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `u_admin_${slug}`;
}

export function createAdminLogin(
  db: ReturnType<typeof openDb>,
  email: string,
  opts: { password?: string; name?: string; forcePromote?: boolean } = {},
): CreateAdminResult {
  const normEmail = email.trim().toLowerCase();
  const now = nowIso();
  const name = opts.name?.trim() || normEmail.split('@')[0] || 'Admin';
  const existing = db.prepare(`SELECT id, persona FROM users WHERE email = ?`).get(normEmail) as
    { id: string; persona: string } | undefined;

  // Guard: never silently promote a non-hr account (a TIR, finance, etc.) to full admin.
  if (existing && existing.persona !== 'hr' && !opts.forcePromote) {
    return {
      email: normEmail,
      outcome: 'refused',
      password: null,
      existingPersona: existing.persona,
    };
  }

  const plain = opts.password ?? `artpark-admin-${randomBytes(5).toString('hex')}`;
  const pwHash = hashPassword(plain);

  if (existing) {
    const promoted = existing.persona !== 'hr';
    db.prepare(
      `UPDATE users SET name = @name, persona = 'hr', password_hash = @pw, tir_entity = NULL,
         updated_at = @now WHERE id = @id`,
    ).run({ id: existing.id, name, pw: pwHash, now });
    return { email: normEmail, outcome: promoted ? 'promoted' : 'updated', password: plain };
  }

  db.prepare(
    `INSERT INTO users
       (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
        created_at, updated_at)
     VALUES
       (@id, @email, @name, 'hr', @pw, 'ARTPARK', 'People & Culture', @initials, '#3213b7',
        @now, @now)`,
  ).run({
    id: adminIdFor(normEmail),
    email: normEmail,
    name,
    pw: pwHash,
    initials: initialsFrom(name),
    now,
  });
  return { email: normEmail, outcome: 'created', password: plain };
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  const email = process.env['ADMIN_EMAIL'];
  if (!email) {
    console.error('Set ADMIN_EMAIL (the admin account to create or re-provision).');
    process.exit(1);
  }
  const r = createAdminLogin(db, email, {
    ...(process.env['ADMIN_PASSWORD'] ? { password: process.env['ADMIN_PASSWORD'] } : {}),
    ...(process.env['ADMIN_NAME'] ? { name: process.env['ADMIN_NAME'] } : {}),
    forcePromote: process.env['ADMIN_FORCE_PROMOTE'] === '1',
  });
  if (r.outcome === 'refused') {
    console.error(
      `Refusing: "${r.email}" already exists as a '${r.existingPersona}' account. ` +
        `Set ADMIN_FORCE_PROMOTE=1 to promote it to full HR admin.`,
    );
    process.exit(1);
  }
  console.log(`HR-admin login ${r.outcome}.`);
  console.log('\n── Admin login (distribute privately) ──');
  console.log(`  email:    ${r.email}`);
  console.log(`  password: ${r.password}`);
  console.log('── end ──');
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('create-admin-login.ts')) {
  main();
}
