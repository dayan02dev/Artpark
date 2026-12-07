/**
 * Seed — ports the v8 hiring-file data into the DB so the app boots looking like the prototype.
 *
 * Contents (invariant-safe):
 *   • 12 real ARTPARK roles (all `live`, published to the website) + their salary bands.
 *   • 16 canonical candidates: the 12 v8 candidates (as `CandidateProfile` JSON at go-live) plus
 *     4 deliberate FIT edge cases (exploring status, non-Bangalore, salary exactly +15% / +30%
 *     over a band, unknown CTC) — PLUS one extra quick-apply shell candidate minted by the demo
 *     quick-apply below (name + email only, `draft`).
 *   • Demo applications so the HR ranked view is populated: real-FIT applications for the pairs in
 *     `seed-data/applications.ts` (scored through the frozen 2.A.1 scorer) + one interim quick-apply
 *     carrying a profile-incomplete placeholder. Application rows ARE fixtures (reset on re-seed).
 *   • 4 staff users (only `hr` is login-enabled in v1).
 *   • audit_log and outbox are left EMPTY — they record API-triggered actions, not fixtures.
 *
 * Idempotency: one transaction that DELETEs children→parents then INSERTs parents→children — a
 * reset, matching CLAUDE.md's "reset DB to seed data". Re-running yields identical rows/ids. The
 * seed runs migrations first, so a fresh checkout can `npm run seed` with no prior `db:migrate`.
 * `schema_migrations` is never touched here.
 */
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SCORING_VERSION, type CandidateProfile, type FitBreakdown } from '@artpark/shared-types';
import { getDb, type Db } from './index.js';
import { runMigrations } from './migrate.js';
import { hashPassword } from '../auth/password.js';
import { nowIso } from './ids.js';
import {
  toWorkMode,
  toJobType,
  toExperienceBand,
  toExperienceLevel,
  toNoticePeriod,
  toSearchStatus,
  toTrack,
} from './mappers.js';
import { rowToRole } from './role-mappers.js';
import { scoreCandidateV1 } from '../services/fit/index.js';
import { V8_ROLES } from './seed-data/roles.js';
import { PC_LEAD_ROLE } from './seed-data/pc-lead-role.js';
import { V8_CANDIDATES, type V8Candidate } from './seed-data/candidates.js';
import { EDGE_CANDIDATES, type EdgeCandidate } from './seed-data/edge-candidates.js';
import { V8_USERS, STAFF_DEV_PASSWORDS } from './seed-data/users.js';
import { DEMO_APPLICATIONS, DEMO_LEGACY_INCOMPLETE_APPLY } from './seed-data/applications.js';

/** Split a v8 full name into first/last for the profile's Step-1 fields. */
function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  const firstName = parts[0] ?? name;
  const lastName = parts.slice(1).join(' ');
  return { firstName, lastName };
}

/** Derive a canonical `@artpark.candidate` email from the id (candidates seed without real emails). */
function candidateEmail(id: string, name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z]+/g, '.')
    .replace(/^\.|\.$/g, '');
  return `${slug || id}@example.artpark.in`;
}

/**
 * The persisted profile is a superset of the contract's `CandidateProfile`: it also carries the
 * `skills` the pool card (`CandidateSummary`, 2.C.3) surfaces. The contract object permits extra
 * properties (no `additionalProperties: false`), so this is contract-legal; the generated TS type
 * is closed, so we widen it here honestly rather than casting through `unknown`.
 *
 * `workModes` USED to ride here as a legal extra (it was only on `CandidateSummary`); as of contract
 * 1.0.1 it is an official optional field on `CandidateProfile`, so it now comes from the base type
 * and populates the profile snapshot the FIT work-mode dimension (2.A.1) reads. `skills` is still a
 * legal extra pending its own contract addition.
 */
export type SeededCandidateProfile = CandidateProfile & {
  skills: string[];
};

/**
 * Parse a v8 education string ("BTech CS, IIT Bombay" / "PhD Computer Vision, IISc Bangalore") into
 * a structured `{ degree, school }`. The v8 source writes "<degree>, <school>"; we split on the last
 * comma so a degree containing a comma stays intact. School-only or degree-only strings degrade
 * gracefully. This feeds the v3 education-relevance dimension + the AI evidence layer.
 */
