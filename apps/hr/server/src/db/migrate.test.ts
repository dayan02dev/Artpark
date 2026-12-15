import { describe, it, expect } from 'vitest';
import { SCORING_VERSION } from '@artpark/shared-types';
import { openDb } from './index.js';
import { runMigrations } from './migrate.js';

const EXPECTED_TABLES = [
  'ai_evidence_cache',
  'applications',
  'audit_log',
  'candidate_comments',
  'candidate_hidden_orgs',
  'candidate_signals_cache',
  'candidates',
  'narrative_cache',
  'org_settings',
  'otp_codes',
  'outbox',
  'role_approvals',
  'role_marketing_posts',
  'roles',
  'schema_migrations',
  'users',
];

function tableNames(db: ReturnType<typeof openDb>): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => (r as { name: string }).name);
}

describe('runMigrations', () => {
  it('creates every v1 table on a fresh database', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    expect(tableNames(db)).toEqual(EXPECTED_TABLES);
    db.close();
  });

  it('is idempotent — a second run applies nothing new', () => {
    const db = openDb(':memory:');
    const first = runMigrations(db);
    const second = runMigrations(db);
    expect(first).toEqual([
      '001_init.sql',
      '002_narrative_cache.sql',
      '003_hired_status.sql',
      '004_role_skills.sql',
      '005_ai_evidence_cache.sql',
      '006_scoring_status.sql',
      '007_finance_persona.sql',
      '008_role_approvals.sql',
      '009_finance_outbox_kinds.sql',
      '010_candidate_signals_cache.sql',
      '011_candidate_comments.sql',
      '012_comment_ratings.sql',
      '013_org_settings.sql',
      '014_role_marketing.sql',
      '015_role_owner.sql',
      '016_user_tir_entity.sql',
      '017_tir_overview.sql',
      '018_role_is_demo.sql',
      '019_custom_questions.sql',
      '020_auth_user_link.sql',
    ]);
    expect(second).toEqual([]);
    db.close();
  });

  it('records one schema_migrations row per applied file', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db); // no duplicate rows on re-run
    const versions = db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all()
      .map((r) => (r as { version: string }).version);
    expect(versions).toEqual([
      '001_init.sql',
      '002_narrative_cache.sql',
      '003_hired_status.sql',
      '004_role_skills.sql',
      '005_ai_evidence_cache.sql',
      '006_scoring_status.sql',
      '007_finance_persona.sql',
      '008_role_approvals.sql',
      '009_finance_outbox_kinds.sql',
      '010_candidate_signals_cache.sql',
      '011_candidate_comments.sql',
      '012_comment_ratings.sql',
      '013_org_settings.sql',
      '014_role_marketing.sql',
      '015_role_owner.sql',
      '016_user_tir_entity.sql',
      '017_tir_overview.sql',
      '018_role_is_demo.sql',
      '019_custom_questions.sql',
      '020_auth_user_link.sql',
    ]);
    db.close();
  });

  it('does NOT build v1.1 tables (refresh_tokens / sessions / pipeline_events)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const names = tableNames(db);
    expect(names).not.toContain('refresh_tokens');
    expect(names).not.toContain('sessions');
    expect(names).not.toContain('pipeline_events');
    db.close();
  });

  it('enforces foreign keys (per-connection pragma is on)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    // an application referencing a non-existent role/candidate must be rejected
    const insertOrphan = () =>
      db
        .prepare(
          `INSERT INTO applications
             (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
              scoring_version, created_at, updated_at)
           VALUES ('a_orphan', 'nope', 'nope', '{}', '{}', 10, 'fit-v1', 't', 't')`,
        )
        .run();
    expect(insertOrphan).toThrow(/FOREIGN KEY/i);
    db.close();
  });

  it('reserves v1.1 role status and pipeline stage values in the CHECK constraints', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    // v1.1 role statuses must be storable additively
    for (const status of ['submitted', 'approved']) {
      expect(() =>
        db
          .prepare(
            `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
               created_at, updated_at)
             VALUES (?, 't', 'hybrid', 'full_time', '3_6', 'Software, AI & Computational Engineering',
               ?, 't', 't')`,
          )
          .run(`role_${status}`, status),
      ).not.toThrow();
    }
    // an invalid status must still be rejected
    expect(() =>
      db
        .prepare(
          `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
             created_at, updated_at)
           VALUES ('role_bad', 't', 'hybrid', 'full_time', '3_6',
             'Software, AI & Computational Engineering', 'bogus', 't', 't')`,
        )
        .run(),
    ).toThrow(/CHECK/i);
    db.close();
  });

  it('applies migrations atomically — a mid-file failure leaves NO partial schema', () => {
    // Simulate what runMigrations does per file (exec sql + record version) but with a file that
    // fails partway: the CREATE succeeds, then a bad statement throws. The whole transaction must
    // roll back so neither the table nor the schema_migrations row survives — otherwise a re-run
    // would skip a half-applied migration and leave the DB permanently broken.
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const partialSql = `CREATE TABLE half_applied (id TEXT); INSERT INTO does_not_exist VALUES (1);`;
    expect(() =>
      db.transaction(() => {
        db.exec(partialSql);
        db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
          '999_bad.sql',
          't',
        );
      })(),
    ).toThrow();
    const leftoverTable = (
      db
        .prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='half_applied'")
        .get() as { n: number }
    ).n;
    const leftoverVersion = (
      db.prepare("SELECT COUNT(*) n FROM schema_migrations WHERE version='999_bad.sql'").get() as {
        n: number;
      }
    ).n;
    expect(leftoverTable).toBe(0);
    expect(leftoverVersion).toBe(0);
    db.close();
  });

  it('recovers after a crash that left schema_migrations empty — all migrations re-apply cleanly', () => {
    // Model a process that died before anything was recorded: schema_migrations exists but is empty
    // and no domain tables were created. runMigrations must (re)apply every file, not assume they ran.
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const ran = runMigrations(db);
    expect(ran).toEqual([
      '001_init.sql',
      '002_narrative_cache.sql',
      '003_hired_status.sql',
      '004_role_skills.sql',
      '005_ai_evidence_cache.sql',
      '006_scoring_status.sql',
      '007_finance_persona.sql',
      '008_role_approvals.sql',
      '009_finance_outbox_kinds.sql',
      '010_candidate_signals_cache.sql',
      '011_candidate_comments.sql',
      '012_comment_ratings.sql',
      '013_org_settings.sql',
      '014_role_marketing.sql',
      '015_role_owner.sql',
      '016_user_tir_entity.sql',
      '017_tir_overview.sql',
      '018_role_is_demo.sql',
      '019_custom_questions.sql',
      '020_auth_user_link.sql',
    ]);
    expect(tableNames(db)).toEqual(EXPECTED_TABLES);
    db.close();
  });

  it('opens fresh connections with foreign_keys already ON (pragma is not sticky across connections)', () => {
    // foreign_keys is a per-connection pragma OFF by default; openDb must set it every time.
    const db = openDb(':memory:');
    const fk = db.pragma('foreign_keys', { simple: true });
    expect(fk).toBe(1);
    db.close();
  });

  it('reserves all 9 PipelineStage values incl. the 5 for v1.1, and rejects an unknown stage', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
         created_at, updated_at)
       VALUES ('r_s', 't', 'hybrid', 'full_time', '3_6',
         'Software, AI & Computational Engineering', 'live', 't', 't')`,
    ).run();
    const stages = [
      'applied',
      'requested',
      'interviewing',
      'feedback_pending',
      'shortlisted',
      'salary',
      'offer',
      'hired',
      'rejected',
    ];
    stages.forEach((stage, i) => {
      // each candidate row satisfies the FK and the UNIQUE(candidate_id, role_id) pair.
      db.prepare(
        `INSERT INTO candidates (id, profile_json, created_at, updated_at)
         VALUES (?, '{}', 't', 't')`,
      ).run(`cand_${i}`);
      expect(() =>
        db
          .prepare(
            `INSERT INTO applications
               (id, role_id, candidate_id, stage, profile_snapshot_json, fit_breakdown_json,
                fit_score, scoring_version, created_at, updated_at)
             VALUES (?, 'r_s', ?, ?, '{}', '{}', 50, ?, 't', 't')`,
          )
          .run(`app_${i}`, `cand_${i}`, stage, SCORING_VERSION),
      ).not.toThrow();
    });
    db.prepare(
      `INSERT INTO candidates (id, profile_json, created_at, updated_at)
       VALUES ('cand_bad', '{}', 't', 't')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO applications
             (id, role_id, candidate_id, stage, profile_snapshot_json, fit_breakdown_json,
              fit_score, scoring_version, created_at, updated_at)
           VALUES ('app_bad', 'r_s', 'cand_bad', 'teleported', '{}', '{}', 50, ?, 't', 't')`,
        )
        .run(SCORING_VERSION),
    ).toThrow(/CHECK/i);
    db.close();
  });

  it('constrains ApplicationStatus to the v1 set and rejects unknown statuses', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
         created_at, updated_at)
       VALUES ('r_st', 't', 'hybrid', 'full_time', '3_6',
         'Software, AI & Computational Engineering', 'live', 't', 't')`,
    ).run();
    ['new', 'reviewed', 'shortlisted', 'rejected', 'hired'].forEach((status, i) => {
      db.prepare(
        `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES (?, '{}', 't', 't')`,
      ).run(`cs_${i}`);
      expect(() =>
        db
          .prepare(
            `INSERT INTO applications
               (id, role_id, candidate_id, status, profile_snapshot_json, fit_breakdown_json,
                fit_score, scoring_version, created_at, updated_at)
             VALUES (?, 'r_st', ?, ?, '{}', '{}', 50, ?, 't', 't')`,
          )
          .run(`ast_${i}`, `cs_${i}`, status, SCORING_VERSION),
      ).not.toThrow();
    });
    db.prepare(
      `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('cs_bad', '{}', 't', 't')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO applications
             (id, role_id, candidate_id, status, profile_snapshot_json, fit_breakdown_json,
              fit_score, scoring_version, created_at, updated_at)
           VALUES ('ast_bad', 'r_st', 'cs_bad', 'interviewing', '{}', '{}', 50, ?, 't', 't')`,
        )
        .run(SCORING_VERSION),
    ).toThrow(/CHECK/i);
    db.close();
  });

  it('enforces NOT NULL on the invariant application columns (snapshot / breakdown / score / version)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
         created_at, updated_at)
       VALUES ('r_nn', 't', 'hybrid', 'full_time', '3_6',
         'Software, AI & Computational Engineering', 'live', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('c_nn', '{}', 't', 't')`,
    ).run();
    // invariant #1: an application MUST carry snapshot + breakdown + score + scoring_version.
    const nullColumns: Record<string, string> = {
      profile_snapshot_json: `NULL, '{}', 50, 'fit-v1'`,
      fit_breakdown_json: `'{}', NULL, 50, 'fit-v1'`,
      fit_score: `'{}', '{}', NULL, 'fit-v1'`,
      scoring_version: `'{}', '{}', 50, NULL`,
    };
    for (const [col, values] of Object.entries(nullColumns)) {
      expect(
        () =>
          db
            .prepare(
              `INSERT INTO applications
                 (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
                  scoring_version, created_at, updated_at)
               VALUES ('a_${col}', 'r_nn', 'c_nn', ${values}, 't', 't')`,
            )
            .run(),
        `${col} should be NOT NULL`,
      ).toThrow(/NOT NULL/i);
    }
    db.close();
  });

  it('006 adds the scoring-status columns, defaulting existing rows to complete (V3.4)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const cols = (db.prepare(`PRAGMA table_info(applications)`).all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(cols).toContain('scoring_status');
    expect(cols).toContain('ai_scoring_attempts');
    expect(cols).toContain('ai_last_attempt_at');

    // A row inserted WITHOUT the new columns inherits the defaults: complete / 0 / NULL.
    db.prepare(
      `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, status,
         created_at, updated_at)
       VALUES ('r_ss', 't', 'hybrid', 'full_time', '3_6',
         'Software, AI & Computational Engineering', 'live', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES ('c_ss', '{}', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO applications
         (id, role_id, candidate_id, profile_snapshot_json, fit_breakdown_json, fit_score,
          scoring_version, created_at, updated_at)
       VALUES ('a_ss', 'r_ss', 'c_ss', '{}', '{}', 50, 'fit-v1', 't', 't')`,
    ).run();
    const row = db
      .prepare(
        `SELECT scoring_status, ai_scoring_attempts, ai_last_attempt_at FROM applications WHERE id = 'a_ss'`,
      )
      .get() as {
      scoring_status: string;
      ai_scoring_attempts: number;
      ai_last_attempt_at: string | null;
    };
    expect(row).toEqual({
      scoring_status: 'complete',
      ai_scoring_attempts: 0,
      ai_last_attempt_at: null,
    });
    db.close();
  });

  it('rejects invalid candidate status and search_status codes (v8 display strings never leak in)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    // status is CHECK ('draft','live'); a v8-style display string must be rejected.
    expect(() =>
      db
        .prepare(
          `INSERT INTO candidates (id, status, profile_json, created_at, updated_at)
           VALUES ('c_bs', 'Live', '{}', 't', 't')`,
        )
        .run(),
    ).toThrow(/CHECK/i);
    // search_status is CHECK ('active','open','exploring'); 'Actively looking' must be rejected.
    expect(() =>
      db
        .prepare(
          `INSERT INTO candidates (id, search_status, profile_json, created_at, updated_at)
           VALUES ('c_bss', 'Actively looking', '{}', 't', 't')`,
        )
        .run(),
    ).toThrow(/CHECK/i);
    db.close();
  });

  it('enforces UNIQUE(email) on users and candidates', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.prepare(
      `INSERT INTO users (id, email, name, persona, created_at, updated_at)
       VALUES ('u1', 'dup@artpark.in', 'A', 'hr', 't', 't')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO users (id, email, name, persona, created_at, updated_at)
           VALUES ('u2', 'dup@artpark.in', 'B', 'hr', 't', 't')`,
        )
        .run(),
    ).toThrow(/UNIQUE/i);
    db.prepare(
      `INSERT INTO candidates (id, email, profile_json, created_at, updated_at)
       VALUES ('cu1', 'dupc@artpark.in', '{}', 't', 't')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO candidates (id, email, profile_json, created_at, updated_at)
           VALUES ('cu2', 'dupc@artpark.in', '{}', 't', 't')`,
        )
        .run(),
    ).toThrow(/UNIQUE/i);
    db.close();
  });

  it('rejects an invalid outbox kind (email-kind CHECK is pinned)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    for (const kind of ['otp', 'application_confirm', 'shortlisted', 'rejection']) {
      expect(() =>
        db
          .prepare(
            `INSERT INTO outbox (id, to_email, subject, kind, created_at)
             VALUES (?, 'x@y.z', 's', ?, 't')`,
          )
          .run(`ob_${kind}`, kind),
      ).not.toThrow();
    }
    expect(() =>
      db
        .prepare(
          `INSERT INTO outbox (id, to_email, subject, kind, created_at)
           VALUES ('ob_bad', 'x@y.z', 's', 'newsletter', 't')`,
        )
        .run(),
    ).toThrow(/CHECK/i);
    db.close();
  });
});
