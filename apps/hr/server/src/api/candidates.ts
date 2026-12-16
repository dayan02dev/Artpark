/**
 * Candidate profile routes — the self-service wizard (draft create, per-step autosave, self read,
 * go-live). All are authenticated and gated by the `manage_own_profile` capability (invariant #8);
 * every handler acts on the CALLER's own `candidateId` from the principal, so a candidate can never
 * touch another candidate's row (there is no id in these paths — `/me` is always the token subject).
 * Bodies are zod-validated to the contract; SQL lives in the repo, domain rules in the service.
 *
 * The HR-facing pool reads (`GET /candidates`, `GET /candidates/{id}`, gated by `view_pool`) are
 * mounted here (2.C.3) — hide-from is enforced in the pool service/repo, never confirming a hidden
 * candidate's existence. `delete-request` remains a Phase-4 task and is NOT mounted yet.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import type { CandidateProfile, CandidateSummary, ParsedResumeResult } from '@artpark/shared-types';
import { ALL_JOB_FAMILIES } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { ownerScopeForPrincipal } from '../auth/principal.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { startDraft, getMyProfile, patchStep, goLive } from '../services/candidates.service.js';
import { searchPool, getPoolCandidate } from '../services/pool.service.js';
import {
  listCandidateComments,
  createCandidateComment,
  deleteCandidateComment,
} from '../services/comments.service.js';
import {
  parseResumeFromFile,
  parseResumeFromText,
  extractText,
  RESUME_MIME,
  type ResumeKind,
} from '../services/resume.service.js';
import {
  storeProjectFile,
  readProjectFile,
  storeResumeFile,
  readResumeFile,
  PROJECT_MIME,
  type StoredFile,
  type StoredResume,
} from '../services/storage.service.js';
import { findCandidateById } from '../repositories/candidates.repo.js';

export const candidatesRouter: Router = Router();

// ── contract enums (code values; shared with the profile schema) ──
const searchStatus = z.enum(['active', 'open', 'exploring']);
const affiliation = z.enum(['none', 'startup', 'tir', 'artpark', 'project']);
const relocate = z.enum(['no', 'bangalore', 'india']);
const remotePref = z.enum(['onsite', 'hybrid', 'remote', 'flex']);
const workMode = z.enum(['on_site', 'hybrid', 'remote_india']);
const notice = z.enum(['immediate', '30', '60', '90', 'unemployed', 'student']);
const workAuth = z.enum(['citizen', 'oci', 'sponsor']);
const track = z.enum(['artpark', 'startup']);
const jobType = z.enum(['full_time', 'contract', 'internship', 'fellowship']);
const experienceLevel = z.enum(['student', '0-1', '2-3', '4-6', '7-10', '10+']);
const qualification = z.enum(['ug', 'pg', 'phd', 'mba', 'other']);
const orgPref = z.enum(['no', 'ok', 'pref']);
const compPhilosophy = z.enum(['salary', 'equity', 'mission', 'cofounder']);
const ctcFirm = z.enum(['firm', 'target', 'flex']);

// ── draft create (POST /candidates) ──
const draftCreateSchema = z
  .object({
    consent: z.boolean(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: z.string().email().optional(),
  })
  .strict();

// ── per-step patch schemas. Each is strict so a step can only carry its own fields; the service
// re-checks the allow-list, but strict validation gives the caller a clear 400 at the edge. ──
const step1Schema = z
  .object({
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: z.string().email().optional(),
    linkedin: z.string().optional(),
    phone: z.string().optional(),
    searchStatus: searchStatus.optional(),
    affiliation: affiliation.optional(),
  })
  .strict();

const step2Schema = z
  .object({
    city: z.string().optional(),
    relocate: relocate.optional(),
    remote: remotePref.optional(),
    workModes: z.array(workMode).optional(),
    notice: notice.optional(),
    workAuth: workAuth.optional(),
  })
  .strict();

const step3Schema = z
  .object({
    tracks: z.array(track).optional(),
    categories: z.array(z.string()).optional(),
    jobTypes: z.array(jobType).optional(),
    experience: experienceLevel.optional(),
    qualification: qualification.optional(),
  })
  .strict();

// Structured experience/education mirror the ParsedResume* contract shapes (all fields optional so a
// partial/edited confirm is accepted). Persisted only after the on-screen confirm (invariant #4).
const parsedExperienceSchema = z
  .object({
    title: z.string().optional(),
    company: z.string().optional(),
    dates: z.string().optional(),
    description: z.string().optional(),
  })
  .strict();
const parsedEducationSchema = z
  .object({
    degree: z.string().optional(),
    school: z.string().optional(),
    years: z.string().optional(),
  })
  .strict();
const resumeFileSchema = z
  .object({
    id: z.string(),
    filename: z.string(),
    contentType: z.string(),
    size: z.number().int().nonnegative(),
    url: z.string(),
  })
  .strict();
const step4Schema = z
  .object({
    expPath: z.enum(['upload', 'linkedin']).optional(),
    resumeUploaded: z.boolean().optional(),
    resumeFile: resumeFileSchema.optional(),
    skills: z.array(z.string()).optional(),
    workHistory: z.array(parsedExperienceSchema).optional(),
    education: z.array(parsedEducationSchema).optional(),
    resumeSummary: z.string().optional(),
  })
  .strict();

const step5Schema = z
  .object({
    orgMatrix: z
      .object({
        nonprofit: orgPref.optional(),
        early: orgPref.optional(),
        growth: orgPref.optional(),
        enterprise: orgPref.optional(),
        academic: orgPref.optional(),
      })
      .strict()
      .optional(),
    compPhilosophy: compPhilosophy.optional(),
    currentCtc: z.number().optional(),
    expectedCtc: z.number().optional(),
    ctcFirm: ctcFirm.optional(),
    stipendOk: z.enum(['yes', 'no', 'depends']).optional(),
  })
  .strict();

// A ProjectFile as saved back on the profile (already uploaded via /projects/upload — this only
// records its metadata). Mirrors the contract ProjectFile shape.
const projectFileSchema = z
  .object({
    id: z.string(),
    filename: z.string(),
    contentType: z.string(),
    size: z.number().int().nonnegative(),
    url: z.string(),
  })
  .strict();
const step6Schema = z
  .object({
    tagline: z.string().max(80).optional(),
    looking: z.string().optional(),
    proud: z.string().optional(),
    projectLinks: z.array(z.string()).optional(),
    projectFiles: z.array(projectFileSchema).optional(),
  })
  .strict();

const STEP_SCHEMAS: Readonly<Record<number, z.ZodTypeAny>> = {
  1: step1Schema,
  2: step2Schema,
  3: step3Schema,
  4: step4Schema,
  5: step5Schema,
  6: step6Schema,
};

const stepParams = z.object({ step: z.coerce.number().int().min(1).max(6) }).strict();

// ── HR pool search (GET /candidates) ── contract params: q, jobFamily, searchStatus, limit, offset.
// jobFamily is validated against the frozen taxonomy so a garbage family is a clean 400, not an empty
// result silently. limit/offset mirror the contract's shared Limit/Offset params (defaults 20/0).
const jobFamilyEnum = z.enum(ALL_JOB_FAMILIES as [string, ...string[]]);
const poolQuerySchema = z
  .object({
    q: z.string().optional(),
    jobFamily: jobFamilyEnum.optional(),
    searchStatus: searchStatus.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

const candidateIdParams = z.object({ candidateId: z.string().min(1) }).strict();

function db(req: Request) {
  return req.app.locals.db;
}

/** The calling candidate's own id (guaranteed set by `authenticate` for a candidate principal). */
function candidateId(req: Request): string {
  return req.principal!.candidateId!;
}

