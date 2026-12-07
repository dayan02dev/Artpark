/**
 * FIT v3 apply-path wiring (task V3.4). Verifies that `createApplication` — under the v3 scoring mode —
 * stores the deterministic v3 breakdown `provisional` and that the injected LLM client finalizes it to
 * `complete`; and that v1 mode, when EXPLICITLY selected, still stores a `complete` fit-v1 row (v3 is now
 * the active default since the flip, but v1 scoring stays available for historical rows).
 *
 * Real in-memory DB. The setImmediate scheduling is NOT relied on: we drive the finalizer synchronously
 * via the runner (the mode switch + client injection are the seams under test). The mode override is
 * always restored in afterEach so no other test sees a v3 default.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CandidateProfile } from '@artpark/shared-types';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { findApplicationById } from '../repositories/applications.repo.js';
import { scoreAiEvidenceAndFinalize } from './fit/index.js';
import { createApplication, setScoringModeForTests } from './applications.service.js';

// ── fixtures ──────────────────────────────────────────────────────────────

function liveProfile(id = 'c_v3'): CandidateProfile & { skills?: string[] } {
  return {
    id,
    status: 'live',
    profileVersion: 2,
    consent: true,
    firstName: 'Test',
    lastName: 'Candidate',
    email: `${id}@example.com`,
    city: 'Bangalore',
    notice: 'immediate',
    workModes: ['on_site'],
    tracks: ['artpark'],
    experience: '4-6',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    expectedCtc: 20,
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
    projectLinks: ['https://github.com/x/slam-demo'],
    createdAt: 't',
    updatedAt: 't',
  };
}

function seedLiveCandidate(db: Db, id = 'c_v3'): void {
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 2, @profile, 't', 't')`,
  ).run({ id, email: `${id}@example.com`, profile: JSON.stringify(liveProfile(id)) });
}

function seedLiveRole(db: Db, id = 'r_v3'): void {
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
    jd: JSON.stringify({ summary: 'Build the perception stack for field robots.' }),
  });
}

function validReply(): LlmResult {
  return {
    ok: true,
    model: 'mock/model',
    text: JSON.stringify({
      work_relevance: {
        points: 18,
        evidence: 'Shipped a SLAM pipeline deployed on 40 field robots.',
        reason: 'Directly relevant robotics work.',
      },
      project_impact: {
        points: 11,
        evidence: 'https://github.com/x/slam-demo',
        reason: 'A shipped, linked SLAM project.',
      },
      culture_environment: {
        points: 6,
        evidence: 'Founded and led the robotics guild from scratch.',
        reason: 'Created and owned a new initiative.',
      },
      education_relevance: { points: 5, evidence: 'M.Tech Robotics', reason: 'Relevant degree.' },
    }),
  };
}

function mockClient(result: LlmResult, enabled = true): LlmClient {
  return { enabled, model: 'mock/model', complete: () => Promise.resolve(result) };
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  seedLiveCandidate(db);
  seedLiveRole(db);
  return db;
}

afterEach(() => setScoringModeForTests(null));

// ── tests ─────────────────────────────────────────────────────────────────

describe('createApplication — scoring mode wiring (V3.4)', () => {
  it('v1 mode (explicit): stores a complete fit-v1 application, no provisional state', () => {
    // The active default is now v3 (the scoring-finalization flip). v1 scoring is NOT dead — it stays
    // available for historical rows — so we assert it still works when explicitly selected.
    const db = ctx();
    setScoringModeForTests('v1');
    const app = createApplication(db, 'c_v3', { roleId: 'r_v3' });
    expect(app.scoringStatus).toBe('complete');
    expect(app.scoringVersion).toBe('fit-v1');
    const row = findApplicationById(db, app.id);
    expect(row?.scoring_status).toBe('complete');
    expect(row?.ai_scoring_attempts).toBe(0);
    db.close();
  });

  it('v3 mode: stores a PROVISIONAL fit-v3 application at the deterministic subtotal (≤55)', () => {
    const db = ctx();
    setScoringModeForTests('v3');
    // No LLM key on the default client → the row is created provisional and simply stays that way here
    // (the background finalize is a no-op without a key); we drive the finalizer explicitly below.
    const app = createApplication(db, 'c_v3', { roleId: 'r_v3' }, mockClient(validReply(), false));
    expect(app.scoringStatus).toBe('provisional');
    expect(app.scoringVersion).toBe('fit-v3');
    expect(app.fit.score).toBeLessThanOrEqual(55); // deterministicMax
    expect(app.fit.matched).toBe(false); // ≤55 can't reach the matched threshold on the deterministic layer.
    db.close();
  });

  it('v3 mode + a working LLM client: the finalizer completes the provisional row to a full /100 score', async () => {
    const db = ctx();
    setScoringModeForTests('v3');
    const client = mockClient(validReply());
    const app = createApplication(db, 'c_v3', { roleId: 'r_v3' }, client);
    expect(app.scoringStatus).toBe('provisional');
    const provisionalScore = app.fit.score;

    // Drive the background unit synchronously (the same call the setImmediate schedules).
    const outcome = await scoreAiEvidenceAndFinalize(db, app.id, client);
    expect(outcome).toBe('completed');

    const row = findApplicationById(db, app.id);
    expect(row?.scoring_status).toBe('complete');
    expect(row?.fit_score).toBe(provisionalScore + 18 + 11 + 6 + 5); // deterministic + AI earned (4 dims).
    db.close();
  });
});
