/**
 * Create (or update) a single TIR / internal-hiring login — a `hiring_manager` account.
 *
 * A `hiring_manager` runs a FULL but DATA-ISOLATED portal: they post roles and manage ONLY their own
 * roles' applicants (owner-scoped by user id). `tir_entity` is their project/company label (migration
 * 016) that brands the roles they post + their candidate emails. The HR admin (persona `hr`) continues
 * to see everything; a TIR never sees the admin cross-views.
 *
 * Generic + env-parameterized (unlike create-internal-hiring-login.ts, which is hardcoded to Sumangal).
 * Idempotent, keyed by email:
 *   • no such user              → creates a new `hiring_manager` account.
 *   • existing `hiring_manager` → updates name + entity + password.
 *   • existing NON-hiring_manager user (e.g. an `hr` admin) → REFUSES (would be a silent privilege
 *                                 CHANGE), unless TIR_FORCE_PERSONA=1 is set explicitly.
 *
 * Run:  DATABASE_PATH=... TIR_EMAIL=sohini.hazra@artpark.in TIR_NAME='Sohini Hazra' TIR_ENTITY='ARTPARK' \
 *         [TIR_PASSWORD=...] npx tsx --env-file-if-exists=../.env src/db/import/create-tir-login.ts
 *       (omit TIR_PASSWORD to get a generated one, printed once. TIR_ENTITY is optional. Set
 *        TIR_FORCE_PERSONA=1 to convert an existing non-hiring_manager account.)
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { hashPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

export interface CreateTirResult {
  email: string;
  /** 'created' | 'updated' | 'converted' on success; 'refused' when a different-persona account blocks it. */
  outcome: 'created' | 'updated' | 'converted' | 'refused';
  password: string | null;
  /** The blocking persona when outcome === 'refused'. */
  existingPersona?: string;
}

/** Up to two uppercase initials from a display name ("Sohini Hazra" → "SH"). */
function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '');
  return letters.toUpperCase() || 'TR';
}

/** A stable, email-derived user id for a new TIR account (e.g. "u_tir_sohini_hazra"). */
function tirIdFor(email: string): string {
  const local = email.split('@')[0] ?? email;
  const slug = local
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `u_tir_${slug}`;
}

export function createTirLogin(
  db: ReturnType<typeof openDb>,
  email: string,
  opts: { password?: string; name?: string; entity?: string | null; forcePersona?: boolean } = {},
): CreateTirResult {
  const normEmail = email.trim().toLowerCase();
  const now = nowIso();
  const name = opts.name?.trim() || normEmail.split('@')[0] || 'TIR';
  const entity = opts.entity?.trim() || null;
  const existing = db.prepare(`SELECT id, persona FROM users WHERE email = ?`).get(normEmail) as
    { id: string; persona: string } | undefined;

  // Guard: never silently change a non-hiring_manager account (e.g. demote an hr admin) to a TIR.
  if (existing && existing.persona !== 'hiring_manager' && !opts.forcePersona) {
    return {
      email: normEmail,
      outcome: 'refused',
      password: null,
      existingPersona: existing.persona,
    };
  }

  const plain = opts.password ?? `artpark-tir-${randomBytes(5).toString('hex')}`;
  const pwHash = hashPassword(plain);

  if (existing) {
    const converted = existing.persona !== 'hiring_manager';
    db.prepare(
      `UPDATE users SET name = @name, persona = 'hiring_manager', password_hash = @pw,
         tir_entity = @entity, updated_at = @now WHERE id = @id`,
    ).run({ id: existing.id, name, pw: pwHash, entity, now });
    return { email: normEmail, outcome: converted ? 'converted' : 'updated', password: plain };
  }

  db.prepare(
    `INSERT INTO users
       (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
        tir_entity, created_at, updated_at)
     VALUES
       (@id, @email, @name, 'hiring_manager', @pw, 'ARTPARK', @title, @initials, '#6B5CFF',
        @entity, @now, @now)`,
  ).run({
    id: tirIdFor(normEmail),
    email: normEmail,
    name,
    pw: pwHash,
    title: entity ? `TIR — ${entity}` : 'TIR Hiring Manager',
    initials: initialsFrom(name),
    entity,
    now,
  });
  return { email: normEmail, outcome: 'created', password: plain };
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  const email = process.env['TIR_EMAIL'];
  if (!email) {
    console.error('Set TIR_EMAIL (the hiring-manager account to create or re-provision).');
    process.exit(1);
  }
  const r = createTirLogin(db, email, {
    ...(process.env['TIR_PASSWORD'] ? { password: process.env['TIR_PASSWORD'] } : {}),
    ...(process.env['TIR_NAME'] ? { name: process.env['TIR_NAME'] } : {}),
    ...(process.env['TIR_ENTITY'] ? { entity: process.env['TIR_ENTITY'] } : {}),
    forcePersona: process.env['TIR_FORCE_PERSONA'] === '1',
  });
  if (r.outcome === 'refused') {
    console.error(
      `Refusing: "${r.email}" already exists as a '${r.existingPersona}' account. ` +
        `Set TIR_FORCE_PERSONA=1 to convert it to a hiring_manager (TIR).`,
    );
    process.exit(1);
  }
  console.log(`TIR login ${r.outcome}.`);
  console.log('\n── TIR login (distribute privately) ──');
  console.log(`  email:    ${r.email}`);
  console.log(`  password: ${r.password}`);
  console.log('── end ──');
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('create-tir-login.ts')) {
  main();
}