// POST /candidates → 201 CandidateProfile (records consent on the shell minted at first sign-in)
candidatesRouter.post(
  '/candidates',
  authenticate,
  requireCapability('manage_own_profile'),
  validate({ body: draftCreateSchema }),
  (req, res) => {
    const input = req.body as z.infer<typeof draftCreateSchema>;
    const profile: CandidateProfile = startDraft(db(req), candidateId(req), input);
    res.status(201).json(profile);
  },
);

// GET /candidates/me → CandidateProfile (self only)
candidatesRouter.get(
  '/candidates/me',
  authenticate,
  requireCapability('manage_own_profile'),
  (req, res) => {
    const profile: CandidateProfile = getMyProfile(db(req), candidateId(req));
    res.status(200).json(profile);
  },
);

// PATCH /candidates/me/steps/:step → CandidateProfile (autosave one step)
candidatesRouter.patch(
  '/candidates/me/steps/:step',
  authenticate,
  requireCapability('manage_own_profile'),
  validate({ params: stepParams }),
  // Per-step body validation runs inside the handler because the schema depends on the step param.
  (req, res, next) => {
    const step = (req.params as unknown as z.infer<typeof stepParams>).step;
    const schema = STEP_SCHEMAS[step];
    if (!schema) {
      next(ApiError.badRequest(`Unknown wizard step ${step}`, 'INVALID_STEP'));
      return;
    }
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(ApiError.validation(parsed.error.issues[0]?.message ?? 'Invalid step body'));
      return;
    }
    const profile: CandidateProfile = patchStep(
      db(req),
      candidateId(req),
      step,
      parsed.data as Record<string, unknown>,
    );
    res.status(200).json(profile);
  },
);

