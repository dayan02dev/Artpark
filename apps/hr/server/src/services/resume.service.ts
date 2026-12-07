/**
 * Resume service (PRE.3, honesty fix) — the orchestration behind `POST /candidates/me/resume/parse[-text]`.
 *
 * Flow: extract text (PDF via pdf-parse, DOCX via mammoth, or use pasted text as-is) → try the LLM
 * parser. The result feeds the wizard step-4 confirm screen; NOTHING is persisted here (invariant #4).
 *
 * HONESTY (fix): the deterministic MOCK is NOT a silent production fallback. If the LLM can't produce a
 * real parse of THIS file (no key / error / timeout / bad JSON) OR the file has too little extractable
 * text (scanned/image PDF), we return `source: 'unparsed'` with EMPTY sections + a `reason` — the UI
 * then shows an honest "we couldn't read your résumé, fill it in yourself" notice, never fabricated
 * data. The mock runs ONLY when `PARSE_MOCK=1` (explicit dev use) or when a test injects it.
 *
 * No SQL and no HTTP here. File-type/size validation lives at the route (multer); this layer assumes a
 * buffer + a known kind. Errors are thrown as `ApiError` and rendered by the terminal handler.
 */
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import type { ParsedResume, ParsedResumeResult } from '@artpark/shared-types';
import { ApiError } from '../http/errors.js';
import { logError, logInfo } from '../logger.js';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';
import { parseResumeText, type ResumeParseResult } from '../integrations/llm/resume-parser.js';

/** Below this many extracted chars we treat the file as unreadable (scanned/image PDF, empty doc). */
const MIN_PARSE_CHARS = 40;
/** Explicit dev opt-in for the deterministic mock parse (never a silent upload fallback). */
const USE_MOCK = process.env['PARSE_MOCK'] === '1';
/** The failure reasons the UI can surface for an `unparsed` result. */
type UnparsedReason = 'no_key' | 'timeout' | 'error' | 'invalid_json' | 'no_text';

/** An empty parse — every section blank, so the confirm screen starts clean (no fabricated data). */
function emptyParsed(): ParsedResume {
  return { experience: [], education: [], skills: [], summary: '', links: [] };
}

/** The honest "couldn't read it" result: empty sections + why. `mock` overrides it for dev/tests. */
function unparsed(reason: UnparsedReason, text?: string): ParsedResumeResult {
  if (USE_MOCK && text !== undefined) return { parsed: mockParse(text), source: 'mock' };
  return { parsed: emptyParsed(), source: 'unparsed', reason };
}

export type ResumeKind = 'pdf' | 'docx';

/** The MIME types multer accepts, mapped to our internal kind. */
export const RESUME_MIME: Readonly<Record<string, ResumeKind>> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

/**
 * Extract plain text from a resume buffer by kind. Returns the trimmed text (possibly empty for a
 * scanned/image PDF — the caller maps that to an honest `unparsed/no_text`, NOT a hard error). Throws a
 * 422 only for a genuinely CORRUPT/undecodable file.
 */
export async function extractText(buffer: Buffer, kind: ResumeKind): Promise<string> {
  let text = '';
  try {
    if (kind === 'pdf') {
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      try {
        const result = await parser.getText();
        text = result.text ?? '';
      } finally {
        await parser.destroy();
      }
    } else {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value ?? '';
    }
  } catch (err) {
    // Corrupt/encrypted file — surface a clean 422, not a 500.
    logError('resume text extraction failed', err);
    throw ApiError.unprocessable(
      'Could not read that file. Try a different PDF/DOCX, or enter your experience manually.',
      'RESUME_UNREADABLE',
    );
  }
  return text.replace(/\s+\n/g, '\n').trim();
}

/**
 * Deterministic MOCK parse — DEV/TEST ONLY. Returns a generic skeleton with a fixed skills list. It is
 * NOT a real parser and is NEVER a silent production fallback for a real upload (that would present
 * canned data as if it came from the user's résumé — the honesty bug this file's redesign fixes). It
 * runs only when `PARSE_MOCK=1` or when a test calls it directly.
 */
export function mockParse(text: string): ParsedResume {
  const KNOWN_SKILLS = [
    'Python',
    'JavaScript',
    'TypeScript',
    'React',
    'Node.js',
    'C++',
    'Java',
    'Go',
    'Rust',
    'SQL',
    'ROS',
    'ROS2',
    'SLAM',
    'PyTorch',
    'TensorFlow',
    'Docker',
    'Kubernetes',
    'AWS',
    'Embedded Linux',
    'Computer Vision',
    'Machine Learning',
    'Deep Learning',
    'NLP',
  ];
  const haystack = text.toLowerCase();
  const skills = KNOWN_SKILLS.filter((s) => haystack.includes(s.toLowerCase()));
  const links = Array.from(text.matchAll(/https?:\/\/[^\s)]+/g))
    .map((m) => m[0])
    .slice(0, 5);
  return {
    experience: [
      { title: 'Your most recent role', company: 'Company', dates: '', description: '' },
    ],
    education: [{ degree: 'Your highest qualification', school: 'Institution', years: '' }],
    skills,
    summary: '',
    links,
  };
}

/**
 * Parse already-extracted TEXT into a `ParsedResumeResult`. Real LLM parse → `source: 'llm'`. Too
 * little text → `unparsed/no_text`. LLM failure → `unparsed/<reason>` (empty sections, honest notice) —
 * NOT a silent mock. `client` is injectable for tests. Never throws for an LLM failure. `via` labels the
 * single info log ('file'/'text'). `chars` (extracted length) is logged for the file path.
 */
export async function parseResumeFromText(
  text: string,
  client: LlmClient = llmClient,
  via: 'file' | 'text' = 'text',
): Promise<ParsedResumeResult> {
  const t0 = Date.now();
  const done = (r: ParsedResumeResult): ParsedResumeResult => {
    // One concise info log per parse — outcome + source + duration, NO résumé content.
    const detail = r.source === 'unparsed' ? ` reason=${r.reason}` : '';
    logInfo(
      `resume parse: via=${via} source=${r.source}${detail} chars=${text.length} ms=${Date.now() - t0}`,
    );
    return r;
  };

  if (text.length < MIN_PARSE_CHARS) {
    return done(unparsed('no_text', text));
  }
  const llm: ResumeParseResult = await parseResumeText(text, client);
  if (llm.ok) {
    return done({ parsed: llm.parsed, source: 'llm', model: llm.model });
  }
  return done(unparsed(llm.reason, text));
}

/** Parse an uploaded resume BUFFER: extract text by kind, then parse. */
export async function parseResumeFromFile(
  buffer: Buffer,
  kind: ResumeKind,
  client: LlmClient = llmClient,
): Promise<ParsedResumeResult> {
  const text = await extractText(buffer, kind);
  return parseResumeFromText(text, client, 'file');
}
