/**
 * Roles routes — HR CRUD + lifecycle + publish (authenticated, capability-gated) and the public
 * (unauthenticated) live-role reads. All bodies/queries are zod-validated to the contract; SQL lives
 * in the repo, domain rules in the service. Errors are thrown as `ApiError` and rendered by the
 * terminal handler.
 *
 * RBAC (invariant #8, enforced server-side) — the CS3 authoring split:
 *   • create + draft-skills + generate-jd require `create_role` (hiring manager).
 *   • list + get require `view_roles` (hiring manager + hr).
 *   • update (PATCH) requires `edit_role` (hiring manager for a draft; hr for an approved role — the
 *     service enforces draft-vs-approved + package-immutability).
 *   • transition requires `transition_role`; publish requires `publish_website`; both hr.
 *   • submit requires `submit_role`; approve/queue/review require the finance caps.
 *   • the /public/* reads take NO auth (contract `security: []`).
 * The capability guards also reject disabled personas (403 + audit) before the handler runs.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import type {
  Role,
  PublicRole,
  PublishResult,
  RoleCreate,
  RoleUpdate,
  DraftedSkills,
  GeneratedJd,
  RoleApprovalRound,
} from '@artpark/shared-types';
import type { JobFamily, SubFamily } from '@artpark/shared-types';
import { ALL_JOB_FAMILIES, ALL_SUB_FAMILIES } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { writeAudit } from '../audit/audit-log.js';
import type { Actor } from '../services/roles.service.js';
import {
  createRole,
  listRoles,
  getRole,
  updateRole,
  transitionRole,
  deleteRole,
  publishRole,
  submitRoleForApproval,
  listRoleApprovals,
  listPublicRoles,
  getPublicRole,
} from '../services/roles.service.js';
import { draftRoleSkills, type DraftSkillsInput } from '../services/role-skills.service.js';
import { generateJd } from '../services/jd-generation.service.js';
import { extractText, RESUME_MIME, type ResumeKind } from '../services/resume.service.js';
import { ApiError } from '../http/errors.js';

export const rolesRouter: Router = Router();

// ── contract enums (code values; pinned by the DB CHECKs + shared-types) ──
const workMode = z.enum(['on_site', 'hybrid', 'remote_india']);
const jobType = z.enum(['full_time', 'contract', 'internship', 'fellowship']);
const experience = z.enum(['student_0_1', '2_4', '3_6', '5_9', '7_plus']);
const roleStatus = z.enum(['draft', 'submitted', 'approved', 'live', 'paused', 'closed']);
// Families/sub-families come from the frozen WTW taxonomy so they can never drift from it. The tuple
// cast keeps the literal union (JobFamily/SubFamily) through z.infer, so validated bodies are the
// contract types, not widened `string`.
const jobFamily = z.enum(ALL_JOB_FAMILIES as unknown as [JobFamily, ...JobFamily[]]);
const subFamily = z.enum(ALL_SUB_FAMILIES as unknown as [SubFamily, ...SubFamily[]]);

const roleJd = z
  .object({
    summary: z.string().optional(),
    about: z.string().optional(),
    doing: z.array(z.string()).optional(),
    looking: z.array(z.string()).optional(),
    nice: z.array(z.string()).optional(),
  })
  .strict();

const salaryBand = z
  .object({
    min: z.number().min(0),
    max: z.number().min(0),
    label: z.string().optional(),
  })
  .strict();

// A TIR-authored custom question (contract CustomQuestionInput). `id` is optional — the service
// assigns/preserves it. Deeper rules (options required for choice types) live in the service.
const customQuestionType = z.enum([
  'short_text',
  'long_text',
  'yes_no',
  'single_choice',
  'multi_select',
]);
const customQuestionInput = z
  .object({
    id: z.string().optional(),
    label: z.string().min(1).max(300),
    type: customQuestionType,
    required: z.boolean().optional(),
    options: z.array(z.string().min(1).max(150)).max(10).optional(),
  })
  .strict();
const customQuestions = z.array(customQuestionInput).max(15);

// ── request schemas (mirror the contract) ──
const roleCreateSchema = z
  .object({
    title: z.string().min(1),
    team: z.string().optional(),
    location: z.string().optional(),
    workMode,
    jobType,
    experience,
    jobFamily,
    subFamily: subFamily.optional(),
    jd: roleJd.optional(),
    customQuestions: customQuestions.optional(),
    requiredSkills: z.array(z.string()).optional(),
    niceToHaveSkills: z.array(z.string()).optional(),
    salaryBand: salaryBand.optional(),
  })
  .strict();

const roleUpdateSchema = z
  .object({
    title: z.string().min(1).optional(),
    team: z.string().optional(),
    location: z.string().optional(),
    workMode: workMode.optional(),
    jobType: jobType.optional(),
    experience: experience.optional(),
    jobFamily: jobFamily.optional(),
    subFamily: subFamily.optional(),
    jd: roleJd.optional(),
    customQuestions: customQuestions.optional(),
    requiredSkills: z.array(z.string()).optional(),
    niceToHaveSkills: z.array(z.string()).optional(),
    salaryBand: salaryBand.optional(),
  })
  .strict();

const roleTransitionSchema = z.object({ to: roleStatus }).strict();

const publishSchema = z
  .object({
    website: z.boolean(),
    social: z
      .object({ linkedin: z.boolean().optional(), twitter: z.boolean().optional() })
      .strict()
      .optional(),
  })
  .strict();

// ── HM → HR submit schema (1.18.0: the band is authoritative; no approver decision schema) ──
const submitSchema = z
  .object({
    proposedBand: salaryBand,
    notes: z.string().optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    status: roleStatus.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

const publicListQuerySchema = z
  .object({
    jobFamily: jobFamily.optional(),
    workMode: workMode.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

const roleIdParams = z.object({ roleId: z.string().min(1) }).strict();

function db(req: Request) {
  return req.app.locals.db;
}

/** The acting staff member from the authenticated principal (guaranteed set by `authenticate`). */
function actor(req: Request): Actor {
  const p = req.principal!;
  return { userId: p.userId!, persona: p.persona, capabilities: p.capabilities };
}

