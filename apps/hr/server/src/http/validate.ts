/**
 * Zod request-validation middleware. Every endpoint validates its input against a zod schema (a
 * contract invariant); on failure it throws `VALIDATION_ERROR` (→ 400 envelope via the terminal
 * handler). On success the parsed/coerced values REPLACE the raw request parts, so handlers read
 * typed, trusted data.
 *
 * shared-types is types-only (no runtime zod), so per-endpoint schemas are authored alongside their
 * routes in phases 1–2. This factory is the shared plumbing they use.
 */
import type { RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import { ApiError } from './errors.js';

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

function flattenIssues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/**
 * Build middleware that validates the named request parts. Any part omitted from `schemas` is left
 * untouched. Validated output is written back onto the request.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.body) {
        const parsed: unknown = schemas.body.parse(req.body);
        req.body = parsed;
      }
      if (schemas.params) {
        const parsed = schemas.params.parse(req.params) as Record<string, string>;
        req.params = parsed;
      }
      if (schemas.query) {
        // req.query is a read-only getter, so mutate in place rather than reassign.
        const parsed = schemas.query.parse(req.query) as Record<string, unknown>;
        Object.assign(req.query, parsed);
      }
      next();
    } catch (err) {
      if (err instanceof z.ZodError) {
        next(ApiError.validation(flattenIssues(err)));
        return;
      }
      next(err);
    }
  };
}
