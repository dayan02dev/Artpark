/**
 * Marketing / syndication routes (contract 1.17.0). HR-only, gated by `market_role`.
 *
 *   • GET  /roles/:roleId/marketing              — the public link + per-channel post state (live role).
 *   • POST /roles/:roleId/marketing/generate     — AI-generate copy for a channel (LLM/template).
 *   • PUT  /roles/:roleId/marketing/:channel      — save a channel's copy + posted flag (audited).
 *
 * Mounted BEFORE rolesRouter so these literal `/roles/:roleId/marketing...` routes win over the
 * generic `GET /roles/:roleId`. Posting is manual in v1 (no external API is called).
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { RoleMarketing, MarketingPost } from '@artpark/shared-types';
import { validate } from '../http/validate.js';
import { authenticate } from '../auth/authenticate.js';
import { requireCapability } from '../auth/authorize.js';
import {
  getRoleMarketing,
  generateMarketingCopy,
  saveMarketingPost,
} from '../services/marketing.service.js';

export const marketingRouter: Router = Router();

const roleIdParams = z.object({ roleId: z.string().min(1) }).strict();
const channel = z.enum(['linkedin', 'naukri', 'indeed']);
const roleChannelParams = z.object({ roleId: z.string().min(1), channel }).strict();
const generateSchema = z.object({ channel }).strict();
const saveSchema = z.object({ copy: z.string().max(8000), posted: z.boolean() }).strict();

function db(req: Request) {
  return req.app.locals.db;
}

// GET /roles/:roleId/marketing → RoleMarketing (HR)
marketingRouter.get(
  '/roles/:roleId/marketing',
  authenticate,
  requireCapability('market_role'),
  validate({ params: roleIdParams }),
  (req, res) => {
    const result: RoleMarketing = getRoleMarketing(db(req), req.params['roleId'] as string);
    res.status(200).json(result);
  },
);

// POST /roles/:roleId/marketing/generate → MarketingCopy (HR; async LLM)
marketingRouter.post(
  '/roles/:roleId/marketing/generate',
  authenticate,
  requireCapability('market_role'),
  validate({ params: roleIdParams, body: generateSchema }),
  (req: Request, res: Response, next: NextFunction) => {
    const { channel: ch } = req.body as z.infer<typeof generateSchema>;
    generateMarketingCopy(db(req), req.params['roleId'] as string, ch)
      .then((copy) => res.status(200).json(copy))
      .catch(next);
  },
);

// PUT /roles/:roleId/marketing/:channel → MarketingPost (HR)
marketingRouter.put(
  '/roles/:roleId/marketing/:channel',
  authenticate,
  requireCapability('market_role'),
  validate({ params: roleChannelParams, body: saveSchema }),
  (req, res) => {
    const params = req.params as unknown as z.infer<typeof roleChannelParams>;
    const input = req.body as z.infer<typeof saveSchema>;
    const post: MarketingPost = saveMarketingPost(
      db(req),
      req.principal!,
      params.roleId,
      params.channel,
      input,
    );
    res.status(200).json(post);
  },
);
