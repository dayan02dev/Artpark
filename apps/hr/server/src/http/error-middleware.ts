/**
 * Terminal error handling: turns anything thrown in a handler/middleware into the contract error
 * envelope with the correct status. Registered LAST in the app. Never leaks a stack trace to the
 * client; unexpected errors become a generic 500 (detail only in the server log).
 */
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { config } from '../config.js';
import { logError } from '../logger.js';
import { ApiError, errorEnvelope } from './errors.js';

/** A handler that may be async (returns void or a promise). */
type AsyncRequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => void | Promise<void>;

/**
 * Wrap an async handler so a rejected promise reaches the terminal error handler instead of
 * hanging the request. (Express 4 doesn't await handlers.)
 */
export function asyncHandler(handler: AsyncRequestHandler): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/** 404 for any route that didn't match — rendered as the standard envelope. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(errorEnvelope('NOT_FOUND', 'Resource not found'));
};

/** The single terminal error handler. Must have the 4-arg signature for Express to treat it as one. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ApiError) {
    res.status(err.status).json(err.toEnvelope());
    return;
  }

  if (err instanceof ZodError) {
    // A zod error that reached here (not caught by validate()) is still a client validation issue.
    const message = err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    res.status(400).json(errorEnvelope('VALIDATION_ERROR', message || 'Validation failed'));
    return;
  }

  // Unexpected: log server-side, return a generic 500. Detail is exposed only outside production.
  const detail = err instanceof Error ? err.message : String(err);
  logError('unhandled error', err);
  const message = config.isProduction ? 'Internal server error' : detail;
  res.status(500).json(errorEnvelope('INTERNAL', message));
};