// POST /candidates/me/go-live → CandidateProfile (validate, derive, stamp, live)
candidatesRouter.post(
  '/candidates/me/go-live',
  authenticate,
  requireCapability('manage_own_profile'),
  (req, res) => {
    const profile: CandidateProfile = goLive(db(req), candidateId(req));
    res.status(200).json(profile);
  },
);

// ── résumé parse (PRE.3) — extract + LLM-parse for the step-4 confirm screen; NEVER auto-saves. ──

const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5MB

// In-memory upload (the file is parsed then discarded — we never store the résumé itself in v1). The
// mimetype allow-list rejects anything but PDF/DOCX up front; the size limit is enforced by multer.
const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (RESUME_MIME[file.mimetype]) cb(null, true);
    else cb(new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF or DOCX résumés are supported.'));
  },
}).single('file');

// Wrap multer so its errors become our envelope: a too-large file → 413, a bad type → 415 (the
// fileFilter ApiError), anything else → 400. multer runs BEFORE the handler so auth is already checked.
function uploadResume(req: Request, res: Response, next: NextFunction): void {
  resumeUpload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(413, 'FILE_TOO_LARGE', 'Résumé must be 5MB or smaller.'));
      } else {
        next(ApiError.badRequest(`Upload error: ${err.message}`, 'UPLOAD_ERROR'));
      }
      return;
    }
    next(err instanceof ApiError ? err : ApiError.badRequest('Upload failed', 'UPLOAD_ERROR'));
  });
}

// POST /candidates/me/resume/parse → 200 ParsedResumeResult (multipart file; nothing saved)
candidatesRouter.post(
  '/candidates/me/resume/parse',
  authenticate,
  requireCapability('manage_own_profile'),
  uploadResume,
  (req: Request, res: Response, next: NextFunction) => {
    const file = req.file;
    if (!file) {
      next(ApiError.badRequest('No résumé file provided.', 'NO_FILE'));
      return;
    }
    const kind = RESUME_MIME[file.mimetype] as ResumeKind; // guaranteed by the fileFilter
    const cid = candidateId(req);
    // Store the raw file (so HR can later view/download it) AND parse it. The parse still doesn't
    // auto-submit PROFILE data — only the file blob is persisted; the descriptor rides back so the
    // client saves `resumeFile` in the step-4 PATCH after the candidate confirms the parsed fields.
    Promise.all([
      parseResumeFromFile(file.buffer, kind),
      storeResumeFile(cid, {
        buffer: file.buffer,
        originalname: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
      }).catch(() => undefined), // storage failure must not break the parse response
    ])
      .then(([result, resumeFile]: [ParsedResumeResult, StoredResume | undefined]) => {
        writeAudit(db(req), {
          actorId: cid,
          persona: 'candidate',
          action: 'resume.parsed',
          entityType: 'candidate',
          entityId: cid,
          payload: { via: 'file', kind, source: result.source, stored: Boolean(resumeFile) },
        });
        res.status(200).json({ ...result, ...(resumeFile ? { resumeFile } : {}) });
      })
      .catch(next);
  },
);

const parseTextSchema = z.object({ text: z.string().min(30).max(20000) }).strict();

// POST /candidates/me/resume/parse-text → 200 ParsedResumeResult (pasted text; nothing saved)
candidatesRouter.post(
  '/candidates/me/resume/parse-text',
  authenticate,
  requireCapability('manage_own_profile'),
  validate({ body: parseTextSchema }),
  (req: Request, res: Response, next: NextFunction) => {
    const { text } = req.body as z.infer<typeof parseTextSchema>;
    parseResumeFromText(text)
      .then((result: ParsedResumeResult) => {
        writeAudit(db(req), {
          actorId: candidateId(req),
          persona: 'candidate',
          action: 'resume.parsed',
          entityType: 'candidate',
          entityId: candidateId(req),
          payload: { via: 'text', source: result.source },
        });
        res.status(200).json(result);
      })
      .catch(next);
  },
);

// ── project files (PRE.6) — "Add your project" upload + fetch. Stored server-side, path-safe. ──