function parseEducation(education: string): { degree?: string; school?: string } {
  const raw = education.trim();
  if (!raw) return {};
  const comma = raw.lastIndexOf(',');
  if (comma === -1) return { degree: raw };
  const degree = raw.slice(0, comma).trim();
  const school = raw.slice(comma + 1).trim();
  return { ...(degree ? { degree } : {}), ...(school ? { school } : {}) };
}

/**
 * Build the structured `workHistory` the v3 skills-scan + AI-evidence layer read, from the v8 source
 * fields. `current` ("ML Engineer at Stealth Robotics Co.") gives the title + company; `resumeSummary`
 * + `proud` give a rich description (the real shipped work record). This is NOT fabricated data — it's
 * the same source narrative the v8 candidate card already showed, projected into the resume shape the
 * profile wizard would have produced. Splitting "<title> at <company>" recovers the company when present.
 */
function buildWorkHistory(
  current: string,
  resumeSummary: string,
  proud: string,
): { title: string; company?: string; description: string }[] {
  const cur = current.trim();
  if (!cur) return [];
  const atMatch = / at /i.exec(cur);
  const title = atMatch ? cur.slice(0, atMatch.index).trim() : cur;
  const company = atMatch ? cur.slice(atMatch.index + 4).trim() : undefined;
  // The description carries the real work record: the resume summary + the proud achievement.
  const description = [resumeSummary.trim(), proud.trim()].filter(Boolean).join(' ');
  return [{ title, ...(company ? { company } : {}), description }];
}

/**
 * Assemble the canonical profile JSON serialized at "Make my profile live", mapping every v8
 * display label to its contract code value. This is the exact shape snapshotted onto an application
 * (`profile_snapshot`) in task 2.A.2, and read by FIT in 2.A.1.
 */
function buildCandidateProfile(c: V8Candidate | EdgeCandidate): SeededCandidateProfile {
  const { firstName, lastName } = splitName(c.name);
  const email = candidateEmail(c.id, c.name);
  const now = nowIso();
  const expectedCtc = 'expectedCtc' in c ? c.expectedCtc : undefined;

  return {
    id: c.id,
    status: 'live',
    profileVersion: 1,
    consent: true,
    hideFrom: [],
    // Step 1 — personal
    firstName,
    lastName,
    email,
    searchStatus: toSearchStatus(c.status),
    // Step 2 — location & work. `remote` (RemotePreference) has no v8 source field, so we do NOT
    // invent it — the candidate's on/hybrid/remote intent lives in the ported `workModes` below.
    city: c.location,
    notice: toNoticePeriod(c.notice),
    // Step 3 — role preferences (families/subs derived at go-live)
    tracks: c.tracks.map(toTrack),
    experience: toExperienceLevel(c.experience),
    jobFamilies: [...c.jobFamilies],
    subFamilies: [...c.subFamilies],
    // Step 5 — career prefs / comp (expectedCtc omitted entirely for the unknown-CTC edge)
    ...(typeof expectedCtc === 'number' ? { expectedCtc } : {}),
    currentCtc: c.currentCtc,
    // Step 6 — about you
    tagline: c.tagline,
    looking: c.lookingFor,
    proud: c.proud,
    // Step 4 — resume-derived structured fields the v3 scorer + AI-evidence layer read. Projected from
    // the same v8 source narrative the candidate card already showed (current role, education string,
    // resume summary, proud achievement) — real shipped demo data, not fabricated. Before this, the
    // stored snapshot carried only skills+tagline, starving v3's skills(20)/profile_signal(5) dims and
    // the AI layer of the work/education evidence they score on (V3.5 calibration finding).
    resumeUploaded: true,
    workHistory: buildWorkHistory(c.current, c.resumeSummary, c.proud),
    education: [parseEducation(c.education)],
    // Culture markers used by the FIT culture dimension
    cultureTags: [...c.cultureTags],
    cultureFit: c.cultureFit,
    createdAt: now,
    updatedAt: now,
    // Superset fields consumed by FIT (workModes) and the pool card (skills).
    workModes: c.workModes.map(toWorkMode),
    skills: [...c.skills],
  };
}

