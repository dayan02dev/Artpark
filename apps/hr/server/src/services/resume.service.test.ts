/**
 * Résumé-parse pipeline tests (PRE.3). Covers text extraction (REAL pdf-parse / mammoth over built
 * fixtures), the LLM parser (adapter MOCKED — never the real provider), the mock fallback, and the
 * service's LLM→mock degradation. Route-level tests (multipart, 415/413/422, audit) live in
 * candidates.test.ts. Invariant #4: nothing here persists — it only produces a parse.
 */
import { describe, expect, it } from 'vitest';
import type { LlmClient, LlmResult } from '../integrations/llm/llm-client.js';
import { parseResumeText } from '../integrations/llm/resume-parser.js';
import {
  extractText,
  mockParse,
  parseResumeFromText,
  parseResumeFromFile,
} from './resume.service.js';
import {
  makePdfBuffer,
  makeDocxBuffer,
  FIXTURE_RESUME_TEXT,
} from '../test-support/resume-fixtures.js';

/** A stub LLM client whose single `complete` reply is scripted per test. */
function stubClient(reply: LlmResult, enabled = true): LlmClient {
  return {
    enabled,
    model: 'stub/model',
    complete: () => Promise.resolve(reply),
  };
}

const GOOD_JSON = JSON.stringify({
  experience: [
    { title: 'ML Engineer', company: 'Acme', dates: '2023–now', description: 'Perception.' },
  ],
  education: [{ degree: 'BTech CS', school: 'IIT Bombay', years: '2016–2020' }],
  skills: ['Python', 'ROS2'],
  summary: 'ML engineer',
  links: ['https://github.com/priya'],
});

describe('extractText', () => {
  it('extracts text from a real PDF buffer', async () => {
    const text = await extractText(makePdfBuffer(), 'pdf');
    expect(text).toContain('Priya Sharma');
    expect(text).toContain('Python');
  });

  it('extracts text from a real DOCX buffer', async () => {
    const text = await extractText(await makeDocxBuffer(), 'docx');
    expect(text).toContain('Priya Sharma');
    expect(text).toContain('ROS2');
  });

  it('returns the (short) text for a low-text file — the no_text decision is the caller’s now', async () => {
    // extractText no longer throws for low text (scanned/image PDFs); parseResumeFromText maps that to
    // an honest `unparsed/no_text` result instead of a hard 422 dead-end.
    const nearlyEmpty = await makeDocxBuffer('.');
    const text = await extractText(nearlyEmpty, 'docx');
    expect(text.length).toBeLessThan(40);
  });

  it('still 422s a genuinely corrupt/unreadable file (RESUME_UNREADABLE)', async () => {
    await expect(extractText(Buffer.from('not a real pdf'), 'pdf')).rejects.toMatchObject({
      status: 422,
    });
  });
});

describe('parseResumeText (LLM parser, mocked client)', () => {
  it('returns validated ParsedResume on a clean JSON reply', async () => {
    const client = stubClient({ ok: true, text: GOOD_JSON, model: 'stub/model' });
    const res = await parseResumeText(FIXTURE_RESUME_TEXT, client);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.parsed.skills).toEqual(['Python', 'ROS2']);
      expect(res.parsed.experience?.[0]?.company).toBe('Acme');
      expect(res.model).toBe('stub/model');
    }
  });

  it('strips a ```json fence before parsing', async () => {
    const client = stubClient({ ok: true, text: '```json\n' + GOOD_JSON + '\n```', model: 'm' });
    const res = await parseResumeText(FIXTURE_RESUME_TEXT, client);
    expect(res.ok).toBe(true);
  });

  it('reason=invalid_json when the reply is not JSON', async () => {
    const client = stubClient({ ok: true, text: 'sorry, I cannot help', model: 'm' });
    const res = await parseResumeText(FIXTURE_RESUME_TEXT, client);
    expect(res).toEqual({ ok: false, reason: 'invalid_json' });
  });

  it('reason=invalid_json when JSON fails the schema (skills not strings)', async () => {
    const bad = JSON.stringify({ skills: [{ nested: true }] });
    const client = stubClient({ ok: true, text: bad, model: 'm' });
    const res = await parseResumeText(FIXTURE_RESUME_TEXT, client);
    expect(res).toEqual({ ok: false, reason: 'invalid_json' });
  });

  it('reason=no_key when the client is disabled (never calls the network)', async () => {
    const res = await parseResumeText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: false, reason: 'error' }, false),
    );
    expect(res).toEqual({ ok: false, reason: 'no_key' });
  });

  it('propagates a timeout reason', async () => {
    const res = await parseResumeText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: false, reason: 'timeout' }),
    );
    expect(res).toEqual({ ok: false, reason: 'timeout' });
  });
});