const MAX_PROJECT_BYTES = 10 * 1024 * 1024; // 10MB

const projectUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROJECT_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (PROJECT_MIME[file.mimetype]) cb(null, true);
    else
      cb(
        new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, ZIP, or image files are supported.'),
      );
  },
}).single('file');

function uploadProject(req: Request, res: Response, next: NextFunction): void {
  projectUpload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(413, 'FILE_TOO_LARGE', 'Project file must be 10MB or smaller.'));
      } else {
        next(ApiError.badRequest(`Upload error: ${err.message}`, 'UPLOAD_ERROR'));
      }
      return;
    }
    next(err instanceof ApiError ? err : ApiError.badRequest('Upload failed', 'UPLOAD_ERROR'));
  });
}

// POST /candidates/me/projects/upload → 201 ProjectFile (stores the file; profile updated by step-6 PATCH)
candidatesRouter.post(
  '/candidates/me/projects/upload',
  authenticate,
  requireCapability('manage_own_profile'),
  uploadProject,
  (req: Request, res: Response, next: NextFunction) => {
    const file = req.file;
    if (!file) {
      next(ApiError.badRequest('No file provided.', 'NO_FILE'));
      return;
    }
    storeProjectFile(candidateId(req), {
      buffer: file.buffer,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
    })
      .then((stored: StoredFile) => {
        writeAudit(db(req), {
          actorId: candidateId(req),
          persona: 'candidate',
          action: 'project.uploaded',
          entityType: 'candidate',
          entityId: candidateId(req),
          payload: { fileId: stored.id, contentType: stored.contentType, size: stored.size },
        });
        res.status(201).json(stored);
      })
      .catch(next);
  },
);

const projectFileParams = z
  .object({ candidateId: z.string().min(1), fileId: z.string().min(1) })
  .strict();

// GET /candidates/:candidateId/projects/:fileId → the bytes. Owner OR any HR (view_pool) may read.
candidatesRouter.get(
  '/candidates/:candidateId/projects/:fileId',
  authenticate,
  validate({ params: projectFileParams }),
  (req: Request, res: Response, next: NextFunction) => {
    const params = req.params as unknown as z.infer<typeof projectFileParams>;
    const p = req.principal!;
    const isOwner = p.candidateId === params.candidateId;
    const isHr = p.capabilities.includes('view_pool');
    if (!isOwner && !isHr) {
      next(ApiError.notFound('File not found'));
      return;
    }
    readProjectFile(params.candidateId, params.fileId)
      .then(({ data, contentType }) => {
        res.setHeader('Content-Type', contentType);
        res.status(200).send(data);
      })
      .catch(next);
  },
);

const resumeParams = z.object({ candidateId: z.string().min(1) }).strict();

// GET /candidates/:candidateId/resume → the résumé bytes. Owner OR any HR (view_pool) may read.
// The on-disk fileId lives on the candidate's profile (resumeFile.id) — not in the URL — so we resolve
// it from profile_json. Served inline by default (for in-browser preview); ?download=1 forces attachment.
candidatesRouter.get(
  '/candidates/:candidateId/resume',
  authenticate,
  validate({ params: resumeParams }),
  (req: Request, res: Response, next: NextFunction) => {
    const params = req.params as unknown as z.infer<typeof resumeParams>;
    const p = req.principal!;
    const isOwner = p.candidateId === params.candidateId;
    const isHr = p.capabilities.includes('view_pool');
    if (!isOwner && !isHr) {
      next(ApiError.notFound('Résumé not found'));
      return;
    }
    const db = req.app.locals.db;
    const row = findCandidateById(db, params.candidateId);
    const profile = row
      ? (JSON.parse(row.profile_json) as {
          resumeFile?: { id?: string; filename?: string };
        })
      : undefined;
    const resumeFile = profile?.resumeFile;
    if (!resumeFile?.id) {
      next(ApiError.notFound('Résumé not found'));
      return;
    }
    const q = req.query['download'];
    const asDownload = q === '1' || q === 'true';
    // `?as=text` → the EXTRACTED plain text of the résumé (PDF or DOCX). Used by the HR viewer to
    // preview a Word document inline, which browsers can't render in an <iframe>. Never throws past
    // the catch: extraction failure → 422 so the client shows a clean "couldn't read" note.
    const asText = req.query['as'] === 'text';
    readResumeFile(params.candidateId, resumeFile.id)
      .then(async ({ data, contentType }) => {
        if (asText) {
          const ext = RESUME_MIME[contentType]; // 'pdf' | 'doc' | 'docx' | undefined
          const kind: ResumeKind | null = ext === 'pdf' ? 'pdf' : ext === 'docx' ? 'docx' : null;
          if (!kind) {
            next(ApiError.unprocessable('Résumé text preview is not available for this file type'));
            return;
          }
          const text = await extractText(data, kind);
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.status(200).send(text);
          return;
        }
        res.setHeader('Content-Type', contentType);
        const dispName = (resumeFile.filename ?? 'resume').replace(/[^\w .()-]/g, '');
        res.setHeader(
          'Content-Disposition',
          `${asDownload ? 'attachment' : 'inline'}; filename="${dispName}"`,
        );
        res.status(200).send(data);
      })
      .catch(next);
  },
);

