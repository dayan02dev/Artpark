/**
 * Candidate service unit tests (task 1.A.3) — the domain logic behind the wizard, exercised directly
 * against an in-memory DB (no HTTP): draft consent, per-step merge + step-field isolation, go-live
 * validation, family derivation, cultureFit heuristic, version stamping, and the audit rows every
 * state change writes (invariant #7). The HTTP/RBAC surface is covered in candidates.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { createCandidateShell, findCandidateById } from '../repositories/candidates.repo.js';
import {
  startDraft,
  getMyProfile,
  patchStep,
  goLive,
  computeCultureFit,
} from './candidates.service.js';
import type { StoredCandidateProfile } from '../db/candidate-mappers.js';
import { ApiError } from '../http/errors.js';

const EMAIL = 'priya@example.artpark.in';

/** Assert that `fn` throws an `ApiError` with the given status (and optional code). */
function expectApiError(fn: () => unknown, status: number, code?: string): void {
  try {
    fn();
    expect.unreachable('expected an ApiError to be thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(status);
    if (code !== undefined) expect(e.code).toBe(code);
  }
}

function auditActions(db: Db): string[] {
  return (db.prepare('SELECT action FROM audit_log ORDER BY id').all() as { action: string }[]).map(
    (r) => r.action,
  );
}

/** Drive a full valid wizard so go-live succeeds. Returns the candidate id. */
function fillValidWizard(db: Db, id: string): void {
  startDraft(db, id, { consent: true, firstName: 'Priya', lastName: 'Sharma' });
  patchStep(db, id, 1, { searchStatus: 'active' });
  patchStep(db, id, 2, { city: 'Bangalore', notice: '30', workModes: ['on_site', 'hybrid'] });
  patchStep(db, id, 3, {
    tracks: ['startup'],
    categories: ['Engineering', 'Research'],
    jobTypes: ['full_time'],
    experience: '4-6',
  });
  patchStep(db, id, 5, {
    orgMatrix: { nonprofit: 'pref', academic: 'pref', enterprise: 'no' },
    compPhilosophy: 'mission',
    expectedCtc: 30,
    ctcFirm: 'target',
  });
}

describe('candidate service', () => {
  let db: Db;
  let id: string;

  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
    id = createCandidateShell(db, { email: EMAIL }).id;
  });

  describe('startDraft', () => {
    it('records consent + identity and audits', () => {
      const p = startDraft(db, id, { consent: true, firstName: 'Priya', lastName: 'Sharma' });
      expect(p.consent).toBe(true);
      expect(p.firstName).toBe('Priya');
      expect(p.status).toBe('draft');
      expect(auditActions(db)).toContain('candidate.draft_started');
    });

    it('rejects missing consent with 400', () => {
      expectApiError(() => startDraft(db, id, { consent: false }), 400, 'CONSENT_REQUIRED');
    });

    it('409s when a profile already has consent', () => {
      startDraft(db, id, { consent: true });
      expectApiError(() => startDraft(db, id, { consent: true }), 409, 'PROFILE_EXISTS');
    });

    it('404s for an unknown candidate', () => {
      expectApiError(() => startDraft(db, 'c_nope', { consent: true }), 404);
    });
  });

  describe('patchStep', () => {
    beforeEach(() => startDraft(db, id, { consent: true }));

    it('merges only the step-owned fields and audits', () => {
      patchStep(db, id, 2, { city: 'Bangalore', notice: '30' });
      const p = getMyProfile(db, id) as StoredCandidateProfile;
      expect(p.city).toBe('Bangalore');
      expect(p.notice).toBe('30');
      expect(auditActions(db)).toContain('candidate.step_saved');
    });

    it('accumulates across steps without clobbering earlier ones', () => {
      patchStep(db, id, 1, { searchStatus: 'open', linkedin: 'in/priya' });
      patchStep(db, id, 6, { tagline: 'Robotics engineer' });
      const p = getMyProfile(db, id) as StoredCandidateProfile;
      expect(p.searchStatus).toBe('open');
      expect(p.linkedin).toBe('in/priya');
      expect(p.tagline).toBe('Robotics engineer');
    });

    it('mirrors searchStatus into the denormalized column on step 1', () => {
      patchStep(db, id, 1, { searchStatus: 'exploring' });
      expect(findCandidateById(db, id)!.search_status).toBe('exploring');
    });

    it('is a no-op (no write, no audit row) for an empty patch', () => {
      const before = findCandidateById(db, id)!.updated_at;
      const auditsBefore = auditActions(db).length;
      patchStep(db, id, 2, {});
      expect(findCandidateById(db, id)!.updated_at).toBe(before);
      expect(auditActions(db).length).toBe(auditsBefore);
    });

    it('rejects an out-of-range step at the service layer (defense-in-depth)', () => {
      // The route bounds step to 1–6, but the service guards independently.
      expectApiError(() => patchStep(db, id, 9, { city: 'x' }), 400, 'INVALID_STEP');
    });
  });

  describe('goLive', () => {
    it('422s an incomplete profile with the missing field list', () => {
      startDraft(db, id, { consent: true });
      try {
        goLive(db, id);
        expect.unreachable('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        const e = err as ApiError;
        expect(e.status).toBe(422);
        expect(e.code).toBe('PROFILE_INCOMPLETE');
        expect(e.message).toContain('firstName');
        expect(e.message).toContain('expectedCtc');
      }
    });

    it('derives jobFamilies, stamps version, flips status, and audits', () => {
      fillValidWizard(db, id);
      const live = goLive(db, id) as StoredCandidateProfile;
      expect(live.status).toBe('live');
      expect(live.profileVersion).toBe(1);
      // Engineering ∪ Research families, de-duped.
      expect(live.jobFamilies).toContain('Software, AI & Computational Engineering');
      expect(live.jobFamilies).toContain('Applied Research & Scientific Development');
      expect(new Set(live.jobFamilies).size).toBe(live.jobFamilies?.length);
      expect(live.subFamilies).toEqual([]);
      expect(typeof live.cultureFit).toBe('number');
      // Denormalized column mirrors the derived families.
      const row = findCandidateById(db, id)!;
      expect(JSON.parse(row.job_families_json)).toEqual(live.jobFamilies);
      expect(auditActions(db)).toContain('candidate.went_live');
    });

    it('increments profileVersion on re-go-live', () => {
      fillValidWizard(db, id);
      goLive(db, id);
      const second = goLive(db, id) as StoredCandidateProfile;
      expect(second.profileVersion).toBe(2);
    });
  });

  describe('computeCultureFit', () => {
    const base = {} as StoredCandidateProfile;

    it('returns the NEUTRAL value (55) when there is NO org matrix (CS2.4 wizard path)', () => {
      // A wizard profile no longer carries orgMatrix → a documented neutral, not a fabricated score.
      expect(computeCultureFit(base)).toBe(55);
      expect(computeCultureFit({ orgMatrix: {} } as unknown as StoredCandidateProfile)).toBe(55);
    });

    it('rewards a mission-aligned, non-profit-preferring candidate (present org-matrix path)', () => {
      // PRE.2: compPhilosophy no longer contributes; the org matrix alone must clear >70.
      const strong = {
        orgMatrix: { nonprofit: 'pref', academic: 'pref', early: 'pref' },
      } as unknown as StoredCandidateProfile;
      expect(computeCultureFit(strong)).toBeGreaterThan(70);
    });

    it('penalizes an enterprise-only candidate (org-matrix only)', () => {
      const weak = {
        orgMatrix: { enterprise: 'pref', nonprofit: 'no', academic: 'no' },
      } as unknown as StoredCandidateProfile;
      expect(computeCultureFit(weak)).toBeLessThan(50);
    });

    it('ignores compPhilosophy entirely (PRE.2: no longer a signal)', () => {
      const base = { orgMatrix: { early: 'ok' } } as unknown as StoredCandidateProfile;
      const withComp = {
        orgMatrix: { early: 'ok' },
        compPhilosophy: 'mission',
      } as unknown as StoredCandidateProfile;
      expect(computeCultureFit(withComp)).toBe(computeCultureFit(base));
    });

    it('clamps to 0–100', () => {
      const p = computeCultureFit(base);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
    });
  });
});
