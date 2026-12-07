/**
 * TIR workflow — apply-time notifications (points 4 & 5).
 *   • Point 4: when a candidate applies, the role's OWNER (the TIR/HM who created it) gets an internal
 *     `application_received` email — in addition to the candidate's confirmation.
 *   • Point 5: the candidate's confirmation names the role's TIR entity when the role carries one.
 * A role with no owner sends no owner email; the candidate confirmation still goes out.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CandidateProfile } from '@artpark/shared-types';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { listOutbox } from '../repositories/outbox.repo.js';
import { createApplication, setScoringModeForTests } from './applications.service.js';

function liveProfile(id: string): CandidateProfile & { skills?: string[] } {
  return {
    id,
    status: 'live',
    firstName: 'Asha',
    lastName: 'Rao',
    email: `${id}@example.com`,
    city: 'Bangalore',
    experience: '3_6',
    workModes: ['on_site'],
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    skills: ['SLAM', 'C++'],
  } as unknown as CandidateProfile & { skills?: string[] };
}

function seedLiveCandidate(db: Db, id = 'c_tir'): void {
  db.prepare(
    `INSERT INTO candidates (id, email, status, consent, profile_version, profile_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 2, @profile, 't', 't')`,
  ).run({ id, email: `${id}@example.com`, profile: JSON.stringify(liveProfile(id)) });
}

function seedOwner(db: Db, id = 'u_tir', email = 'shivam.panwar@artpark.in'): void {
  db.prepare(
    `INSERT INTO users (id, email, name, persona, created_at, updated_at)
     VALUES (@id, @email, 'Shivam Panwar', 'hiring_manager', 't', 't')`,
  ).run({ id, email });
}

/** Seed a live role, optionally owned by a TIR and/or carrying a TIR entity label. */
function seedLiveRole(
  db: Db,
  opts: { id?: string; createdBy?: string | null; tirEntity?: string | null } = {},
): string {
  const id = opts.id ?? 'r_tir';
  db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, sub_family, status,
       required_skills_json, created_by, tir_entity, created_at, updated_at)
     VALUES (@id, 'Perception Engineer', 'on_site', 'full_time', '3_6',
       'Systems, Hardware & Advanced Engineering', 'Robotics Engineering', 'live',
       @required, @createdBy, @tirEntity, 't', 't')`,
  ).run({
    id,
    required: JSON.stringify(['SLAM', 'C++']),
    createdBy: opts.createdBy ?? null,
    tirEntity: opts.tirEntity ?? null,
  });
  return id;
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  seedLiveCandidate(db);
  // Keep scoring deterministic + synchronous for these notification assertions.
  setScoringModeForTests('v1');
  return db;
}

afterEach(() => setScoringModeForTests(null));

describe('apply-time TIR notifications (points 4 & 5)', () => {
  it('point 4 — emails the role OWNER an "application_received" alongside the candidate confirmation', () => {
    const db = ctx();
    seedOwner(db, 'u_tir', 'shivam.panwar@artpark.in');
    seedLiveRole(db, { createdBy: 'u_tir' });

    createApplication(db, 'c_tir', { roleId: 'r_tir' });

    const out = listOutbox(db);
    const owner = out.find((m) => m.kind === 'application_received');
    const confirm = out.find((m) => m.kind === 'application_confirm');

    expect(owner).toBeDefined();
    expect(owner!.to_email).toBe('shivam.panwar@artpark.in');
    expect(owner!.subject).toContain('Perception Engineer');
    expect(owner!.body).toContain('Asha Rao');
    // The candidate still gets their own confirmation.
    expect(confirm).toBeDefined();
    expect(confirm!.to_email).toBe('c_tir@example.com');
  });

  it('point 4 — a role with NO owner sends no owner email (candidate confirmation still fires)', () => {
    const db = ctx();
    seedLiveRole(db, { createdBy: null });

    createApplication(db, 'c_tir', { roleId: 'r_tir' });

    const out = listOutbox(db);
    expect(out.some((m) => m.kind === 'application_received')).toBe(false);
    expect(out.some((m) => m.kind === 'application_confirm')).toBe(true);
  });

  it('point 5 — the candidate confirmation names the role’s TIR entity when set', () => {
    const db = ctx();
    seedLiveRole(db, { tirEntity: 'BlueForge' });

    createApplication(db, 'c_tir', { roleId: 'r_tir' });

    const confirm = listOutbox(db).find((m) => m.kind === 'application_confirm');
    expect(confirm).toBeDefined();
    expect(confirm!.body).toContain('BlueForge');
  });

  it('point 5 — with no entity the confirmation falls back to plain "ARTPARK"', () => {
    const db = ctx();
    seedLiveRole(db, { tirEntity: null });

    createApplication(db, 'c_tir', { roleId: 'r_tir' });

    const confirm = listOutbox(db).find((m) => m.kind === 'application_confirm');
    expect(confirm?.body).toBeTruthy();
    const body = confirm?.body ?? '';
    expect(body).toContain('ARTPARK');
    expect(body.toLowerCase()).not.toContain('undefined');
  });
});
