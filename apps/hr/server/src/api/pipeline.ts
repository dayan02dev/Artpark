/**
 * Pipeline routes (3.A.2). HR-only, gated by `manage_pipeline`.
 *
 *   • GET  /roles/:roleId/pipeline           — the PipelineBoard (columns per v1 stage + counts + items).
 *   • POST /applications/:applicationId/pipeline — move an application to `toStage` (v1 stages only;
 *                                              reserved v1.1 stages → 422). Fires the candidate email on
 *                                              a real status transition; writes an audit row.
 *
 * The board GET lives here (not in rolesRouter) so this router can be mounted BEFORE rolesRouter and its
 * `GET /roles/:roleId/pipeline` is matched before the generic `GET /roles/:roleId`.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Application, PipelineBoard, InterviewSettings } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { ownerScopeForPrincipal } from '../auth/principal.js';
import {
  getPipelineBoard,
  movePipelineStage,
  inviteToInterview,
  type InterviewInviteResult,
} from '../services/pipeline.service.js';
import {
  getInterviewSettings,
  updateInterviewSettings,
} from '../services/interview-settings.service.js';

export const pipelineRouter: Router = Router();

const roleIdParams = z.object({ roleId: z.string().min(1) }).strict();
const applicationIdParams = z.object({ applicationId: z.string().min(1) }).strict();

// The full PipelineStage enum is accepted at the edge; the service rejects reserved v1.1 stages with a
// 422 (a semantic, not a syntactic, error) so the client gets STAGE_NOT_SUPPORTED rather than a 400.
const pipelineStages = [
  'applied',
  'requested',
  'interviewing',
  'feedback_pending',
  'shortlisted',
  'salary',
  'offer',
  'hired',
  'rejected',
] as const;
const moveSchema = z.object({ toStage: z.enum(pipelineStages) }).strict();

// Interview settings body (1.16.0): schedulingUrl must be a valid URL when non-empty; both fields
// are required (empty string = "unset"), matching the InterviewSettings contract shape.
const interviewSettingsSchema = z
  .object({
    schedulingUrl: z
      .string()
      .max(2000)
      .refine((s) => s === '' || /^https?:\/\/\S+$/.test(s), 'Must be a valid URL'),
    message: z.string().max(2000),
  })
  .strict();

function db(req: Request) {
  return req.app.locals.db;
}

// GET /roles/:roleId/pipeline → PipelineBoard (HR)
pipelineRouter.get(
  '/roles/:roleId/pipeline',
  authenticate,
  requireCapability('manage_pipeline'),
  validate({ params: roleIdParams }),
  (req, res) => {
    const board: PipelineBoard = getPipelineBoard(
      db(req),
      req.principal!,
      req.params['roleId'] as string,
    );
    res.status(200).json(board);
  },
);

// POST /applications/:applicationId/pipeline → Application (HR stage move)
pipelineRouter.post(
  '/applications/:applicationId/pipeline',
  authenticate,
  requireCapability('manage_pipeline'),
  validate({ params: applicationIdParams, body: moveSchema }),
  (req, res) => {
    const bodyIn = req.body as z.infer<typeof moveSchema>;
    const updated: Application = movePipelineStage(
      db(req),
      req.principal!,
      req.params['applicationId'] as string,
      bodyIn.toStage,
    );
    res.status(200).json(updated);
  },
);

// POST /applications/:applicationId/interview-invite → { application, schedulingUrl } (HR)
pipelineRouter.post(
  '/applications/:applicationId/interview-invite',
  authenticate,
  requireCapability('manage_pipeline'),
  validate({ params: applicationIdParams }),
  (req, res) => {
    const result: InterviewInviteResult = inviteToInterview(
      db(req),
      req.principal!,
      req.params['applicationId'] as string,
    );
    res.status(200).json(result);
  },
);

// GET /settings/interview → InterviewSettings (HR or a TIR — each sees only their OWN link)
pipelineRouter.get(
  '/settings/interview',
  authenticate,
  requireCapability('manage_pipeline'),
  (req, res) => {
    const settings: InterviewSettings = getInterviewSettings(
      db(req),
      ownerScopeForPrincipal(req.principal!),
    );
    res.status(200).json(settings);
  },
);

// PUT /settings/interview → InterviewSettings (HR)
pipelineRouter.put(
  '/settings/interview',
  authenticate,
  requireCapability('manage_pipeline'),
  validate({ body: interviewSettingsSchema }),
  (req, res) => {
    const input = req.body as z.infer<typeof interviewSettingsSchema>;
    const saved: InterviewSettings = updateInterviewSettings(db(req), req.principal!, input);
    res.status(200).json(saved);
  },
);
