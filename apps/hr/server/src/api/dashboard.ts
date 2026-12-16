/**
 * Dashboard routes (3.A.2). HR-only, gated by `decide_application` (an HR-core capability candidates
 * never hold — mirrors the "HR-only" contract note; the Dashboard is the recruiter's home).
 *
 *   • GET /dashboard/stats  — the four Dashboard tiles (live jobs, total/matched applications, median TTH).
 *   • GET /dashboard/funnel — the hiring funnel over a trailing window, derived from audit_log.
 *
 * Both are pure reads (no audit row). This REPLACES the last MSW `/dashboard/stats` mock in the hiring app.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type {
  DashboardStats,
  FunnelAnalytics,
  TirSummaryItem,
  PipelineSummary,
  ApplicationsTimeline,
} from '@artpark/shared-types';
import { ApiError } from '../http/errors.js';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { ownerScopeForPrincipal } from '../auth/principal.js';
import {
  getDashboardStats,
  getFunnelAnalytics,
  getTirSummary,
  getPipelineSummary,
  getApplicationsTimeline,
} from '../services/dashboard.service.js';

export const dashboardRouter: Router = Router();

const funnelQuerySchema = z
  .object({ windowDays: z.coerce.number().int().min(1).max(3650).default(90) })
  .strict();

const timelineQuerySchema = z
  .object({ weeks: z.coerce.number().int().min(1).max(52).default(10) })
  .strict();

function db(req: Request) {
  return req.app.locals.db;
}

// GET /dashboard/stats → DashboardStats (HR)
dashboardRouter.get(
  '/dashboard/stats',
  authenticate,
  requireCapability('decide_application'),
  (req, res) => {
    const stats: DashboardStats = getDashboardStats(
      db(req),
      ownerScopeForPrincipal(req.principal!),
    );
    res.status(200).json(stats);
  },
);

// GET /dashboard/tir-summary → TirSummaryItem[] (HR ADMIN ONLY — unscoped cross-TIR rollup).
// Gated on persona === 'hr', NOT a capability: TIRs hold `decide_application` too, but this is an
// admin-only cross-view into every TIR's output, which a TIR must never read (data-isolation invariant).
dashboardRouter.get(
  '/dashboard/tir-summary',
  authenticate,
  requireCapability('decide_application'),
  (req, res, next) => {
    if (req.principal!.persona !== 'hr') {
      next(ApiError.forbidden());
      return;
    }
    const summary: TirSummaryItem[] = getTirSummary(db(req));
    res.status(200).json(summary);
  },
);

// GET /dashboard/pipeline-summary → PipelineSummary (HR ADMIN ONLY — aggregate stage counts).
// Same persona gate as tir-summary: an admin-only cross-TIR aggregate a TIR must not read.
dashboardRouter.get(
  '/dashboard/pipeline-summary',
  authenticate,
  requireCapability('decide_application'),
  (req, res, next) => {
    if (req.principal!.persona !== 'hr') {
      next(ApiError.forbidden());
      return;
    }
    const summary: PipelineSummary = getPipelineSummary(db(req));
    res.status(200).json(summary);
  },
);

// GET /dashboard/applications-timeline?weeks= → ApplicationsTimeline (HR ADMIN ONLY).
dashboardRouter.get(
  '/dashboard/applications-timeline',
  authenticate,
  requireCapability('decide_application'),
  validate({ query: timelineQuerySchema }),
  (req, res, next) => {
    if (req.principal!.persona !== 'hr') {
      next(ApiError.forbidden());
      return;
    }
    const q = req.query as unknown as z.infer<typeof timelineQuerySchema>;
    const timeline: ApplicationsTimeline = getApplicationsTimeline(db(req), q.weeks);
    res.status(200).json(timeline);
  },
);

// GET /dashboard/funnel → FunnelAnalytics (HR)
dashboardRouter.get(
  '/dashboard/funnel',
  authenticate,
  requireCapability('decide_application'),
  validate({ query: funnelQuerySchema }),
  (req, res) => {
    const q = req.query as unknown as z.infer<typeof funnelQuerySchema>;
    const funnel: FunnelAnalytics = getFunnelAnalytics(db(req), q.windowDays);
    res.status(200).json(funnel);
  },
);