/** Insert all 12 v8 roles as live, website-published rows. */
function seedRoles(db: Db, now: string): void {
  const insert = db.prepare(
    `INSERT INTO roles
       (id, title, team, location, work_mode, job_type, experience, job_family, sub_family,
        status, jd_json, required_skills_json, nice_to_have_skills_json, salary_band_json,
        website, created_at, updated_at)
     VALUES
       (@id, @title, @team, @location, @work_mode, @job_type, @experience, @job_family, @sub_family,
        'live', @jd_json, @required_skills_json, @nice_to_have_skills_json, @salary_band_json,
        1, @now, @now)`,
  );
  for (const r of V8_ROLES) {
    insert.run({
      id: r.id,
      title: r.title,
      team: r.team,
      location: r.location,
      work_mode: toWorkMode(r.workMode),
      job_type: toJobType(r.jobType),
      experience: toExperienceBand(r.experience),
      job_family: r.jobFamily,
      sub_family: r.subFamily,
      jd_json: JSON.stringify({ summary: r.summary }),
      // V3.1: baked-in confirmed skill lists so day-one FIT v3 rankings aren't hollow.
      required_skills_json: JSON.stringify(r.requiredSkills),
      nice_to_have_skills_json: JSON.stringify(r.niceToHaveSkills),
      salary_band_json: JSON.stringify(r.band),
      now,
    });
  }
}

/**
 * Seed the People & Culture Lead role (Part B) directly in the approved+live state — the role the 63
 * real Google-Form applicants applied to. A full JD (from the PDF) + the HR-function/HRIS skill lists
 * so FIT v3 can score the imported cohort. Deterministic id `r_pc_lead`; re-seedable.
 */
function seedPcLeadRole(db: Db, now: string): void {
  const r = PC_LEAD_ROLE;
  db.prepare(
    `INSERT INTO roles
       (id, title, team, location, work_mode, job_type, experience, job_family, sub_family,
        status, jd_json, required_skills_json, nice_to_have_skills_json, salary_band_json,
        website, created_at, updated_at)
     VALUES
       (@id, @title, @team, @location, @work_mode, @job_type, @experience, @job_family, @sub_family,
        'live', @jd_json, @required_skills_json, @nice_to_have_skills_json, @salary_band_json,
        1, @now, @now)`,
  ).run({
    id: r.id,
    title: r.title,
    team: r.team,
    location: r.location,
    work_mode: r.workMode,
    job_type: r.jobType,
    experience: r.experience,
    job_family: r.jobFamily,
    sub_family: r.subFamily,
    jd_json: JSON.stringify(r.jd),
    required_skills_json: JSON.stringify(r.requiredSkills),
    nice_to_have_skills_json: JSON.stringify(r.niceToHaveSkills),
    salary_band_json: JSON.stringify(r.band),
    now,
  });
}

/** Insert candidates (v8 + edges) as `live` profiles with the canonical JSON in profile_json. */
function seedCandidates(db: Db, now: string): void {
  const insert = db.prepare(
    `INSERT INTO candidates
       (id, email, status, consent, search_status, profile_version,
        profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES
       (@id, @email, 'live', 1, @search_status, 1,
        @profile_json, @job_families_json, '[]', @now, @now)`,
  );
  const all = [...V8_CANDIDATES, ...EDGE_CANDIDATES];
  for (const c of all) {
    const profile = buildCandidateProfile(c);
    insert.run({
      id: c.id,
      email: profile.email ?? candidateEmail(c.id, c.name),
      search_status: toSearchStatus(c.status),
      profile_json: JSON.stringify(profile),
      job_families_json: JSON.stringify(c.jobFamilies),
      now,
    });
  }
}

/** The profile-incomplete FIT placeholder for the demo LEGACY name+email application (CS3.5 froze
 *  this shape; no new application can be created this way). */
function profileIncompleteFit(): FitBreakdown {
  return {
    score: 0,
    matched: false,
    version: SCORING_VERSION,
    breakdown: [],
    topReasons: [
      'Profile incomplete — applied with name + email only. Build a full profile for FIT.',
    ],
    profileIncomplete: true,
  };
}

/**
 * Seed the demo applications so the HR ranked view is populated on first boot. Each pair is scored
 * through the REAL 2.A.1 scorer against a snapshot of the candidate's live profile — genuine FIT, not
 * hand-faked numbers. Plus one interim quick-apply (a fresh name+email shell candidate) carrying the
 * profile-incomplete placeholder, so the honest "Profile incomplete" state renders in the demo.
 *
 * Deliberately writes NO audit_log or outbox rows: those record real API actions, and the seed keeps
 * them empty (a demo fixture is not an API event). The application rows ARE fixtures — they're reset
 * (DELETE-then-INSERT) with the other fixture tables on every re-seed.
 */