/** The `:roleId` path param — always present on these routes (validated by `roleIdParams`). */
function roleId(req: Request): string {
  return req.params['roleId'] as string;
}

/**
 * Normalize a zod-parsed salary band to the contract `SalaryBand` under `exactOptionalPropertyTypes`:
 * `label` is spread only when present (never `label: undefined`). zod optionals surface as
 * `string | undefined`, which the closed contract type rejects.
 */
function toBand(band: z.infer<typeof salaryBand>): import('@artpark/shared-types').SalaryBand {
  return {
    min: band.min,
    max: band.max,
    ...(band.label !== undefined ? { label: band.label } : {}),
  };
}

// ───────────────────────────── HR routes ─────────────────────────────

// GET /roles?status=&limit=&offset= → { items, total }  (HM + HR: catalogue view)
rolesRouter.get(
  '/roles',
  authenticate,
  requireCapability('view_roles'),
  validate({ query: listQuerySchema }),
  (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuerySchema>;
    const result = listRoles(db(req), actor(req), {
      ...(q.status ? { status: q.status } : {}),
      limit: q.limit,
      offset: q.offset,
    });
    res.status(200).json(result);
  },
);

// POST /roles → 201 Role (draft)  (HM: authors)
rolesRouter.post(
  '/roles',
  authenticate,
  requireCapability('create_role'),
  validate({ body: roleCreateSchema }),
  (req, res) => {
    const input = req.body as RoleCreate;
    const role: Role = createRole(db(req), actor(req), input);
    res.status(201).json(role);
  },
);

// POST /roles/draft-skills → 200 DraftedSkills (LLM auto-draft from the JD; nothing saved)
const draftSkillsSchema = z
  .object({
    title: z.string().optional(),
    jobFamily: jobFamily.optional(),
    jd: roleJd,
  })
  .strict();
rolesRouter.post(
  '/roles/draft-skills',
  authenticate,
  requireCapability('create_role'),
  validate({ body: draftSkillsSchema }),
  (req, res, next) => {
    const input = req.body as DraftSkillsInput;
    draftRoleSkills(input)
      .then((drafted: DraftedSkills) => {
        writeAudit(db(req), {
          actorId: actor(req).userId,
          persona: actor(req).persona,
          action: 'role.skills_drafted',
          entityType: 'role',
          entityId: null,
          payload: {
            source: drafted.source,
            required: drafted.requiredSkills.length,
            nice: drafted.niceToHaveSkills.length,
          },
        });
        res.status(200).json(drafted);
      })
      .catch(next);
  },
);

