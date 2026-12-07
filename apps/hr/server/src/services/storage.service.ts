/**
 * Local object storage (PRE.6) — where candidate project uploads live on disk. In v1 this is a local
 * directory (default `server/storage`, override via `STORAGE_DIR`); swap the mount for a volume in prod
 * and this seam becomes S3/GCS later without touching callers.
 *
 * PATH-TRAVERSAL SAFETY (hard rule): the on-disk filename is ALWAYS a freshly generated opaque id +
 * an extension from the allow-list — never a user-supplied path or name. Every resolved path is then
 * re-checked to sit inside the storage root, so even a crafted id can't escape. The original filename
 * is kept only as display metadata, never as a path component.
 */
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { dirname, resolve, join, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newId } from '../db/ids.js';
import { ApiError } from '../http/errors.js';
import { config } from '../config.js';

/** The storage root — `STORAGE_DIR` if set, else `server/storage` (resolved from this module). */
function storageRoot(): string {
  if (config.STORAGE_DIR) return resolve(config.STORAGE_DIR);
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../storage');
}

/** Accepted project-file types → canonical extension. PDF, zip, and common images (contract PRE.6). */
export const PROJECT_MIME: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/** A stored-résumé extension (narrow union so the writer's type is precise). */
export type ResumeExt = 'pdf' | 'doc' | 'docx';

/** Accepted résumé types → canonical extension. PDF + Word (what candidates actually upload). */
export const RESUME_MIME: Readonly<Record<string, ResumeExt>> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

/** The storage categories (subdirectories under the root). */
export type StorageCategory = 'projects' | 'resumes';

export interface StoredFile {
  id: string;
  filename: string; // original name (display only)
  contentType: string;
  size: number;
  url: string; // the API path to fetch it back
}

/**
 * Resolve the absolute on-disk path for a candidate's stored file id in a category, GUARANTEED to sit
 * inside the storage root (throws 400 on any traversal attempt). `fileId` must be a bare `<id>.<ext>`
 * with no separators — we reject anything else before touching the filesystem.
 */
export function resolveStoredPath(
  candidateId: string,
  fileId: string,
  category: StorageCategory = 'projects',
): string {
  if (
    fileId.includes('/') ||
    fileId.includes('\\') ||
    fileId.includes('..') ||
    candidateId.includes('/') ||
    candidateId.includes('\\') ||
    candidateId.includes('..')
  ) {
    throw ApiError.badRequest('Invalid file path', 'INVALID_PATH');
  }
  const root = storageRoot();
  const full = resolve(root, category, candidateId, fileId);
  // Defence in depth: even with a clean-looking id, confirm the resolved path is under the root.
  if (full !== root && !full.startsWith(root + sep)) {
    throw ApiError.badRequest('Invalid file path', 'INVALID_PATH');
  }
  return full;
}

/**
 * Persist an uploaded project file for a candidate. Generates the on-disk name (`<id>.<ext>`) from the
 * allow-listed content type — never from the user's filename — and returns display metadata + the
 * fetch URL. Throws 415 for an unsupported type.
 */
export async function storeProjectFile(
  candidateId: string,
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
): Promise<StoredFile> {
  const ext = PROJECT_MIME[file.mimetype];
  if (!ext) {
    throw new ApiError(
      415,
      'UNSUPPORTED_FILE_TYPE',
      'Only PDF, ZIP, or image files are supported.',
    );
  }
  const id = newId('pf');
  const fileId = `${id}.${ext}`;
  const dir = join(storageRoot(), 'projects', candidateId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, fileId), file.buffer);
  return {
    id: fileId,
    filename: sanitizeName(file.originalname),
    contentType: file.mimetype,
    size: file.size,
    url: `/api/v1/candidates/${candidateId}/projects/${fileId}`,
  };
}

/** Read a stored project file back (for the download route). 404 if missing. */
export async function readProjectFile(
  candidateId: string,
  fileId: string,
): Promise<{ data: Buffer; contentType: string }> {
  const path = resolveStoredPath(candidateId, fileId);
  try {
    await stat(path);
    const data = await readFile(path);
    return { data, contentType: contentTypeForExt(extname(path).slice(1)) };
  } catch {
    throw ApiError.notFound('File not found');
  }
}

/** The résumé descriptor stored on a candidate profile (`resumeFile`), mirroring the project shape. */
export interface StoredResume {
  id: string; // on-disk `<id>.<ext>` — the fileId in the download URL
  filename: string; // original name (display only)
  contentType: string;
  size: number;
  url: string; // the API path to fetch it back
}

/**
 * Persist a candidate's résumé file (PDF/DOC/DOCX). Generates the on-disk name (`<id>.<ext>`) from the
 * allow-listed content type — never the user's filename — under `resumes/{candidateId}/`. Returns the
 * descriptor stored on the profile as `resumeFile`. Throws 415 for an unsupported type. Used by both the
 * wizard upload and the cohort backfill (via `storeResumeBuffer`).
 */
export async function storeResumeFile(
  candidateId: string,
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
): Promise<StoredResume> {
  const ext = RESUME_MIME[file.mimetype];
  if (!ext) {
    throw new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF or Word résumés are supported.');
  }
  return storeResumeBuffer(candidateId, file.buffer, ext, file.originalname, file.mimetype);
}

/**
 * Lower-level résumé writer used by the backfill (which knows the extension from the source filename,
 * not a MIME type). Writes the buffer and returns the profile descriptor. `ext` must be one of the
 * RESUME_MIME extensions.
 */
export async function storeResumeBuffer(
  candidateId: string,
  buffer: Buffer,
  ext: ResumeExt,
  originalName: string,
  contentType?: string,
): Promise<StoredResume> {
  const id = newId('rf');
  const fileId = `${id}.${ext}`;
  const dir = join(storageRoot(), 'resumes', candidateId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, fileId), buffer);
  return {
    id: fileId,
    filename: sanitizeName(originalName),
    contentType: contentType ?? resumeContentTypeForExt(ext),
    size: buffer.length,
    url: `/api/v1/candidates/${candidateId}/resume`,
  };
}

/** Read a stored résumé file back (for the view/download route). 404 if missing. */
export async function readResumeFile(
  candidateId: string,
  fileId: string,
): Promise<{ data: Buffer; contentType: string }> {
  const path = resolveStoredPath(candidateId, fileId, 'resumes');
  try {
    await stat(path);
    const data = await readFile(path);
    return { data, contentType: resumeContentTypeForExt(extname(path).slice(1)) };
  } catch {
    throw ApiError.notFound('Résumé not found');
  }
}

/** Keep a readable display name; strip any path parts + control chars (it's metadata, not a path). */
function sanitizeName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? 'file';
  // Keep letters/digits/space/dot/dash/underscore/parens; drop everything else (control chars incl.).
  return (
    base
      .replace(/[^\w .()-]/g, '')
      .trim()
      .slice(0, 200) || 'file'
  );
}

function contentTypeForExt(ext: string): string {
  const entry = Object.entries(PROJECT_MIME).find(([, e]) => e === ext);
  return entry ? entry[0] : 'application/octet-stream';
}

function resumeContentTypeForExt(ext: string): string {
  const entry = Object.entries(RESUME_MIME).find(([, e]) => e === ext);
  return entry ? entry[0] : 'application/octet-stream';
}