describe('mockParse (dev/test-only — never a silent production fallback)', () => {
  it('derives known skills and links from the text; leaves editable skeletons', () => {
    const p = mockParse(FIXTURE_RESUME_TEXT);
    expect(p.skills).toEqual(expect.arrayContaining(['Python', 'React', 'TypeScript', 'ROS2']));
    expect(p.links).toContain('https://github.com/priya');
    expect(p.experience?.length).toBeGreaterThan(0);
    expect(p.education?.length).toBeGreaterThan(0);
  });
});

describe('parseResumeFromText / parseResumeFromFile (honest orchestration)', () => {
  it('source=llm with REAL data when the model succeeds', async () => {
    const client = stubClient({ ok: true, text: GOOD_JSON, model: 'stub/model' });
    const res = await parseResumeFromText(FIXTURE_RESUME_TEXT, client);
    expect(res.source).toBe('llm');
    expect(res.model).toBe('stub/model');
    expect(res.parsed.experience?.[0]?.title).toBe('ML Engineer');
  });

  // The HONESTY FIX: an LLM failure is NEVER presented as a real parse. No fake skills — empty sections
  // + `source: 'unparsed'` + the reason, so the UI can show the honest "couldn't read it" notice.
  it('LLM timeout → source=unparsed reason=timeout, EMPTY sections (no fabricated data)', async () => {
    const res = await parseResumeFromText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: false, reason: 'timeout' }),
    );
    expect(res.source).toBe('unparsed');
    expect(res).toMatchObject({ reason: 'timeout' });
    expect(res.parsed).toEqual({
      experience: [],
      education: [],
      skills: [],
      summary: '',
      links: [],
    });
  });

  it('LLM error → source=unparsed reason=error, empty', async () => {
    const res = await parseResumeFromText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: false, reason: 'error' }),
    );
    expect(res).toMatchObject({ source: 'unparsed', reason: 'error' });
    expect(res.parsed.skills).toEqual([]);
  });

  it('no key → source=unparsed reason=no_key, empty', async () => {
    const res = await parseResumeFromText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: false, reason: 'error' }, false),
    );
    expect(res).toMatchObject({ source: 'unparsed', reason: 'no_key' });
    expect(res.parsed.experience).toEqual([]);
  });

  it('invalid JSON → source=unparsed reason=invalid_json, empty', async () => {
    const res = await parseResumeFromText(
      FIXTURE_RESUME_TEXT,
      stubClient({ ok: true, text: 'nope', model: 'm' }),
    );
    expect(res).toMatchObject({ source: 'unparsed', reason: 'invalid_json' });
    expect(res.parsed.skills).toEqual([]);
  });

  it('too little extractable text → source=unparsed reason=no_text (scanned/image PDF), LLM not called', async () => {
    let called = false;
    const spy = { ...stubClient({ ok: true, text: GOOD_JSON, model: 'm' }) };
    spy.complete = () => {
      called = true;
      return Promise.resolve({ ok: true as const, text: GOOD_JSON, model: 'm' });
    };
    const res = await parseResumeFromText('too short', spy);
    expect(res).toMatchObject({ source: 'unparsed', reason: 'no_text' });
    expect(called).toBe(false);
  });

  it('parseResumeFromFile extracts then parses (PDF → llm)', async () => {
    const client = stubClient({ ok: true, text: GOOD_JSON, model: 'stub/model' });
    const res = await parseResumeFromFile(makePdfBuffer(), 'pdf', client);
    expect(res.source).toBe('llm');
    expect(res.parsed.education?.[0]?.school).toBe('IIT Bombay');
  });
});
