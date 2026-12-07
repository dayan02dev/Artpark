import { describe, it, expect, beforeEach } from 'vitest';
import { scryptSync } from 'node:crypto';
import { SCORING_VERSION, isValidFamilySubPair } from '@artpark/shared-types';
import { openDb, type Db } from './index.js';
import { seed } from './seed.js';
import { V8_ROLES } from './seed-data/roles.js';
import { V8_CANDIDATES } from './seed-data/candidates.js';
import { EDGE_CANDIDATES } from './seed-data/edge-candidates.js';
import { V8_USERS, HR_DEV_PASSWORD, HM_DEV_PASSWORD } from './seed-data/users.js';
import { DEMO_APPLICATIONS } from './seed-data/applications.js';

/** Canonical candidates (v8 + edges) + the one legacy profile-incomplete shell the demo seed mints. */
const CANONICAL_CANDIDATES = V8_CANDIDATES.length + EDGE_CANDIDATES.length;
const SEEDED_CANDIDATES = CANONICAL_CANDIDATES + 1; // + the demo legacy name+email shell
const SEEDED_APPLICATIONS = DEMO_APPLICATIONS.length + 1; // demo pairs + the legacy profile-incomplete row
/** 12 v8 roles (all live) + 1 People & Culture Lead (Part B). The approver demo roles were retired. */
const APPROVAL_DEMO_ROLES = 0;
const PC_LEAD_ROLES = 1;
const SEEDED_ROLES = V8_ROLES.length + APPROVAL_DEMO_ROLES + PC_LEAD_ROLES;

/** r12 is the anchor role for the salary edge cases: band { min: 22, max: 34 }. */
const R12_BAND_MAX = 34;

function freshSeededDb(): Db {
  const db = openDb(':memory:');
  seed(db);
  return db;
}

function candidateProfile(db: Db, id: string): Record<string, unknown> {
  const row = db.prepare('SELECT profile_json FROM candidates WHERE id = ?').get(id) as
    { profile_json: string } | undefined;
  if (!row) throw new Error(`candidate ${id} not seeded`);
  return JSON.parse(row.profile_json) as Record<string, unknown>;
}

