/**
 * GET /health — unauthenticated liveness probe. Returns the contract `Health` shape
 * `{ status, version }`. Mounted at `/api/v1/health`; no auth (contract `security: []`).
 */
import { Router } from 'express';
import type { Health } from '@artpark/shared-types';
import { API_VERSION } from '../version.js';

export const healthRouter: Router = Router();

healthRouter.get('/health', (_req, res) => {
  const body: Health = { status: 'ok', version: API_VERSION };
  res.status(200).json(body);
});
