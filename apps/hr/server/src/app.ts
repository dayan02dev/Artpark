/**
 * Express app factory. Builds the app WITHOUT calling `listen`, so tests can drive it with
 * supertest and `index.ts` can own the port binding. The db handle is stored on `app.locals.db`
 * for middleware (e.g. the authorize guards' audit writes) to reach without route plumbing.
 *
 * Middleware order is deliberate: CORS → json body parser → API routes → 404 → terminal error
 * handler (must be last, and must be the 4-arg handler). CORS goes first so preflight OPTIONS are
 * answered before any body parsing or routing.
 */
import express, { type Express } from 'express';
import cors from 'cors';
import type { Db } from './db/index.js';
import { config } from './config.js';
import { API_BASE_PATH } from './version.js';
import { apiRouter } from './api/router.js';
import { errorHandler, notFoundHandler } from './http/error-middleware.js';

export interface AppDeps {
  db: Db;
}

export function createApp({ db }: AppDeps): Express {
  const app = express();

  // Shared handles for middleware/services (the audit writer reads this).
  app.locals.db = db;

  // Production runs behind one nginx hop: trust its X-Forwarded-For so `req.ip` (rate-limit keys)
  // is the real client, not nginx. Without the header (dev, supertest) `req.ip` is the socket peer.
  app.set('trust proxy', 1);

  // CORS FIRST — the SPAs run on :5173/:5174 and call the API on :4000 cross-origin. Without an
  // Access-Control-Allow-Origin header (and preflight handling) browsers block those requests while
  // curl and supertest — which send no Origin — still succeed. The allowlist comes from
  // config.CORS_ORIGINS (dev default: the two Vite dev servers; override via CORS_ORIGINS env).
  // The bearer token rides in the Authorization header (not a cookie), so `credentials` stays off.
  app.use(
    cors({
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.use(express.json());

  app.use(API_BASE_PATH, apiRouter);

  // Unmatched routes → 404 envelope, then the terminal error handler.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
