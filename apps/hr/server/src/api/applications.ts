/**
 * Applications routes.
 *
 * Two groups, each RBAC-gated server-side (invariant #8):
 *   • Candidate apply-with-profile (`POST /applications`) — authenticated, `apply` capability; the
 *     caller applies from their OWN live profile (the candidateId comes from the token, never the
 *     body), computing + storing a real FIT breakdown. This is now the ONLY way to apply (CS3.5
 *     removed the anonymous name+email quick-apply — applying always uses a live profile).
 *   • HR reads/decision (`GET /roles/:roleId/applications`, `GET /applications/:id`,
 *     `PATCH /applications/:id`) — the FIT-ranked list + single-get + shortlist/reject decision.
 *     `GET /applications/:id` is readable by HR (any) OR the owning candidate (self only).
 *
 * All bodies/queries are zod-validated to the contract; SQL lives in the repo, domain rules in the
 * service. Errors are thrown as `ApiError` and rendered by the terminal handler.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Application, ApplicationWithCandidate } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import {
  createApplication,
  listMyApplications,
  listRoleApplications,
  listAllApplications,
  getApplication,
  decideApplication,
} from '../services/applications.service.js';
import { exportRoleApplications } from '../services/applications-export.service.js';

export const applicationsRouter: Router = Router();

// Authenticated apply-with-profile body (contract ApplicationCreate). The candidateId is NEVER taken
// from the body — it is the token subject.
const customAnswerInput = z
  .object({
    questionId: z.string().min(1),
    // A string (text/yes_no/single_choice) or an array of strings (multi_select).
    answer: z.union([z.string(), z.array(z.string())]),
  })
  .strict();

const applicationCreateSchema = z
  .object({
    roleId: z.string().min(1),
    whyMessage: z.string().optional(),
    customAnswers: z.array(customAnswerInput).max(15).optional(),
  })
  .strict();

// HR ranked-list query (contract listRoleApplications). `sort` defaults to `fit`.
const listQuerySchema = z
  .object({
    sort: z.enum(['fit', 'recent']).default('fit'),
    status: z.enum(['new', 'reviewed', 'shortlisted', 'rejected', 'hired']).optional(),
  })
  .strict();

// HR global list query (contract listAllApplications). All optional; limit/offset default 20/0.
const globalListQuerySchema = z
  .object({
    roleId: z.string().min(1).optional(),
    status: z.enum(['new', 'reviewed', 'shortlisted', 'rejected', 'hired']).optional(),
    sort: z.enum(['fit', 'recent']).default('fit'),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

// HR decision body (contract ApplicationDecision). `new` is never HR-settable — it is the create state.
// `hired` (CS2.1) is legal only from `shortlisted` (enforced in the service).
const decisionSchema = z
  .object({
    status: z.enum(['reviewed', 'shortlisted', 'rejected', 'hired']),
    note: z.string().optional(),
  })
  .strict();

const roleIdParams = z.object({ roleId: z.string().min(1) }).strict();
const applicationIdParams = z.object({ applicationId: z.string().min(1) }).strict();

function db(req: Request) {
  return req.app.locals.db;
}

/** The calling candidate's own id (guaranteed set by `authenticate` for a candidate principal). */
function candidateId(req: Request): string {
  return req.principal!.candidateId!;
}

// ───────────────────────────── candidate apply-with-profile ─────────────────────────────

// POST /applications → 201 Application (authenticated; applies from the caller's own live profile)
applicationsRouter.post(
  '/applications',
  authenticate,
  requireCapability('apply'),
  validate({ body: applicationCreateSchema }),
  (req, res) => {
    const input = req.body as z.infer<typeof applicationCreateSchema>;
    const application: Application = createApplication(db(req), candidateId(req), {
      roleId: input.roleId,
      ...(input.whyMessage ? { whyMessage: input.whyMessage } : {}),
      ...(input.customAnswers ? { customAnswers: input.customAnswers } : {}),
    });
    res.status(201).json(application);
  },
);

// GET /applications/me → Application[] (the caller's own applications). MUST be registered before
// `/applications/:applicationId` so the literal `me` isn't captured as an application id.
applicationsRouter.get('/applications/me', authenticate, requireCapability('apply'), (req, res) => {
  const items: Application[] = listMyApplications(db(req), candidateId(req));
  res.status(200).json(items);
});

// GET /applications?roleId=&status=&sort=&limit=&offset= → { items, total } (HR global, FIT-ranked)
applicationsRouter.get(
  '/applications',
  authenticate,
  requireCapability('decide_application'),
  validate({ query: globalListQuerySchema }),
  (req, res) => {
    const q = req.query as unknown as z.infer<typeof globalListQuerySchema>;
    const page = listAllApplications(db(req), req.principal!, {
      sort: q.sort,
      limit: q.limit,
      offset: q.offset,
      ...(q.roleId ? { roleId: q.roleId } : {}),
      ...(q.status ? { status: q.status } : {}),
    });
    res.status(200).json(page);
  },
);

// ───────────────────────────── HR reads + decision ─────────────────────────────

// GET /roles/:roleId/applications?sort=&status= → ApplicationWithCandidate[] (FIT-ranked)
applicationsRouter.get(
  '/roles/:roleId/applications',
  authenticate,
  requireCapability('decide_application'),
  validate({ params: roleIdParams, query: listQuerySchema }),
  (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuerySchema>;
    const items: ApplicationWithCandidate[] = listRoleApplications(
      db(req),
      req.principal!,
      req.params['roleId'] as string,
      { sort: q.sort, ...(q.status ? { status: q.status } : {}) },
    );
    res.status(200).json(items);
  },
);

// GET /roles/:roleId/applications/export → application/zip: an .xlsx of every applicant (full profile
// snapshot + application-question answers + status/FIT) and their résumé files, linked from the sheet.
// Same gate + TIR owner scope as the list above.
applicationsRouter.get(
  '/roles/:roleId/applications/export',
  authenticate,
  requireCapability('decide_application'),
  validate({ params: roleIdParams }),
  (req, res, next) => {
    exportRoleApplications(db(req), req.principal!, req.params['roleId'] as string)
      .then(({ filename, data }) => {
        res.setHeader('Content-Type', 'application/zip');
        // RFC 6266: an ASCII fallback plus the UTF-8 name.
        const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        );
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).send(data);
      })
      .catch(next);
  },
);

// GET /applications/:applicationId → ApplicationWithCandidate (HR any; candidate self only)
applicationsRouter.get(
  '/applications/:applicationId',
  authenticate,
  validate({ params: applicationIdParams }),
  (req, res) => {
    const item: ApplicationWithCandidate = getApplication(
      db(req),
      req.principal!,
      req.params['applicationId'] as string,
    );
    res.status(200).json(item);
  },
);

// PATCH /applications/:applicationId → Application (HR decision; fires status email on transition)
applicationsRouter.patch(
  '/applications/:applicationId',
  authenticate,
  requireCapability('decide_application'),
  validate({ params: applicationIdParams, body: decisionSchema }),
  (req, res) => {
    const input = req.body as z.infer<typeof decisionSchema>;
    const application: Application = decideApplication(
      db(req),
      req.principal!,
      req.params['applicationId'] as string,
      { status: input.status, ...(input.note ? { note: input.note } : {}) },
    );
    res.status(200).json(application);
  },
);