function seedApplications(db: Db, now: string): void {
  const insertApp = db.prepare(
    `INSERT INTO applications
       (id, role_id, candidate_id, status, stage, why_message,
        profile_snapshot_json, fit_breakdown_json, fit_score, scoring_version, created_at, updated_at)
     VALUES (@id, @role_id, @candidate_id, 'new', 'applied', @why_message,
        @profile_snapshot_json, @fit_breakdown_json, @fit_score, @scoring_version, @now, @now)`,
  );

  // Real-FIT applications from the demo pairs. Ids are DETERMINISTIC (derived from the pair) so a
  // re-seed is byte-identical — `newId` would make each seed produce different ids.
  for (const pair of DEMO_APPLICATIONS) {
    const candRow = db
      .prepare('SELECT profile_json FROM candidates WHERE id = ?')
      .get(pair.candidateId) as { profile_json: string } | undefined;
    const roleRow = db
      .prepare(
        `SELECT r.*, 0 AS applications_count, 0 AS matches_count FROM roles r WHERE r.id = ? AND r.status = 'live'`,
      )
      .get(pair.roleId) as Parameters<typeof rowToRole>[0] | undefined;
    if (!candRow || !roleRow) continue; // skip a pair whose candidate/role isn't seeded/live

    const profile = JSON.parse(candRow.profile_json) as CandidateProfile;
    const role = rowToRole(roleRow);
    const fit = scoreCandidateV1(profile, {
      jobFamily: role.jobFamily,
      workMode: role.workMode,
      experience: role.experience,
      ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
      ...(role.salaryBand !== undefined ? { salaryBand: role.salaryBand } : {}),
    });
    insertApp.run({
      id: `app_seed_${pair.candidateId}_${pair.roleId}`,
      role_id: pair.roleId,
      candidate_id: pair.candidateId,
      why_message: pair.whyMessage ?? null,
      profile_snapshot_json: JSON.stringify(profile),
      fit_breakdown_json: JSON.stringify(fit),
      fit_score: fit.score,
      scoring_version: fit.version,
      now,
    });
  }

  // One LEGACY name+email application: a fresh shell candidate + a profile-incomplete row. CS3.5
  // removed the flow that created these, so this is a frozen historical fixture (the row IDs stay
  // stable — they're opaque identifiers — so re-seeds and seed-dependent tests are unchanged).
  const roleLive = db
    .prepare(`SELECT id FROM roles WHERE id = ? AND status = 'live'`)
    .get(DEMO_LEGACY_INCOMPLETE_APPLY.roleId) as { id: string } | undefined;
  if (roleLive) {
    const shellId = 'c_qa_demo'; // deterministic so re-seeds are byte-identical (no newId here)
    const [firstName, ...rest] = DEMO_LEGACY_INCOMPLETE_APPLY.name.trim().split(/\s+/);
    const shellProfile = {
      id: shellId,
      status: 'draft' as const,
      email: DEMO_LEGACY_INCOMPLETE_APPLY.email,
      ...(firstName ? { firstName } : {}),
      ...(rest.length ? { lastName: rest.join(' ') } : {}),
    };
    db.prepare(
      `INSERT INTO candidates
         (id, email, status, consent, profile_json, job_families_json, hide_from_json, created_at, updated_at)
       VALUES (@id, @email, 'draft', 0, @profile_json, '[]', '[]', @now, @now)`,
    ).run({
      id: shellId,
      email: DEMO_LEGACY_INCOMPLETE_APPLY.email,
      profile_json: JSON.stringify(shellProfile),
      now,
    });
    const fit = profileIncompleteFit();
    insertApp.run({
      id: 'app_seed_quickapply',
      role_id: DEMO_LEGACY_INCOMPLETE_APPLY.roleId,
      candidate_id: shellId,
      why_message: null,
      profile_snapshot_json: JSON.stringify(shellProfile),
      fit_breakdown_json: JSON.stringify(fit),
      fit_score: fit.score,
      scoring_version: fit.version,
      now,
    });
  }
}

/** Insert the staff users; the login-enabled personas (`hr`, `finance`) get a (dev) password hash. */
function seedUsers(db: Db, now: string): void {
  const insert = db.prepare(
    `INSERT INTO users
       (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
        created_at, updated_at)
     VALUES
       (@id, @email, @name, @persona, @password_hash, @org, @title, @avatar_initials, @avatar_color,
        @now, @now)`,
  );
  for (const u of V8_USERS) {
    const devPassword = STAFF_DEV_PASSWORDS[u.persona];
    insert.run({
      id: u.id,
      email: u.email,
      name: u.name,
      persona: u.persona,
      password_hash: devPassword ? hashPassword(devPassword) : null,
      org: u.org,
      title: u.title,
      avatar_initials: u.avatarInitials,
      avatar_color: u.avatarColor,
      now,
    });
  }
}

