/**
 * Authorization guards (RBAC enforcement). These run AFTER `authenticate`, so `req.principal` is
 * set. A denial writes an `audit_log` row (action `access_denied`) BEFORE responding 403 — the
 * task's explicit requirement and invariant #7. The db handle comes from `app.locals.db` (set by
 * the app factory), so guards compose as plain middleware without threading the db through routes.
 */
import type { Request, RequestHandler } from 'express';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { logError } from '../logger.js';
import { isPersonaEnabled } from './can.js';
import { principalActorId, type Capability, type Principal } from './principal.js';

function dbFrom(req: Request): Db {
  const db = req.app.locals.db;
  if (!db) throw new Error('app.locals.db is not set — the app factory must set it');
  return db;
}

/**
 * Audit an authorization denial with the attempted route + reason. Best-effort: a failure to write
 * the audit row is logged but MUST NOT convert the intended 403 into a 500 (which would leak the
 * denial as a server error and lose the deny). The denial itself is the security-relevant outcome;
 * the audit row is a record of it.
 */
function auditDenied(req: Request, principal: Principal, reason: string): void {
  try {
    writeAudit(dbFrom(req), {
      actorId: principalActorId(principal),
      persona: principal.persona,
      action: 'access_denied',
      entityType: 'route',
      entityId: `${req.method} ${req.originalUrl}`,
      payload: { reason, persona: principal.persona },
    });
  } catch (err) {
    logError('failed to write access_denied audit row', err);
  }
}

/**
 * Reject a principal whose persona is disabled in v1 (hiring_manager/interviewer/marketing) with
 * 403 + an audit row. Placed on staff-only route groups so a disabled-persona token can't act even
 * if it was somehow issued.
 */
export const requirePersonaEnabled: RequestHandler = (req, _res, next) => {
  const principal = req.principal;
  if (!principal) {
    next(ApiError.unauthorized());
    return;
  }
  if (!isPersonaEnabled(principal.persona)) {
    auditDenied(req, principal, 'persona_disabled');
    next(ApiError.forbidden(`Persona '${principal.persona}' is not enabled in v1`));
    return;
  }
  next();
};

/** Require a specific capability; 403 + audit row if the principal lacks it (or is disabled). */
export function requireCapability(capability: Capability): RequestHandler {
  return (req, _res, next) => {
    const principal = req.principal;
    if (!principal) {
      next(ApiError.unauthorized());
      return;
    }
    if (!isPersonaEnabled(principal.persona)) {
      auditDenied(req, principal, 'persona_disabled');
      next(ApiError.forbidden(`Persona '${principal.persona}' is not enabled in v1`));
      return;
    }
    if (!principal.capabilities.includes(capability)) {
      auditDenied(req, principal, `missing_capability:${capability}`);
      next(ApiError.forbidden(`Missing capability: ${capability}`));
      return;
    }
    next();
  };
}

/**
 * Require AT LEAST ONE of the given capabilities (OR semantics) — for a route two personas may reach
 * by different grants, e.g. the approval-round history readable by HR (`post_role`) OR finance
 * (`review_role`). 403 + audit (listing the required set) when the principal holds none, or is
 * disabled. Distinct from chaining `requireCapability`, which is AND.
 */
export function requireAnyCapability(...capabilities: Capability[]): RequestHandler {
  return (req, _res, next) => {
    const principal = req.principal;
    if (!principal) {
      next(ApiError.unauthorized());
      return;
    }
    if (!isPersonaEnabled(principal.persona)) {
      auditDenied(req, principal, 'persona_disabled');
      next(ApiError.forbidden(`Persona '${principal.persona}' is not enabled in v1`));
      return;
    }
    if (!capabilities.some((c) => principal.capabilities.includes(c))) {
      auditDenied(req, principal, `missing_any_capability:${capabilities.join('|')}`);
      next(ApiError.forbidden(`Missing capability (need one of): ${capabilities.join(', ')}`));
      return;
    }
    next();
  };
}