// ── internal staff comments on a candidate (contract 1.14.0) — gated by `comment_candidate`. ──
// hide-from is enforced in the service (a candidate hidden from the caller's org → 404). Comments are
// scoped to the candidate (persist across every role), INTERNAL only, and never emailed.

const commentIdParams = z
  .object({ candidateId: z.string().min(1), commentId: z.string().min(1) })
  .strict();
const ratingScore = z.number().int().min(1).max(5);
const interviewRatingsSchema = z
  .object({
    roleFit: ratingScore,
    skills: ratingScore,
    communication: ratingScore,
    collaboration: ratingScore,
    motivation: ratingScore,
  })
  .strict();
const createCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(4000),
    ratings: interviewRatingsSchema.nullish(),
  })
  .strict();

// GET /candidates/:candidateId/comments → { items: CandidateComment[], total } (staff)
candidatesRouter.get(
  '/candidates/:candidateId/comments',
  authenticate,
  requireCapability('comment_candidate'),
  validate({ params: candidateIdParams }),
  (req, res) => {
    const items = listCandidateComments(
      db(req),
      req.principal!,
      req.params['candidateId'] as string,
    );
    res.status(200).json({ items, total: items.length });
  },
);

// POST /candidates/:candidateId/comments → 201 CandidateComment (staff; author = the principal)
candidatesRouter.post(
  '/candidates/:candidateId/comments',
  authenticate,
  requireCapability('comment_candidate'),
  validate({ params: candidateIdParams, body: createCommentSchema }),
  (req, res) => {
    const { body, ratings } = req.body as z.infer<typeof createCommentSchema>;
    const comment = createCandidateComment(
      db(req),
      req.principal!,
      req.params['candidateId'] as string,
      body,
      ratings ?? undefined,
    );
    res.status(201).json(comment);
  },
);

// DELETE /candidates/:candidateId/comments/:commentId → 204 (author-only; enforced in the service)
candidatesRouter.delete(
  '/candidates/:candidateId/comments/:commentId',
  authenticate,
  requireCapability('comment_candidate'),
  validate({ params: commentIdParams }),
  (req, res) => {
    const params = req.params as unknown as z.infer<typeof commentIdParams>;
    deleteCandidateComment(db(req), req.principal!, params.candidateId, params.commentId);
    res.status(204).end();
  },
);

// ── HR candidate pool (2.C.3) — gated by `view_pool`; hide-from enforced in the pool service. ──

// GET /candidates → { items: CandidateSummary[], total } (HR, hide-from applied, filtered + paged)
candidatesRouter.get(
  '/candidates',
  authenticate,
  requireCapability('view_pool'),
  validate({ query: poolQuerySchema }),
  (req, res) => {
    const q = req.query as unknown as z.infer<typeof poolQuerySchema>;
    const page = searchPool(
      db(req),
      req.principal!.userId!,
      {
        q: q.q,
        jobFamily: q.jobFamily,
        searchStatus: q.searchStatus,
        limit: q.limit,
        offset: q.offset,
      },
      ownerScopeForPrincipal(req.principal!),
    );
    res.status(200).json(page);
  },
);

// GET /candidates/:candidateId → CandidateSummary (HR; hidden/non-live/unknown → 404, never 403)
// Registered AFTER `/candidates/me` so the literal `me` segment is never captured as an id.
candidatesRouter.get(
  '/candidates/:candidateId',
  authenticate,
  requireCapability('view_pool'),
  validate({ params: candidateIdParams }),
  (req, res) => {
    const summary: CandidateSummary = getPoolCandidate(
      db(req),
      req.principal!.userId!,
      req.params['candidateId'] as string,
      ownerScopeForPrincipal(req.principal!),
    );
    res.status(200).json(summary);
  },
);
