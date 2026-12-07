/**
 * FIT v3 AI-scoring runner/finalizer tests (task V3.4). Real in-memory DB (`openDb(':memory:')` +
 * `runMigrations`) with a REAL fit-v3 provisional application (a `scoreCandidateV3(...)` breakdown at
 * `scoring_status='provisional'`), plus an INJECTED fake `LlmClient` (no real API). Table-driven where
 * the shapes repeat. Covers: the happy merge (4 AI dims filled, 7 deterministic UNCHANGED, score/matched
 * recomputed, audit written), idempotency (2nd finalize → skipped, no double write/audit), a provisional
 * under-cap miss, driving to the cap → failed (+ terminal audit), the dormancy guard (non-fit-v3 row
 * untouched), a thrown-client error swallowed, the sweep backoff filter (pinned `now`), and the
 * schema_reject reason surfacing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidateProfile, FitBreakdown } from '@artpark/shared-types';
import { openDb, type Db } from '../../db/index.js';
import { runMigrations } from '../../db/migrate.js';
import type { LlmClient, LlmResult } from '../../integrations/llm/llm-client.js';
import {
  insertApplication,
  findApplicationById,
  type ApplicationRow,
} from '../../repositories/applications.repo.js';
import { scoreCandidateV3, type ScorableProfileV3 } from './fit.service.v3.js';
import { FIT_CONFIG_V3 } from './fit.config.v3.js';
import { scoreAiEvidenceAndFinalize, sweepProvisionalApplications } from './ai-scoring-runner.js';

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

/** A fake LLM client whose `complete` behaviour the test controls. */
function mockClient(over: Partial<LlmClient> & { result?: LlmResult }): LlmClient {
  return {
    enabled: over.enabled ?? true,
    model: over.model ?? 'mock/model',
    complete:
      over.complete ?? (() => Promise.resolve(over.result ?? { ok: false, reason: 'error' })),
  };
}

/** A valid LLM JSON reply (quotes copied from the candidate evidence below). */
function validReply(
  points: { work?: number; project?: number; culture?: number; edu?: number } = {},
): string {
  return JSON.stringify({
    work_relevance: {
      points: points.work ?? 16,
      evidence: 'Shipped a SLAM pipeline deployed on 40 field robots.',
      reason: 'Directly relevant robotics work.',
    },
    project_impact: {
      points: points.project ?? 11,
      evidence: 'https://github.com/x/slam-demo',
      reason: 'A shipped, linked SLAM project.',
    },
    culture_environment: {
      points: points.culture ?? 6,
      evidence: 'Founded and led the robotics guild from scratch.',
      reason: 'Created and owned a new initiative.',
    },
    education_relevance: {
      points: points.edu ?? 5,
      evidence: 'M.Tech Robotics',
      reason: 'Directly relevant degree.',
    },
  });
}

/** The candidate profile snapshot (rich enough that the 6 deterministic dims earn a solid subtotal). */
function profileSnapshot(): CandidateProfile & ScorableProfileV3 {
  return {
    id: 'c_run',
    status: 'live',
    profileVersion: 3,
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    workModes: ['on_site'],
    experience: '4-6',
    expectedCtc: 20,
    notice: 'immediate',
    city: 'Bangalore',
    skills: ['SLAM', 'C++', 'ROS2'],
    workHistory: [
      {
        title: 'Robotics Engineer',
        company: 'FieldBots',
        dates: '2019 – Present',
        description: 'Shipped a SLAM pipeline deployed on 40 field robots.',
      },
    ],
    education: [{ degree: 'M.Tech Robotics', school: 'IISc', years: '2016 – 2018' }],
    resumeUploaded: true,
    projectLinks: ['https://github.com/x/slam-demo'],
    projectFiles: [],
    tagline: 'Perception engineer for field robots.',
  };
}

