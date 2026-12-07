/**
 * The /api/v1 router. Mounts the versioned sub-routes. Applications, fit, and pipeline routers are
 * added here as those tasks land.
 */
import { Router } from 'express';
import { healthRouter } from './health.js';
import { authRouter } from './auth.js';
import { fitRouter } from './fit.js';
import { pipelineRouter } from './pipeline.js';
import { marketingRouter } from './marketing.js';
import { rolesRouter } from './roles.js';
import { candidatesRouter } from './candidates.js';
import { applicationsRouter } from './applications.js';
import { dashboardRouter } from './dashboard.js';
import { opsRouter } from './ops.js';

export const apiRouter: Router = Router();

apiRouter.use(healthRouter);
apiRouter.use(authRouter);
// fitRouter + pipelineRouter BEFORE rolesRouter: their literal/specific `/roles/...` routes
// (`GET /roles/matched`, `GET /roles/:roleId/suggested-matches`, `GET /roles/:roleId/pipeline`) must
// win over the generic `GET /roles/:roleId` in rolesRouter.
apiRouter.use(fitRouter);
apiRouter.use(pipelineRouter);
apiRouter.use(marketingRouter);
apiRouter.use(rolesRouter);
apiRouter.use(candidatesRouter);
apiRouter.use(applicationsRouter);
apiRouter.use(dashboardRouter);
apiRouter.use(opsRouter);
