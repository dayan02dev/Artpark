/**
 * POST /roles/generate-jd/upload — a TIR uploads an existing JD document (PDF/DOCX) instead of the
 * AI-from-a-sentence path. We extract its text and structure it into the JD form. Nothing is saved.
 * The LLM is OFF in tests, so the generator returns `source: 'unavailable'` — the point here is the
 * UPLOAD plumbing (auth, file type, extraction, size), not the model output.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  makeTestContext,
  authHeader,
  body,
  type TestContext,
  type ErrorBody,
} from '../test-support/harness.js';
import { makePdfBuffer, PDF_MIME } from '../test-support/resume-fixtures.js';

const BASE = '/api/v1';
const TIR = () => authHeader('hiring_manager', 'u_tir');
const CANDIDATE = () => authHeader('candidate', 'cand_1');

const JD_TEXT =
  'Robotics Software Engineer. Build and ship the autonomy stack for field robots. ' +
  'Responsibilities: develop perception and planning modules on ROS 2; test on real hardware. ' +
  'Requirements: 3-6 years in production robotics; strong C++ and Python; SLAM experience.';

describe('POST /roles/generate-jd/upload', () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = makeTestContext();
  });
  afterEach(() => ctx.db.close());

  it('accepts a PDF JD, extracts it, and returns a GeneratedJd (200)', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/roles/generate-jd/upload`)
      .set('Authorization', TIR())
      .attach('file', makePdfBuffer(JD_TEXT), { filename: 'jd.pdf', contentType: PDF_MIME });
    expect(res.status).toBe(200);
    // LLM off in tests → the generator degrades to a well-formed "unavailable" shape (never a 500).
    expect(body<{ source: string }>(res).source).toBeTypeOf('string');
  });

  it('rejects an unsupported file type (415)', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/roles/generate-jd/upload`)
      .set('Authorization', TIR())
      .attach('file', Buffer.from('plain text jd'), {
        filename: 'jd.txt',
        contentType: 'text/plain',
      });
    expect(res.status).toBe(415);
    expect(body<ErrorBody>(res).error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  it('422 when the document has too little extractable text', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/roles/generate-jd/upload`)
      .set('Authorization', TIR())
      .attach('file', makePdfBuffer('short'), { filename: 'tiny.pdf', contentType: PDF_MIME });
    expect(res.status).toBe(422);
    expect(body<ErrorBody>(res).error.code).toBe('JD_DOC_UNREADABLE');
  });

  it('requires create_role — a candidate is forbidden (403)', async () => {
    const res = await request(ctx.app)
      .post(`${BASE}/roles/generate-jd/upload`)
      .set('Authorization', CANDIDATE())
      .attach('file', makePdfBuffer(JD_TEXT), { filename: 'jd.pdf', contentType: PDF_MIME });
    expect(res.status).toBe(403);
  });
});