// POST /roles/generate-jd → 200 GeneratedJd (LLM drafts a full JD from a prompt; nothing saved)
const generateJdSchema = z.object({ prompt: z.string().min(8).max(2000) }).strict();
rolesRouter.post(
  '/roles/generate-jd',
  authenticate,
  requireCapability('create_role'),
  validate({ body: generateJdSchema }),
  (req, res, next) => {
    const { prompt } = req.body as z.infer<typeof generateJdSchema>;
    generateJd({ prompt })
      .then((generated: GeneratedJd) => {
        // Audit the ACTION only — never the prompt or generated JD content.
        writeAudit(db(req), {
          actorId: actor(req).userId,
          persona: actor(req).persona,
          action: 'role.jd_generated',
          entityType: 'role',
          entityId: null,
          payload: {
            source: generated.source,
            ...(generated.reason !== undefined ? { reason: generated.reason } : {}),
            taxonomyBlanked: generated.taxonomyNote !== undefined,
          },
        });
        res.status(200).json(generated);
      })
      .catch(next);
  },
);

// POST /roles/generate-jd/upload → 200 GeneratedJd — the TIR uploads an existing JD document (PDF/DOCX)
// instead of using the AI-from-a-sentence path. We extract the document's text and structure it into
// the JD form via the same generator (it reformats the supplied JD; it does not invent one). Nothing
// is saved — the draft lands in the editable form, like the prompt path.
const MAX_JD_DOC_BYTES = 5 * 1024 * 1024; // 5MB, same as résumé uploads
const jdDocUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_JD_DOC_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (RESUME_MIME[file.mimetype]) cb(null, true);
    else
      cb(
        new ApiError(
          415,
          'UNSUPPORTED_FILE_TYPE',
          'Only PDF or DOCX job descriptions are supported.',
        ),
      );
  },
}).single('file');

function uploadJdDoc(req: Request, res: Response, next: NextFunction): void {
  jdDocUpload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(413, 'FILE_TOO_LARGE', 'The JD document must be 5MB or smaller.'));
      } else {
        next(ApiError.badRequest(`Upload error: ${err.message}`, 'UPLOAD_ERROR'));
      }
      return;
    }
    next(err instanceof ApiError ? err : ApiError.badRequest('Upload failed', 'UPLOAD_ERROR'));
  });
}

rolesRouter.post(
  '/roles/generate-jd/upload',
  authenticate,
  requireCapability('create_role'),
  uploadJdDoc,
  (req, res, next) => {
    const file = req.file;
    if (!file) {
      next(ApiError.badRequest('A JD document file is required', 'FILE_REQUIRED'));
      return;
    }
    const ext = RESUME_MIME[file.mimetype]; // 'pdf' | 'doc' | 'docx' | undefined
    const kind: ResumeKind | null = ext === 'pdf' ? 'pdf' : ext === 'docx' ? 'docx' : null;
    if (!kind) {
      next(
        new ApiError(
          415,
          'UNSUPPORTED_FILE_TYPE',
          'Only PDF or DOCX job descriptions are supported.',
        ),
      );
      return;
    }
    extractText(file.buffer, kind)
      .then((text) => {
        const trimmed = text.trim();
        if (trimmed.length < 40) {
          // Too little extractable text (e.g. a scanned image PDF) — don't feed the model garbage.
          throw new ApiError(
            422,
            'JD_DOC_UNREADABLE',
            "We couldn't read enough text from that document. Try a text-based PDF or a DOCX, or use the AI prompt instead.",
          );
        }
        // Frame the extracted JD so the generator STRUCTURES the supplied JD rather than inventing one.
        const prompt =
          'Structure the following existing job description into the ARTPARK role fields. Preserve its ' +
          'meaning, responsibilities and requirements; do not invent new ones.\n\n' +
          trimmed.slice(0, 1800); // the generator caps the prompt; keep well within bounds
        return generateJd({ prompt });
      })
      .then((generated: GeneratedJd) => {
        writeAudit(db(req), {
          actorId: actor(req).userId,
          persona: actor(req).persona,
          action: 'role.jd_generated',
          entityType: 'role',
          entityId: null,
          payload: { source: generated.source, via: 'doc_upload' },
        });
        res.status(200).json(generated);
      })
      .catch(next);
  },
);