/** How the imported (Google-Form) cohort is identified — provenance lives inside `profile_json`. */
const IMPORT_SOURCE = 'google_form_import';
/**
 * SQL predicate: TRUE for a candidate row imported from the Google Form. `COALESCE(..., '')` is load-
 * bearing: a non-import candidate has NO provenance, so `json_extract` returns NULL, and `NOT (NULL = x)`
 * is NULL (not TRUE) in SQLite's 3-valued logic — a bare comparison would make `WHERE NOT (...)` delete
 * NOTHING. Coalescing NULL to '' makes both the positive and the negated use behave.
 */
const IS_IMPORT_CANDIDATE = `COALESCE(json_extract(profile_json, '$.provenance.source'), '') = '${IMPORT_SOURCE}'`;
/** The role the imported cohort applied to — preserved (not re-seeded) when keeping imports. */
const IMPORT_ROLE_ID = 'r_pc_lead';

export interface SeedOptions {
  /**
   * Protect the imported cohort. When true (THE DEFAULT), `seed` will NOT delete candidates imported
   * from the Google Form, their applications, or the role they applied to — the fixture reset scopes
   * around them. Set false ONLY via the explicit `--force-wipe-imports` CLI flag to fully reset,
   * which permanently deletes real applicant data. See docs/RUNBOOK.md.
   */
  keepImports?: boolean;
}

/**
 * Seed `db` idempotently. Runs migrations first, then resets fixture tables in one transaction.
 * Leaves `audit_log` and `outbox` empty by design. `seedApplications` runs LAST (after candidates +
 * roles) so it can snapshot live profiles and score them; it also mints one extra quick-apply shell
 * candidate. Returns row counts for logging/tests.
 *
 * **Imported-cohort guard (default on):** the 62 Google-Form applicants are REAL PII, recoverable only
 * from the raw CSV. A plain re-seed must not silently destroy them. By default (`keepImports: true`)
 * the reset preserves import-provenanced candidates, their applications, and the `r_pc_lead` role they
 * applied to; the demo fixtures re-seed around them. `keepImports: false` restores the old full wipe.
 */