describe('seed', () => {
  let db: Db;
  beforeEach(() => {
    db = freshSeededDb();
  });

  it('inserts the 12 v8 roles, the canonical candidates + one legacy name+email shell, and the staff users', () => {
    expect((db.prepare('SELECT COUNT(*) n FROM roles').get() as { n: number }).n).toBe(
      SEEDED_ROLES,
    );
    expect((db.prepare('SELECT COUNT(*) n FROM candidates').get() as { n: number }).n).toBe(
      SEEDED_CANDIDATES,
    );
    expect((db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n).toBe(
      V8_USERS.length,
    );
  });

  it('enriches candidate snapshots with structured workHistory + education + resumeUploaded (V3.5a)', () => {
    // Before V3.5a the stored snapshot carried only skills+tagline, starving v3's skills/profile_signal
    // dims + the AI layer. The enrichment projects the v8 source work record into the resume shape.
    const p = candidateProfile(db, 'c01'); // Priya Sharma
    expect(p['resumeUploaded']).toBe(true);
    const work = p['workHistory'] as { title?: string; company?: string; description?: string }[];
    expect(work).toHaveLength(1);
    expect(work[0]?.title).toBe('ML Engineer');
    expect(work[0]?.company).toBe('Stealth Robotics Co.');
    expect(work[0]?.description).toMatch(/AMR fleet/); // the real résumé narrative, not empty.
    const edu = p['education'] as { degree?: string; school?: string }[];
    expect(edu[0]).toEqual({ degree: 'BTech CS', school: 'IIT Bombay' });
  });

  it('seeds the demo applications with REAL FIT breakdowns (Priya c01→r09 = 96, matched)', () => {
    expect((db.prepare('SELECT COUNT(*) n FROM applications').get() as { n: number }).n).toBe(
      SEEDED_APPLICATIONS,
    );

    // The hand-verified anchor: c01 (Priya) vs r09 scores 96 and is Matched, with a full 9-dim breakdown.
    const priya = db
      .prepare(
        'SELECT fit_score, fit_breakdown_json, scoring_version FROM applications WHERE candidate_id = ? AND role_id = ?',
      )
      .get('c01', 'r09') as {
      fit_score: number;
      fit_breakdown_json: string;
      scoring_version: string;
    };
    expect(priya.fit_score).toBe(96);
    expect(priya.scoring_version).toBe(SCORING_VERSION);
    const fit = JSON.parse(priya.fit_breakdown_json) as {
      score: number;
      matched: boolean;
      breakdown: unknown[];
      profileIncomplete?: boolean;
    };
    expect(fit.matched).toBe(true);
    expect(fit.breakdown).toHaveLength(9);
    expect(fit.profileIncomplete).toBeFalsy();

    // A spread exists: at least one Matched (≥70) and at least one below 70.
    const matched = (
      db.prepare('SELECT COUNT(*) n FROM applications WHERE fit_score >= 70').get() as { n: number }
    ).n;
    const low = (
      db.prepare('SELECT COUNT(*) n FROM applications WHERE fit_score < 70').get() as { n: number }
    ).n;
    expect(matched).toBeGreaterThan(0);
    expect(low).toBeGreaterThan(0);
  });

  it('includes exactly one profile-incomplete legacy row (honest flagged state)', () => {
    const rows = db.prepare('SELECT fit_breakdown_json FROM applications').all() as {
      fit_breakdown_json: string;
    }[];
    const incomplete = rows.filter(
      (r) =>
        (JSON.parse(r.fit_breakdown_json) as { profileIncomplete?: boolean }).profileIncomplete,
    );
    expect(incomplete).toHaveLength(1);
  });

  it('marks the 12 v8 roles live + published (1.18.0: the FIN.6 approval-demo roles are gone)', () => {
    // The v8 roles (ids r01–r12, id GLOB 'r[0-9]*') are all live + on the website.
    const v8Live = (
      db
        .prepare(
          "SELECT COUNT(*) n FROM roles WHERE id GLOB 'r[0-9]*' AND status = 'live' AND website = 1",
        )
        .get() as { n: number }
    ).n;
    expect(v8Live).toBe(V8_ROLES.length);

    // No finance-approval demo roles are seeded anymore (the approver flow was retired).
    const finDemo = (
      db.prepare("SELECT COUNT(*) n FROM roles WHERE id LIKE 'r_fin_%'").get() as { n: number }
    ).n;
    expect(finDemo).toBe(0);
    const rounds = (db.prepare('SELECT COUNT(*) n FROM role_approvals').get() as { n: number }).n;
    expect(rounds).toBe(0);
  });

  it('is idempotent — re-running yields identical row counts and ids', () => {
    const idsBefore = db
      .prepare('SELECT id FROM candidates ORDER BY id')
      .all()
      .map((r) => (r as { id: string }).id);
    seed(db);
    seed(db);
    const idsAfter = db
      .prepare('SELECT id FROM candidates ORDER BY id')
      .all()
      .map((r) => (r as { id: string }).id);
    expect(idsAfter).toEqual(idsBefore);
    expect((db.prepare('SELECT COUNT(*) n FROM roles').get() as { n: number }).n).toBe(
      SEEDED_ROLES,
    );
  });

  it('leaves audit_log and outbox empty (they record API actions, not fixtures)', () => {
    expect((db.prepare('SELECT COUNT(*) n FROM audit_log').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM outbox').get() as { n: number }).n).toBe(0);
  });

  it('truly RESETS fixture tables when re-seeding a NON-empty DB (DELETE-then-INSERT, not upsert)', () => {
    // Inject rows that a fresh seed does not produce: a stray extra role, an application, and a
    // hidden-org. A real reset must remove ALL of them — a naive "insert if empty" guard would not.
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
         created_at, updated_at)
       VALUES ('r_extra', 'Ghost Role', 'hybrid', 'full_time', '3_6',
         'Software, AI & Computational Engineering', 'live', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO applications
         (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
          scoring_version, created_at, updated_at)
       VALUES ('a_extra', 'r12', 'c01', '{}', '{}', 80, ?, 't', 't')`,
    ).run(SCORING_VERSION);
    db.prepare(
      `INSERT INTO candidate_hidden_orgs (candidate_id, org) VALUES ('c02', 'ARTPARK')`,
    ).run();

    seed(db);

    expect((db.prepare('SELECT COUNT(*) n FROM roles').get() as { n: number }).n).toBe(
      SEEDED_ROLES,
    );
    expect(
      (db.prepare("SELECT COUNT(*) n FROM roles WHERE id = 'r_extra'").get() as { n: number }).n,
    ).toBe(0);
    // applications + hidden_orgs are child fixture tables and are DELETE-then-INSERT on reset: the
    // injected stray row is gone, and the count is exactly the freshly-seeded demo set (not the stray).
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM applications WHERE id = 'a_extra'").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM applications').get() as { n: number }).n).toBe(
      SEEDED_APPLICATIONS,
    );
    expect(
      (db.prepare('SELECT COUNT(*) n FROM candidate_hidden_orgs').get() as { n: number }).n,
    ).toBe(0);
  });

  it('does NOT clear audit_log / outbox on re-seed (they are not fixture tables)', () => {
    // The reset resets fixtures only. Any real audit/outbox rows (from API actions) must survive a
    // `npm run seed` so re-seeding never silently erases the tamper-evident trail.
    db.prepare(
      `INSERT INTO audit_log (id, action, created_at) VALUES ('al_keep', 'role.publish', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO outbox (id, to_email, subject, kind, created_at)
       VALUES ('ob_keep', 'x@y.z', 'hi', 'otp', 't')`,
    ).run();
    seed(db);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM audit_log WHERE id='al_keep'").get() as { n: number }).n,
    ).toBe(1);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM outbox WHERE id='ob_keep'").get() as { n: number }).n,
    ).toBe(1);
  });

  it('re-seed remains valid even when a candidate has children (applications) — FK order holds', () => {
    // A candidate with an application must be deletable during reset (children deleted first). If the
    // DELETE order regressed, this would throw a FOREIGN KEY error instead of resetting cleanly.
    db.prepare(
      `INSERT INTO applications
         (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
          scoring_version, created_at, updated_at)
       VALUES ('a_fk', 'r12', 'c01', '{}', '{}', 80, ?, 't', 't')`,
    ).run(SCORING_VERSION);
    expect(() => seed(db)).not.toThrow();
    expect((db.prepare('SELECT COUNT(*) n FROM candidates').get() as { n: number }).n).toBe(
      SEEDED_CANDIDATES,
    );
  });

  it('gives a password hash to exactly the login-enabled staff personas (hm + hr), no others', () => {
    // 1.18.0: hiring_manager + hr are the password-login personas (finance/the approver was retired);
    // interviewer/marketing stay credential-less.
    for (const persona of ['hiring_manager', 'hr'] as const) {
      const row = db.prepare('SELECT password_hash FROM users WHERE persona = ?').get(persona) as {
        password_hash: string | null;
      };
      expect(row.password_hash, `${persona} should have a hash`).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
    }
    const otherHashes = (
      db
        .prepare(
          "SELECT COUNT(*) n FROM users WHERE persona NOT IN ('hiring_manager','hr') AND password_hash IS NOT NULL",
        )
        .get() as { n: number }
    ).n;
    expect(otherHashes).toBe(0);
  });

  it('seeds staff hashes that actually verify against their dev passwords (hm + hr)', () => {
    // Recompute scrypt(dev-password, seeded-salt) and confirm it equals the seeded hash — proves the
    // staff login will succeed, and that a wrong password would NOT.
    const cases = [
      { persona: 'hiring_manager', password: HM_DEV_PASSWORD },
      { persona: 'hr', password: HR_DEV_PASSWORD },
    ] as const;
    for (const { persona, password } of cases) {
      const row = db.prepare('SELECT password_hash FROM users WHERE persona = ?').get(persona) as {
        password_hash: string;
      };
      const [salt, hash] = row.password_hash.split(':');
      expect(salt && hash).toBeTruthy();
      const recomputed = scryptSync(password, salt as string, 64).toString('hex');
      expect(recomputed, `${persona} hash must verify`).toBe(hash);
      const wrong = scryptSync('not-the-password', salt as string, 64).toString('hex');
      expect(wrong).not.toBe(hash);
    }
  });

  it('seeds staff personas — hm + hr enabled, interviewer/marketing additive (finance retired 1.18.0)', () => {
    const personas = db
      .prepare('SELECT persona FROM users ORDER BY persona')
      .all()
      .map((r) => (r as { persona: string }).persona);
    // The users table holds staff only (candidates live in their own table). No finance user is seeded.
    expect(personas).toEqual(['hiring_manager', 'hr', 'interviewer', 'marketing']);
  });

  describe('invariants', () => {
    it('enforces UNIQUE(candidate_id, role_id) — one application per candidate per role', () => {
      const insertApp = (id: string) =>
        db
          .prepare(
            `INSERT INTO applications
               (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
                scoring_version, created_at, updated_at)
             VALUES (?, 'r12', 'c01', '{}', '{}', 80, ?, 't', 't')`,
          )
          .run(id, SCORING_VERSION);
      insertApp('app_1');
      expect(() => insertApp('app_2')).toThrow(/UNIQUE/i);
    });

    it('stores every canonical (live) candidate profile as valid JSON with the required id + status', () => {
      // Scope to live candidates: the demo legacy shell is intentionally a `draft` (name+email only).
      const rows = db
        .prepare("SELECT id, profile_json FROM candidates WHERE status = 'live'")
        .all() as {
        id: string;
        profile_json: string;
      }[];
      for (const row of rows) {
        const profile = JSON.parse(row.profile_json) as { id?: string; status?: string };
        expect(profile.id).toBe(row.id);
        expect(profile.status).toBe('live');
      }
    });

    it('populates every live candidate snapshot workModes with canonical WorkMode codes (contract 1.0.1)', () => {
      const rows = db
        .prepare("SELECT id, profile_json FROM candidates WHERE status = 'live'")
        .all() as {
        id: string;
        profile_json: string;
      }[];
      const valid = new Set(['on_site', 'hybrid', 'remote_india']);
      for (const row of rows) {
        const profile = JSON.parse(row.profile_json) as { workModes?: unknown };
        expect(Array.isArray(profile.workModes)).toBe(true);
        const workModes = profile.workModes as string[];
        expect(workModes.length).toBeGreaterThan(0);
        for (const wm of workModes) expect(valid.has(wm)).toBe(true);
      }
    });

    it('stores enum columns as canonical code values, never v8 display strings', () => {
      const workModes = db
        .prepare('SELECT DISTINCT work_mode FROM roles')
        .all()
        .map((r) => (r as { work_mode: string }).work_mode);
      for (const wm of workModes) {
        expect(['on_site', 'hybrid', 'remote_india']).toContain(wm);
      }
      // The legacy shell has a NULL search_status (no search intent yet); scope to the live set.
      const searchStatuses = db
        .prepare('SELECT DISTINCT search_status FROM candidates WHERE search_status IS NOT NULL')
        .all()
        .map((r) => (r as { search_status: string }).search_status);
      for (const s of searchStatuses) {
        expect(['active', 'open', 'exploring']).toContain(s);
      }
    });

    it('keeps every role family/sub-family pair valid per the WTW taxonomy', () => {
      const rows = db.prepare('SELECT id, job_family, sub_family FROM roles').all() as {
        id: string;
        job_family: string;
        sub_family: string | null;
      }[];
      for (const r of rows) {
        if (r.sub_family) {
          expect(isValidFamilySubPair(r.job_family, r.sub_family)).toBe(true);
        }
      }
    });
  });

  describe('FIT edge cases (inputs; exact scores are asserted in the FIT scorer, task 2.A.1)', () => {
    it('includes exactly one exploring candidate (−5 status nudge)', () => {
      const exploring = db
        .prepare("SELECT id FROM candidates WHERE search_status = 'exploring'")
        .all()
        .map((r) => (r as { id: string }).id);
      expect(exploring).toEqual(['c13']);
    });

    it('includes a non-Bangalore candidate (location dimension → 2)', () => {
      const profile = candidateProfile(db, 'c13');
      expect(String(profile['city'])).not.toContain('Bangalore');
    });

    it('sets expectedCtc exactly +15% over the r12 band max (salary → 10)', () => {
      const profile = candidateProfile(db, 'c14');
      expect(profile['expectedCtc']).toBeCloseTo(R12_BAND_MAX * 1.15, 5); // 39.1
    });

    it('sets expectedCtc exactly +30% over the r12 band max (salary → 5)', () => {
      const profile = candidateProfile(db, 'c16');
      expect(profile['expectedCtc']).toBeCloseTo(R12_BAND_MAX * 1.3, 5); // 44.2
    });

    it('omits expectedCtc entirely for the unknown-CTC candidate (salary → middle credit 8)', () => {
      const profile = candidateProfile(db, 'c15');
      expect('expectedCtc' in profile).toBe(false);
    });

    it('pins the salary-edge candidates to a job family that matches the anchor role r12', () => {
      const r12 = db.prepare("SELECT job_family FROM roles WHERE id = 'r12'").get() as {
        job_family: string;
      };
      for (const id of ['c14', 'c15', 'c16']) {
        const profile = candidateProfile(db, id);
        expect(profile['jobFamilies']).toContain(r12.job_family);
      }
    });
  });
});

describe('seed — imported-cohort guard (data safety)', () => {
  /**
   * Insert a synthetic imported candidate (Google-Form provenance) + their application to r_pc_lead,
   * plus a signals-cache row (which references candidates WITHOUT ON DELETE CASCADE, the FK that broke
   * the naive delete). Mirrors what the real importer writes.
   */
  function seedOneImport(db: Db): void {
    const profile = JSON.stringify({
      id: 'c_import_1',
      status: 'live',
      email: 'real.applicant@gmail.com',
      provenance: {
        source: 'google_form_import',
        notificationsOptOut: true,
        platformConsent: false,
      },
    });
    db.prepare(
      `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json,
         job_families_json, created_at, updated_at)
       VALUES ('c_import_1', 'real.applicant@gmail.com', 'live', 0, 1, ?, '[]', 't', 't')`,
    ).run(profile);
    db.prepare(
      `INSERT INTO applications
         (id, role_id, candidate_id, status, stage, profile_snapshot_json, fit_breakdown_json,
          fit_score, scoring_version, scoring_status, created_at, updated_at)
       VALUES ('a_import_1', 'r_pc_lead', 'c_import_1', 'new', 'applied', ?, '{}', 70, 'fit-v3',
          'complete', 't', 't')`,
    ).run(profile);
    db.prepare(
      `INSERT INTO candidate_signals_cache (candidate_id, profile_version, signals_json, model, created_at)
       VALUES ('c_import_1', 1, '[]', 'mock/model', 't')`,
    ).run();
  }

  it('DEFAULT (keepImports): a re-seed PRESERVES imported candidates, their application, and r_pc_lead', () => {
    const db = openDb(':memory:');
    seed(db); // establishes the schema + demo fixtures + r_pc_lead
    seedOneImport(db);

    const result = seed(db); // default keepImports:true

    expect(result.importsKept).toBe(1);
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM candidates WHERE id = 'c_import_1'").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM applications WHERE id = 'a_import_1'").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    // The role they applied to survives (its FK would otherwise break; re-seed must not PK-collide).
    expect(
      (db.prepare("SELECT COUNT(*) n FROM roles WHERE id = 'r_pc_lead'").get() as { n: number }).n,
    ).toBe(1);
    db.close();
  });

  it('--force-wipe (keepImports:false): a re-seed DELETES the imported cohort', () => {
    const db = openDb(':memory:');
    seed(db);
    seedOneImport(db);

    const result = seed(db, { keepImports: false });

    expect(result.importsKept).toBe(0);
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM candidates WHERE id = 'c_import_1'").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    db.close();
  });

  it('preserves imports even when the non-import fixtures around them are fully reset', () => {
    const db = openDb(':memory:');
    seed(db);
    seedOneImport(db);
    const demoBefore = (
      db.prepare("SELECT COUNT(*) n FROM candidates WHERE id = 'c01'").get() as { n: number }
    ).n;

    seed(db); // default

    // The import stayed; the demo fixtures were still reset+re-seeded (c01 present, count is fresh).
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM candidates WHERE id = 'c_import_1'").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM candidates WHERE id = 'c01'").get() as { n: number }).n,
    ).toBe(demoBefore); // demo candidate re-seeded, not orphaned
    db.close();
  });
});
