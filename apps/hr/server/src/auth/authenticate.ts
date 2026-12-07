/**
 * Authentication middleware. Parses `Authorization: Bearer <jwt>`, verifies it (stub verify for
 * now), and attaches `req.principal` built from the token claims + the CAN map. Missing/invalid
 * tokens yield 401 via the error envelope.
 *
 * `authenticate` is strict (401 without a valid token). `optionalAuth` attaches a principal when a
 * valid token is present but does NOT reject when absent — for public endpoints that behave
 * differently for a signed-in candidate.
 */
import type { Request, RequestHandler } from 'express';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { capabilitiesFor } from './can.js';
import { verifyToken } from './jwt.js';
import type { Principal } from './principal.js';

// Augment Express: the authenticated principal on each request, and the shared db on app.locals.
declare module 'express-serve-static-core' {
  interface Request {
    principal?: Principal;
  }
  interface Locals {
    db: Db;
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/** Build a principal from verified claims, deriving capabilities + the id slot from the persona. */
function principalFromToken(token: string): Principal | null {
  const claims = verifyToken(token);
  if (!claims) return null;
  const capabilities = capabilitiesFor(claims.persona);
  const base: Principal = { persona: claims.persona, capabilities };
  return claims.persona === 'candidate'
    ? { ...base, candidateId: claims.sub }
    : { ...base, userId: claims.sub };
}

/** Require a valid token; 401 otherwise. */
export const authenticate: RequestHandler = (req, _res, next) => {
  const token = bearerToken(req);
  if (!token) {
    next(ApiError.unauthorized('Missing bearer token'));
    return;
  }
  const principal = principalFromToken(token);
  if (!principal) {
    next(ApiError.unauthorized('Invalid or expired token'));
    return;
  }
  req.principal = principal;
  next();
};

/** Attach a principal if a valid token is present; never reject for its absence. */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  const token = bearerToken(req);
  if (token) {
    const principal = principalFromToken(token);
    if (principal) req.principal = principal;
  }
  next();
};
