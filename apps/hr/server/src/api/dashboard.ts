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
import type { DashboardStats, FunnelAnalytics } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import { ownerScopeForPrincipal } from '../auth/principal.js';
import { getDashboardStats, getFunnelAnalytics } from '../services/dashboard.service.js';

export const dashboardRouter: Router = Router();

const funnelQuerySchema = z
  .object({ windowDays: z.coerce.number().int().min(1).max(3650).default(90) })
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