/** Insert the role the applications point at (matches the profile's family/skills). */
function insertRoleRow(db: Db, id = 'r_run'): void {
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, sub_family, status,
       required_skills_json, nice_to_have_skills_json, salary_band_json, jd_json, created_at, updated_at)
     VALUES (@id, 'Perception Engineer', 'on_site', 'full_time', '3_6',
       'Systems, Hardware & Advanced Engineering', 'Robotics Engineering', 'live',
       @required, @nice, @salary, @jd, 't', 't')`,
  ).run({
    id,
    required: JSON.stringify(['SLAM', 'C++', 'ROS2']),
    nice: JSON.stringify(['sensor fusion']),
    salary: JSON.stringify({ min: 18, max: 26 }),
    jd: JSON.stringify({
      summary: 'Build the perception stack for field robots.',
      doing: ['Ship SLAM in the field'],
      looking: ['5+ years robotics', 'Strong C++'],
    }),
  });
}

function insertCandidateRow(db: Db, id = 'c_run'): void {
  db.prepare(
    `INSERT INTO candidates (id, profile_json, created_at, updated_at) VALUES (?, '{}', 't', 't')`,
  ).run(id);
}

/** The scorable role that produces the same deterministic breakdown the runner will resolve from the DB. */
function scorableRole() {
  return {
    jobFamily: 'Systems, Hardware & Advanced Engineering' as const,
    subFamily: 'Robotics Engineering' as const,
    workMode: 'on_site' as const,
    experience: '3_6' as const,
    salaryBand: { min: 18, max: 26 },
    requiredSkills: ['SLAM', 'C++', 'ROS2'],
    niceToHaveSkills: ['sensor fusion'],
  };
}

/**
 * Insert a REAL fit-v3 provisional application: a `scoreCandidateV3(...)` breakdown stored as JSON with
 * `scoring_status='provisional'`. Returns the application id + the deterministic subtotal.
 */
function insertProvisionalApp(
  db: Db,
  opts: { roleId?: string; candidateId?: string; scoringVersion?: string } = {},
): { id: string; deterministicSubtotal: number; breakdown: FitBreakdown } {
  const profile = profileSnapshot();
  const breakdown = scoreCandidateV3(profile, scorableRole());
  const row = insertApplication(db, {
    roleId: opts.roleId ?? 'r_run',
    candidateId: opts.candidateId ?? 'c_run',
    profileSnapshotJson: JSON.stringify(profile),
    fitBreakdownJson: JSON.stringify(breakdown),
    fitScore: breakdown.score,
    scoringVersion: opts.scoringVersion ?? 'fit-v3',
    scoringStatus: 'provisional',
  });
  return { id: row.id, deterministicSubtotal: breakdown.deterministicSubtotal, breakdown };
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  insertRoleRow(db);
  insertCandidateRow(db);
  return db;
}

function aiScoredAuditCount(db: Db): number {
  return (
    db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'application.ai_scored'").get() as {
      n: number;
    }
  ).n;
}
function failedAuditRow(db: Db): { payload_json: string } | undefined {
  return db
    .prepare("SELECT payload_json FROM audit_log WHERE action = 'application.ai_scoring_failed'")
    .get() as { payload_json: string } | undefined;
}
function reload(db: Db, id: string): ApplicationRow {
  const row = findApplicationById(db, id);
  if (!row) throw new Error(`application ${id} vanished`);
  return row;
}

// The 7 deterministic dimension keys — the anchor the merge must never touch.
const DETERMINISTIC = new Set([
  'skills',
  'experience',
  'salary',
  'practical_fit',
  'environment_background',
  'family_tags',
  'profile_signal',
]);

// ---------------------------------------------------------------------------
// Tests.
// ---------------------------------------------------------------------------

describe('ai-scoring-runner: scoreAiEvidenceAndFinalize', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
  });
  afterEach(() => db.close());

  it('happy: valid evidence → row complete, AI dims filled, 7 deterministic UNCHANGED, score/matched recomputed, audit written', async () => {
    const { id, deterministicSubtotal, breakdown: before } = insertProvisionalApp(db);
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );

    const outcome = await scoreAiEvidenceAndFinalize(db, id, mockClient({ complete }));
    expect(outcome).toBe('completed');
    expect(complete).toHaveBeenCalledTimes(1);

    const row = reload(db, id);
    expect(row.scoring_status).toBe('complete');

    type MergedRow = FitBreakdown['breakdown'][number] & { evidence?: string };
    const merged = JSON.parse(row.fit_breakdown_json) as Omit<FitBreakdown, 'breakdown'> & {
      breakdown: MergedRow[];
    };

    // score == deterministicSubtotal + AI earned (16 + 11 + 6 + 5 = 38).
    const aiEarned = 16 + 11 + 6 + 5;
    expect(row.fit_score).toBe(deterministicSubtotal + aiEarned);
    expect(merged.score).toBe(deterministicSubtotal + aiEarned);
    expect(row.fit_score).toBeLessThanOrEqual(100);

    // The 4 AI rows now carry earned + evidence.
    const work = merged.breakdown.find((d) => d.dimension === 'work_relevance');
    const project = merged.breakdown.find((d) => d.dimension === 'project_impact');
    const culture = merged.breakdown.find((d) => d.dimension === 'culture_environment');
    const edu = merged.breakdown.find((d) => d.dimension === 'education_relevance');
    expect(work).toMatchObject({ earned: 16, max: 18 });
    expect(project).toMatchObject({ earned: 11, max: 13 });
    expect(culture).toMatchObject({ earned: 6, max: 9 });
    expect(edu).toMatchObject({ earned: 5, max: 5 });
    expect(work?.evidence).toBe('Shipped a SLAM pipeline deployed on 40 field robots.');
    expect(culture?.evidence).toBe('Founded and led the robotics guild from scratch.');

    // The 7 deterministic rows are byte-identical to the pre-merge breakdown.
    for (const dim of DETERMINISTIC) {
      const beforeRow = before.breakdown.find((d) => d.dimension === dim);
      const afterRow = merged.breakdown.find((d) => d.dimension === dim);
      expect(afterRow).toEqual(beforeRow);
    }

    // matched recomputed against the v3 threshold (from the config, not a literal).
    expect(merged.matched).toBe(row.fit_score >= FIT_CONFIG_V3.matchedThreshold);

    expect(aiScoredAuditCount(db)).toBe(1);
    const payload = JSON.parse(
      (
        db
          .prepare("SELECT payload_json FROM audit_log WHERE action='application.ai_scored'")
          .get() as { payload_json: string }
      ).payload_json,
    ) as Record<string, unknown>;
    expect(payload).toMatchObject({ roleId: 'r_run', source: 'llm', model: 'mock/model' });
    expect(payload['score']).toBe(row.fit_score);
    // Event-only — no evidence text leaked into the audit row.
    expect(JSON.stringify(payload)).not.toContain('SLAM');
  });

  it('idempotent: a 2nd finalize on the now-complete row → skipped, no double write, no 2nd audit', async () => {
    const { id } = insertProvisionalApp(db);
    const client = mockClient({
      complete: () =>
        Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    });

    expect(await scoreAiEvidenceAndFinalize(db, id, client)).toBe('completed');
    const firstScore = reload(db, id).fit_score;
    const firstUpdatedAt = reload(db, id).updated_at;

    // Simulates the setImmediate-vs-sweep race: a 2nd call on a row already `complete`.
    expect(await scoreAiEvidenceAndFinalize(db, id, client)).toBe('skipped');
    const row = reload(db, id);
    expect(row.fit_score).toBe(firstScore);
    expect(row.updated_at).toBe(firstUpdatedAt); // no write
    expect(aiScoredAuditCount(db)).toBe(1); // no 2nd audit
  });

  it('provisional under cap: {ok:false,timeout} → stays provisional, attempts=1, last_attempt set, NO terminal audit', async () => {
    const { id } = insertProvisionalApp(db);
    const client = mockClient({
      complete: () => Promise.resolve<LlmResult>({ ok: false, reason: 'timeout' }),
    });

    const outcome = await scoreAiEvidenceAndFinalize(db, id, client);
    expect(outcome).toBe('provisional');

    const row = reload(db, id);
    expect(row.scoring_status).toBe('provisional');
    expect(row.ai_scoring_attempts).toBe(1);
    expect(row.ai_last_attempt_at).not.toBeNull();
    expect(failedAuditRow(db)).toBeUndefined();
    expect(aiScoredAuditCount(db)).toBe(0);
  });

  it('cap → failed: driving 5 attempts flips to failed with a terminal audit, then a 6th call is skipped', async () => {
    const { id } = insertProvisionalApp(db);
    const client = mockClient({
      complete: () => Promise.resolve<LlmResult>({ ok: false, reason: 'error' }),
    });

    const outcomes: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      outcomes.push(await scoreAiEvidenceAndFinalize(db, id, client));
    }
    // First 4 stay provisional; the 5th hits the cap and fails.
    expect(outcomes).toEqual([
      'provisional',
      'provisional',
      'provisional',
      'provisional',
      'failed',
    ]);

    const row = reload(db, id);
    expect(row.scoring_status).toBe('failed');
    expect(row.ai_scoring_attempts).toBe(5);

    const failed = failedAuditRow(db);
    expect(failed).toBeDefined();
    const payload = JSON.parse(failed!.payload_json) as Record<string, unknown>;
    expect(payload).toMatchObject({ roleId: 'r_run', reason: 'api_error', attempts: 5 });

    // A 6th call: the row is no longer provisional → skipped, no further mutation.
    expect(await scoreAiEvidenceAndFinalize(db, id, client)).toBe('skipped');
    expect(reload(db, id).ai_scoring_attempts).toBe(5);
  });

  it('dormancy guard: a non-fit-v3 provisional row is skipped and left untouched', async () => {
    insertCandidateRow(db, 'c_v1');
    const { id } = insertProvisionalApp(db, { candidateId: 'c_v1', scoringVersion: 'fit-v1' });
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    );

    const outcome = await scoreAiEvidenceAndFinalize(db, id, mockClient({ complete }));
    expect(outcome).toBe('skipped');
    expect(complete).not.toHaveBeenCalled(); // never even reached the AI layer

    const row = reload(db, id);
    expect(row.scoring_status).toBe('provisional'); // untouched
    expect(row.ai_scoring_attempts).toBe(0);
  });

  it('a thrown client error is swallowed: row stays provisional (attempt recorded), returns without throwing', async () => {
    const { id } = insertProvisionalApp(db);
    const client = mockClient({
      complete: () => {
        throw new Error('boom — provider client blew up');
      },
    });

    // Must NOT reject — the runner catches everything.
    const outcome = await scoreAiEvidenceAndFinalize(db, id, client);
    expect(outcome).toBe('provisional');

    const row = reload(db, id);
    expect(row.scoring_status).toBe('provisional');
    expect(row.ai_scoring_attempts).toBe(1); // best-effort attempt recorded in the catch
  });

  it('schema_reject reason: malformed JSON twice → provisional, reason surfaced, did NOT finalize', async () => {
    const { id } = insertProvisionalApp(db);
    const complete = vi.fn(() =>
      Promise.resolve<LlmResult>({ ok: true, text: 'not json at all', model: 'mock/model' }),
    );

    const outcome = await scoreAiEvidenceAndFinalize(db, id, mockClient({ complete }));
    expect(outcome).toBe('provisional');
    expect(complete).toHaveBeenCalledTimes(2); // one call + one retry inside the AI layer

    const row = reload(db, id);
    expect(row.scoring_status).toBe('provisional'); // did NOT finalize
    expect(row.ai_scoring_attempts).toBe(1);
    expect(aiScoredAuditCount(db)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Sweep.
// ---------------------------------------------------------------------------

describe('ai-scoring-runner: sweepProvisionalApplications', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
    // Two more candidates so we can seed three distinct provisional applications (unique per role/cand).
    insertCandidateRow(db, 'c_a');
    insertCandidateRow(db, 'c_b');
    insertCandidateRow(db, 'c_c');
    insertRoleRow(db, 'r_a');
    insertRoleRow(db, 'r_b');
    insertRoleRow(db, 'r_c');
  });
  afterEach(() => db.close());

  /** Force a row's attempt count + last-attempt timestamp so the backoff filter can be exercised. */
  function pinAttempt(id: string, attempts: number, lastAt: string | null): void {
    db.prepare(
      `UPDATE applications SET ai_scoring_attempts = @a, ai_last_attempt_at = @at WHERE id = @id`,
    ).run({ id, a: attempts, at: lastAt });
  }

  it('backoff filter: only DUE rows are attempted (pinned now); a within-backoff row is skipped', async () => {
    // NOW pinned. BACKOFF_SECONDS = [0,60,300,1800,7200] indexed by current attempt count.
    const now = '2026-07-20T12:00:00.000Z';
    const nowMs = Date.parse(now);

    // Row A: never attempted → DUE immediately.
    const a = insertProvisionalApp(db, { roleId: 'r_a', candidateId: 'c_a' });
    pinAttempt(a.id, 0, null);

    // Row B: 1 attempt, last attempt 61s ago → BACKOFF_SECONDS[1]=60 elapsed → DUE.
    const b = insertProvisionalApp(db, { roleId: 'r_b', candidateId: 'c_b' });
    pinAttempt(b.id, 1, new Date(nowMs - 61_000).toISOString());

    // Row C: 2 attempts, last attempt 100s ago → BACKOFF_SECONDS[2]=300 NOT elapsed → NOT due.
    const c = insertProvisionalApp(db, { roleId: 'r_c', candidateId: 'c_c' });
    pinAttempt(c.id, 2, new Date(nowMs - 100_000).toISOString());

    const client = mockClient({
      complete: () =>
        Promise.resolve<LlmResult>({ ok: true, text: validReply(), model: 'mock/model' }),
    });
    const tally = await sweepProvisionalApplications(db, client, now);

    // A + B were due (2 attempts, both complete); C was within backoff (skipped, untouched).
    expect(tally).toEqual({ attempted: 2, completed: 2, failed: 0 });
    expect(reload(db, a.id).scoring_status).toBe('complete');
    expect(reload(db, b.id).scoring_status).toBe('complete');
    expect(reload(db, c.id).scoring_status).toBe('provisional');
    expect(reload(db, c.id).ai_scoring_attempts).toBe(2); // untouched
  });

  it('sweep tally counts failures: a due row at attempt 4 with a failing client → failed', async () => {
    const now = '2026-07-20T12:00:00.000Z';
    const nowMs = Date.parse(now);

    // Row at attempt 4, last attempt well past BACKOFF_SECONDS[4]=7200s → DUE; a failing client caps it.
    const a = insertProvisionalApp(db, { roleId: 'r_a', candidateId: 'c_a' });
    pinAttempt(a.id, 4, new Date(nowMs - 8000_000).toISOString());

    const client = mockClient({
      complete: () => Promise.resolve<LlmResult>({ ok: false, reason: 'error' }),
    });
    const tally = await sweepProvisionalApplications(db, client, now);

    expect(tally).toEqual({ attempted: 1, completed: 0, failed: 1 });
    expect(reload(db, a.id).scoring_status).toBe('failed');
    expect(reload(db, a.id).ai_scoring_attempts).toBe(5);
  });

  it('sweep with no due rows returns a zero tally', async () => {
    const now = '2026-07-20T12:00:00.000Z';
    const nowMs = Date.parse(now);
    const c = insertProvisionalApp(db, { roleId: 'r_c', candidateId: 'c_c' });
    pinAttempt(c.id, 2, new Date(nowMs - 10_000).toISOString()); // within BACKOFF_SECONDS[2]=300

    const tally = await sweepProvisionalApplications(
      db,
      mockClient({ complete: () => Promise.resolve<LlmResult>({ ok: false, reason: 'error' }) }),
      now,
    );
    expect(tally).toEqual({ attempted: 0, completed: 0, failed: 0 });
  });
});
