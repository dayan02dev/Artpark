/**
 * Application questions (contract 1.26.0) end to end over HTTP, and the role applicants export
 * (1.31.0): a TIR attaches questions to a role → the careers page sees them → a candidate must answer
 * the required ones to apply → HR sees the answers → the export zip carries the workbook (every
 * applicant, their answers) and their résumé files, under the same access rules as the list.
 */
import request from 'supertest';
import { inflateRawSync } from 'node:zlib';
import { rm } from 'node:fs/promises';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type {
  ApplicationWithCandidate,
  CandidateProfile,
  CustomQuestion,
} from '@artpark/shared-types';
import {
  makeTestContext,
  authHeader,
  body,
  type ErrorBody,
  type TestContext,
} from '../test-support/harness.js';
import { setScoringModeForTests } from '../services/applications.service.js';
import { storeResumeBuffer } from '../services/storage.service.js';
import type { Db } from '../db/index.js';

const BASE = '/api/v1';
const OWNER = 'hm_export_owner';
const CAND_A = 'c_export_test_a';
const CAND_B = 'c_export_test_b';

beforeEach(() => setScoringModeForTests('v1'));
afterEach(() => setScoringModeForTests(null));
afterAll(async () => {
  for (const id of [CAND_A, CAND_B]) {
    await rm(new URL(`../../storage/resumes/${id}`, import.meta.url), {
      recursive: true,
      force: true,
    }).catch(() => {});
  }
});