export function seed(
  db: Db,
  opts: SeedOptions = {},
): {
  roles: number;
  candidates: number;
  users: number;
  applications: number;
  importsKept: number;
} {
  const keepImports = opts.keepImports ?? true; // SAFE DEFAULT: never destroy real applicants implicitly.
  runMigrations(db);
  const now = nowIso();

  // Count what we're protecting BEFORE the transaction, for the log + return value.
  const importsKept = keepImports
    ? (
        db.prepare(`SELECT COUNT(*) n FROM candidates WHERE ${IS_IMPORT_CANDIDATE}`).get() as {
          n: number;
        }
      ).n
    : 0;
  const pcLeadExists =
    keepImports && !!db.prepare(`SELECT 1 FROM roles WHERE id = ?`).get(IMPORT_ROLE_ID);

  db.transaction(() => {
    if (keepImports) {
      // Scoped reset: delete every fixture row EXCEPT the imported candidates, their applications, and
      // the role they applied to (its FK would break, and re-inserting it would collide on the PK).
      db.exec(
        `DELETE FROM applications
         WHERE candidate_id NOT IN (SELECT id FROM candidates WHERE ${IS_IMPORT_CANDIDATE})`,
      );
      db.exec('DELETE FROM role_approvals'); // demo-only; no import depends on an approval round
      db.exec(
        `DELETE FROM candidate_hidden_orgs
         WHERE candidate_id NOT IN (SELECT id FROM candidates WHERE ${IS_IMPORT_CANDIDATE})`,
      );
      // candidate_signals_cache references candidates WITHOUT ON DELETE CASCADE, so its rows for a
      // to-be-deleted candidate must be cleared first or the candidate delete fails the FK.
      // (narrative_cache + ai_evidence_cache DO cascade, so they need no explicit delete.)
      db.exec(
        `DELETE FROM candidate_signals_cache
         WHERE candidate_id NOT IN (SELECT id FROM candidates WHERE ${IS_IMPORT_CANDIDATE})`,
      );
      db.exec(`DELETE FROM candidates WHERE NOT (${IS_IMPORT_CANDIDATE})`);
      db.exec(`DELETE FROM roles WHERE id <> '${IMPORT_ROLE_ID}'`);
      db.exec('DELETE FROM users');
    } else {
      // Full wipe (--force-wipe-imports): the historical behaviour. Children → parents (respect FKs).
      db.exec('DELETE FROM applications');
      db.exec('DELETE FROM role_approvals');
      db.exec('DELETE FROM candidate_hidden_orgs');
      db.exec('DELETE FROM candidate_signals_cache'); // no ON DELETE CASCADE → clear before candidates
      db.exec('DELETE FROM candidates');
      db.exec('DELETE FROM roles');
      db.exec('DELETE FROM users');
    }
    // audit_log / outbox / otp_codes are not fixture tables — leave them as-is (empty on a fresh DB)

    seedRoles(db, now);
    // Skip re-seeding the PC Lead role if we preserved it (it already exists → PK collision otherwise).
    if (!pcLeadExists) {
      seedPcLeadRole(db, now); // Part B: the role the 63 real applicants applied to
    }
    seedCandidates(db, now);
    seedUsers(db, now);
    seedApplications(db, now); // last: reads live profiles + roles to compute real FIT
  })();

  return {
    roles: (db.prepare('SELECT COUNT(*) n FROM roles').get() as { n: number }).n,
    candidates: (db.prepare('SELECT COUNT(*) n FROM candidates').get() as { n: number }).n,
    users: (db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n,
    applications: (db.prepare('SELECT COUNT(*) n FROM applications').get() as { n: number }).n,
    importsKept,
  };
}

/**
 * Cheap insurance for the "one laptop" problem: warn (never block) if there's no recent DB backup before
 * a seed mutates data. Scans the backup dir (`ARTPARK_BACKUP_DIR` or ~/artpark-backups) for an
 * `artpark-*.db`/`.gpg`/`.age` snapshot newer than `STALE_BACKUP_DAYS`. Best-effort — any fs error is
 * swallowed (a missing dir just means "no backup", which is exactly what we warn about).
 */
const STALE_BACKUP_DAYS = 3;
function warnIfNoRecentBackup(emphatic: boolean): void {
  const dir = process.env['ARTPARK_BACKUP_DIR'] ?? join(homedir(), 'artpark-backups');
  let newestMs = 0;
  try {
    for (const f of readdirSync(dir)) {
      if (!/^artpark-.*\.(db|db\.gpg|db\.age)$/.test(f)) continue;
      const m = statSync(join(dir, f)).mtimeMs;
      if (m > newestMs) newestMs = m;
    }
  } catch {
    /* no dir / unreadable → treat as no backup */
  }
  const ageDays = newestMs ? (Date.now() - newestMs) / 86_400_000 : Infinity;
  if (ageDays <= STALE_BACKUP_DAYS) return; // a fresh-enough backup exists → quiet.

  const how = newestMs
    ? `the newest backup in ${dir} is ${Math.floor(ageDays)} days old`
    : `no backup found in ${dir}`;
  const lead = emphatic
    ? '\n🛑 --force-wipe-imports will PERMANENTLY DELETE the imported applicants, and'
    : '\n⚠️  ';
  process.stderr.write(
    `${lead} ${how}. The cohort lives only in this DB — run \`npm run db:backup\` first ` +
      `(and keep an encrypted off-repo copy; see docs/RUNBOOK.md).\n`,
  );
}

// CLI: seed the app database (used by `npm run seed`).
if (import.meta.url === `file://${process.argv[1]}`) {
  // SAFE DEFAULT: keep the imported cohort. Pass --force-wipe-imports to fully reset (destroys real
  // applicant PII — recoverable only from the raw CSV via the re-import path; see docs/RUNBOOK.md).
  const forceWipe = process.argv.includes('--force-wipe-imports');
  warnIfNoRecentBackup(forceWipe);
  const db = getDb();
  const counts = seed(db, { keepImports: !forceWipe });
  const kept = forceWipe
    ? 'WIPED all imports (--force-wipe-imports)'
    : `kept ${counts.importsKept} imported applicant(s)`;
  process.stdout.write(
    `seed: ${counts.roles} roles, ${counts.candidates} candidates, ${counts.users} users, ` +
      `${counts.applications} applications (scoring ${SCORING_VERSION}) — ${kept}\n`,
  );
  db.close();
}
