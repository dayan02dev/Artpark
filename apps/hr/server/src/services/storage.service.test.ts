/**
 * Project-file storage tests (PRE.6). Covers the allow-list, round-trip store→read, and — critically —
 * PATH-TRAVERSAL SAFETY: a crafted candidateId/fileId can never escape the storage root. Uses a temp
 * STORAGE_DIR via the config (set before import in the harness is overkill here; we assert on the
 * resolver + store/read against the default root, then clean up).
 */
import { describe, expect, it, afterAll } from 'vitest';
import { rm } from 'node:fs/promises';
import {
  resolveStoredPath,
  storeProjectFile,
  readProjectFile,
  storeResumeFile,
  storeResumeBuffer,
  readResumeFile,
} from './storage.service.js';

const CID = 'c_storage_test';

afterAll(async () => {
  // Best-effort cleanup of anything this suite wrote under the default root.
  await rm(new URL('../../storage/projects/' + CID, import.meta.url), {
    recursive: true,
    force: true,
  }).catch(() => {});
  await rm(new URL('../../storage/resumes/' + CID, import.meta.url), {
    recursive: true,
    force: true,
  }).catch(() => {});
});

describe('resolveStoredPath (path-traversal safety)', () => {
  it('rejects a fileId containing a slash', () => {
    expect(() => resolveStoredPath(CID, 'a/b.pdf')).toThrow();
  });
  it('rejects a fileId containing ..', () => {
    expect(() => resolveStoredPath(CID, '..%2f..%2fetc%2fpasswd')).toThrow();
    expect(() => resolveStoredPath(CID, '../secret.pdf')).toThrow();
  });
  it('rejects a candidateId containing traversal', () => {
    expect(() => resolveStoredPath('../../etc', 'x.pdf')).toThrow();
  });
  it('accepts a clean <id>.<ext> and resolves under the root', () => {
    const p = resolveStoredPath(CID, 'pf_abc.pdf');
    expect(p).toContain('/storage/projects/' + CID + '/pf_abc.pdf');
  });
});

describe('storeProjectFile / readProjectFile', () => {
  it('stores an allowed file and reads it back byte-identical', async () => {
    const buffer = Buffer.from('%PDF-1.4 hello project');
    const stored = await storeProjectFile(CID, {
      buffer,
      originalname: 'my project.pdf',
      mimetype: 'application/pdf',
      size: buffer.length,
    });
    expect(stored.id).toMatch(/^pf_[a-z0-9-]+\.pdf$/);
    expect(stored.filename).toBe('my project.pdf');
    expect(stored.url).toBe(`/api/v1/candidates/${CID}/projects/${stored.id}`);

    const read = await readProjectFile(CID, stored.id);
    expect(read.data.equals(buffer)).toBe(true);
    expect(read.contentType).toBe('application/pdf');
  });

  it('415s an unsupported content type', async () => {
    await expect(
      storeProjectFile(CID, {
        buffer: Buffer.from('x'),
        originalname: 'x.exe',
        mimetype: 'application/x-msdownload',
        size: 1,
      }),
    ).rejects.toMatchObject({ status: 415 });
  });

  it('404s reading a missing file', async () => {
    await expect(readProjectFile(CID, 'pf_missing.pdf')).rejects.toMatchObject({ status: 404 });
  });

  it('strips a path from the display filename (never a path component)', async () => {
    const stored = await storeProjectFile(CID, {
      buffer: Buffer.from('img'),
      originalname: '../../evil/name.png',
      mimetype: 'image/png',
      size: 3,
    });
    expect(stored.filename).not.toContain('/');
    expect(stored.filename).not.toContain('..');
    expect(stored.id).toMatch(/\.png$/);
  });
});

describe('storeResumeFile / storeResumeBuffer / readResumeFile', () => {
  it('résumés live in a separate resumes/ subtree; store→read round-trips a PDF', async () => {
    const buffer = Buffer.from('%PDF-1.4 hello resume');
    const stored = await storeResumeFile(CID, {
      buffer,
      originalname: 'Jane Doe CV.pdf',
      mimetype: 'application/pdf',
      size: buffer.length,
    });
    expect(stored.id).toMatch(/^rf_[a-z0-9-]+\.pdf$/);
    expect(stored.filename).toBe('Jane Doe CV.pdf');
    // The résumé URL is the candidate-scoped endpoint (fileId is resolved from the profile server-side).
    expect(stored.url).toBe(`/api/v1/candidates/${CID}/resume`);

    const read = await readResumeFile(CID, stored.id);
    expect(read.data.equals(buffer)).toBe(true);
    expect(read.contentType).toBe('application/pdf');
    // It must be under resumes/, NOT projects/.
    expect(resolveStoredPath(CID, stored.id, 'resumes')).toContain('/storage/resumes/' + CID + '/');
  });

  it('accepts DOCX (Word résumés)', async () => {
    const stored = await storeResumeFile(CID, {
      buffer: Buffer.from('PK docx'),
      originalname: 'cv.docx',
      mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 7,
    });
    expect(stored.id).toMatch(/\.docx$/);
    const read = await readResumeFile(CID, stored.id);
    expect(read.contentType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('415s an unsupported résumé type (e.g. an image)', async () => {
    await expect(
      storeResumeFile(CID, {
        buffer: Buffer.from('x'),
        originalname: 'x.png',
        mimetype: 'image/png',
        size: 1,
      }),
    ).rejects.toMatchObject({ status: 415 });
  });

  it('storeResumeBuffer (backfill path) writes with a known extension', async () => {
    const stored = await storeResumeBuffer(
      CID,
      Buffer.from('%PDF backfill'),
      'pdf',
      'Imported.pdf',
    );
    expect(stored.id).toMatch(/\.pdf$/);
    const read = await readResumeFile(CID, stored.id);
    expect(read.data.toString()).toContain('backfill');
  });

  it('404s reading a missing résumé', async () => {
    await expect(readResumeFile(CID, 'rf_missing.pdf')).rejects.toMatchObject({ status: 404 });
  });
});