// GET /roles/:roleId → Role  (HM + HR: catalogue view)
rolesRouter.get(
  '/roles/:roleId',
  authenticate,
  requireCapability('view_roles'),
  validate({ params: roleIdParams }),
  (req, res) => {
    const role: Role = getRole(db(req), actor(req), roleId(req));
    res.status(200).json(role);
  },
);

// PATCH /roles/:roleId → Role  (HM edits its own draft; HR edits an approved role's JD — the service
// enforces draft-vs-approved and package-immutability, CS3.3)
rolesRouter.patch(
  '/roles/:roleId',
  authenticate,
  requireCapability('edit_role'),
  validate({ params: roleIdParams, body: roleUpdateSchema }),
  (req, res) => {
    const input = req.body as RoleUpdate;
    const role: Role = updateRole(db(req), actor(req), roleId(req), input);
    res.status(200).json(role);
  },
);

// POST /roles/:roleId/transition → Role  (HR: operational lifecycle moves)
rolesRouter.post(
  '/roles/:roleId/transition',
  authenticate,
  requireCapability('transition_role'),
  validate({ params: roleIdParams, body: roleTransitionSchema }),
  (req, res) => {
    const { to } = req.body as z.infer<typeof roleTransitionSchema>;
    const role: Role = transitionRole(db(req), actor(req), roleId(req), to);
    res.status(200).json(role);
  },
);

// DELETE /roles/:roleId → 204  (HR / its TIR: PERMANENT delete — distinct from the reversible close)
rolesRouter.delete(
  '/roles/:roleId',
  authenticate,
  requireCapability('transition_role'),
  validate({ params: roleIdParams }),
  (req, res) => {
    deleteRole(db(req), actor(req), roleId(req));
    res.status(204).end();
  },
);

// POST /roles/:roleId/publish → PublishResult
rolesRouter.post(
  '/roles/:roleId/publish',
  authenticate,
  requireCapability('publish_website'),
  validate({ params: roleIdParams, body: publishSchema }),
  (req, res) => {
    const body = req.body as z.infer<typeof publishSchema>;
    const result: PublishResult = publishRole(db(req), actor(req), roleId(req), {
      website: body.website,
      ...(body.social ? { social: body.social } : {}),
    });
    res.status(200).json(result);
  },
);

// ─────────────────────── HM → HR submit (1.18.0: no approver step) ───────────────────────

// POST /roles/:roleId/submit → Role (the hiring manager submits a finished role straight to HR; the
// band is authoritative and the role lands `approved` — ready for HR to publish. No approver.)
rolesRouter.post(
  '/roles/:roleId/submit',
  authenticate,
  requireCapability('submit_role'),
  validate({ params: roleIdParams, body: submitSchema }),
  (req, res) => {
    const body = req.body as z.infer<typeof submitSchema>;
    const role: Role = submitRoleForApproval(db(req), actor(req), roleId(req), {
      proposedBand: toBand(body.proposedBand),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    });
    res.status(200).json(role);
  },
);

// GET /roles/:roleId/approvals → RoleApprovalRound[] (HM/HR history view; the ledger is kept for audit)
rolesRouter.get(
  '/roles/:roleId/approvals',
  authenticate,
  requireCapability('view_roles'),
  validate({ params: roleIdParams }),
  (req, res) => {
    const rounds: RoleApprovalRound[] = listRoleApprovals(db(req), roleId(req));
    res.status(200).json(rounds);
  },
);

// ───────────────────────────── public routes ─────────────────────────────

// GET /public/roles → { items, total } (live only)
rolesRouter.get('/public/roles', validate({ query: publicListQuerySchema }), (req, res) => {
  const q = req.query as unknown as z.infer<typeof publicListQuerySchema>;
  const result = listPublicRoles(db(req), {
    ...(q.jobFamily ? { jobFamily: q.jobFamily } : {}),
    ...(q.workMode ? { workMode: q.workMode } : {}),
    limit: q.limit,
    offset: q.offset,
  });
  res.status(200).json(result);
});

// GET /public/roles/:roleId → PublicRole (404 if not live)
rolesRouter.get('/public/roles/:roleId', validate({ params: roleIdParams }), (req, res) => {
  const role: PublicRole = getPublicRole(db(req), roleId(req));
  res.status(200).json(role);
});