/** Read every entry of a (non-zip64, no data-descriptor) zip, as written by zip-writer. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8);
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const start = p + 30 + nameLen + extraLen;
    const raw = buf.subarray(start, start + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    p = start + size;
  }
  return out;
}

const QUESTIONS = [
  { label: 'Why robotics at ARTPARK?', type: 'long_text', required: true },
  {
    label: 'Which stacks have you shipped?',
    type: 'multi_select',
    required: true,
    options: ['ROS 2', 'PyTorch', 'Embedded C'],
  },
  { label: 'Can you relocate to Bangalore?', type: 'yes_no', required: false },
];

async function seedLiveRoleWithQuestions(
  app: Express,
): Promise<{ id: string; questions: CustomQuestion[] }> {
  const create = await request(app)
    .post(`${BASE}/roles`)
    .set('Authorization', authHeader('hiring_manager', OWNER))
    .send({
      title: 'Robotics Engineer',
      location: 'Bangalore',
      workMode: 'on_site',
      jobType: 'full_time',
      experience: '3_6',
      jobFamily: 'Systems, Hardware & Advanced Engineering',
      subFamily: 'Robotics Engineering',
      jd: { summary: 'Build field robots.' },
      customQuestions: QUESTIONS,
    });
  expect(create.status).toBe(201);
  const role = body<{ id: string; customQuestions: CustomQuestion[] }>(create);
  const sub = await request(app)
    .post(`${BASE}/roles/${role.id}/submit`)
    .set('Authorization', authHeader('hiring_manager', OWNER))
    .send({ proposedBand: { min: 18, max: 30 } });
  expect(sub.status).toBe(200);
  return { id: role.id, questions: role.customQuestions };
}

function seedLiveCandidate(db: Db, id: string, overrides: Partial<CandidateProfile> = {}): void {
  const now = '2026-01-01T00:00:00.000Z';
  const profile: CandidateProfile = {
    id,
    status: 'live',
    profileVersion: 1,
    consent: true,
    firstName: 'Test',
    lastName: id,
    email: `${id}@example.com`,
    phone: '+91 90000 00000',
    city: 'Bangalore',
    notice: '30',
    workModes: ['on_site'],
    experience: '4-6',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Robotics Engineering'],
    skills: ['ROS 2', 'C++'],
    workHistory: [{ title: 'Robotics Engineer', company: 'Acme', dates: '2021 – Present' }],
    expectedCtc: 24,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  db.prepare(
    `INSERT INTO candidates
       (id, email, status, consent, search_status, profile_version,
        profile_json, job_families_json, hide_from_json, created_at, updated_at)
     VALUES (@id, @email, 'live', 1, 'active', 1, @profile_json, @jf, '[]', @now, @now)`,
  ).run({
    id,
    email: profile.email,
    profile_json: JSON.stringify(profile),
    jf: JSON.stringify(profile.jobFamilies),
    now,
  });
}

describe('application questions + role applicants export', () => {
  let ctx: TestContext;
  let roleId: string;
  let questions: CustomQuestion[];
  const resumeBytes = Buffer.from('%PDF-1.4 test résumé bytes');

  beforeEach(async () => {
    ctx = makeTestContext();
    ({ id: roleId, questions } = await seedLiveRoleWithQuestions(ctx.app));
    const resume = await storeResumeBuffer(CAND_A, resumeBytes, 'pdf', 'Jane CV.pdf');
    seedLiveCandidate(ctx.db, CAND_A, { firstName: 'Jane', lastName: 'Doe', resumeFile: resume });
    seedLiveCandidate(ctx.db, CAND_B, { firstName: 'Ravi', lastName: 'K' });
  });

  const apply = (candidateId: string, customAnswers?: unknown) =>
    request(ctx.app)
      .post(`${BASE}/applications`)
      .set('Authorization', authHeader('candidate', candidateId))
      .send({ roleId, ...(customAnswers ? { customAnswers } : {}) });

  it('shows the questions on the public role, with server-assigned ids', async () => {
    const res = await request(ctx.app).get(`${BASE}/public/roles/${roleId}`);
    expect(res.status).toBe(200);
    const pub = body<{ customQuestions: CustomQuestion[] }>(res).customQuestions;
    expect(pub.map((q) => q.label)).toEqual(QUESTIONS.map((q) => q.label));
    expect(pub.every((q) => q.id)).toBe(true);
  });

  it('rejects an application that skips a required question, and stores answered ones', async () => {
    const [why, stacks] = questions;
    const missing = await apply(CAND_A, [{ questionId: why!.id, answer: 'Because <robots> & me' }]);
    expect(missing.status).toBe(422);
    expect(body<ErrorBody>(missing).error.code).toBe('REQUIRED_ANSWER_MISSING');

    const badOption = await apply(CAND_A, [
      { questionId: why!.id, answer: 'x' },
      { questionId: stacks!.id, answer: ['Rust'] },
    ]);
    expect(badOption.status).toBe(422);
    expect(body<ErrorBody>(badOption).error.code).toBe('INVALID_ANSWER');

    const ok = await apply(CAND_A, [
      { questionId: why!.id, answer: 'Because <robots> & me' },
      { questionId: stacks!.id, answer: ['ROS 2', 'PyTorch'] },
    ]);
    expect(ok.status).toBe(201);

    const list = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications`)
      .set('Authorization', authHeader('hr', 'hr_1'));
    const [item] = body<ApplicationWithCandidate[]>(list);
    expect(item!.customAnswers).toEqual([
      {
        questionId: why!.id,
        label: why!.label,
        type: 'long_text',
        answer: 'Because <robots> & me',
      },
      {
        questionId: stacks!.id,
        label: stacks!.label,
        type: 'multi_select',
        answer: ['ROS 2', 'PyTorch'],
      },
    ]);
  });

  it('exports every applicant with answers and résumés, linked from the workbook', async () => {
    const [why, stacks] = questions;
    expect(
      (
        await apply(CAND_A, [
          { questionId: why!.id, answer: 'Because <robots> & me' },
          { questionId: stacks!.id, answer: ['ROS 2', 'PyTorch'] },
        ])
      ).status,
    ).toBe(201);
    expect(
      (
        await apply(CAND_B, [
          { questionId: why!.id, answer: 'Field work' },
          { questionId: stacks!.id, answer: ['Embedded C'] },
        ])
      ).status,
    ).toBe(201);

    const res = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications/export`)
      .set('Authorization', authHeader('hr', 'hr_1'))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toContain('Robotics Engineer - applicants.zip');

    const files = unzip(res.body as Buffer);
    const resumes = [...files.keys()].filter((n) => n.startsWith('Robotics Engineer/resumes/'));
    expect(resumes).toHaveLength(1); // only Jane has a résumé on file
    expect(files.get(resumes[0]!)!.equals(resumeBytes)).toBe(true);

    const workbook = unzip(files.get('Robotics Engineer/Robotics Engineer - applicants.xlsx')!);
    const sheet = workbook.get('xl/worksheets/sheet1.xml')!.toString('utf8');
    for (const text of [
      'Q: Why robotics at ARTPARK?',
      'Q: Can you relocate to Bangalore?',
      'Jane',
      'Ravi',
      `${CAND_A}@example.com`,
      'Because &lt;robots&gt; &amp; me',
      'ROS 2, PyTorch',
      'Robotics Engineer — Acme (2021 – Present)',
    ]) {
      expect(sheet).toContain(text);
    }
    // The résumé cell is a hyperlink to the file shipped next to the workbook.
    const rels = workbook.get('xl/worksheets/_rels/sheet1.xml.rels')!.toString('utf8');
    expect(rels).toContain(`Target="${resumes[0]!.slice('Robotics Engineer/'.length)}"`);
    expect(workbook.get('xl/worksheets/sheet2.xml')!.toString('utf8')).toContain(
      'Build field robots.',
    );

    const audit = ctx.db
      .prepare(`SELECT entity_id FROM audit_log WHERE action = 'role.applications_exported'`)
      .all() as { entity_id: string }[];
    expect(audit).toEqual([{ entity_id: roleId }]);
  });

  it("hides another TIR's role (404) and refuses candidates (403)", async () => {
    const other = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications/export`)
      .set('Authorization', authHeader('hiring_manager', 'hm_someone_else'));
    expect(other.status).toBe(404);

    const owner = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications/export`)
      .set('Authorization', authHeader('hiring_manager', OWNER));
    expect(owner.status).toBe(200);

    const cand = await request(ctx.app)
      .get(`${BASE}/roles/${roleId}/applications/export`)
      .set('Authorization', authHeader('candidate', CAND_A));
    expect(cand.status).toBe(403);
  });
});
