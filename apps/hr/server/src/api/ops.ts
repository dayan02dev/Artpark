/**
 * Dev/ops routes. `GET /ops/outbox` exposes the mock mailer's outbox so the flow is demoable — it
 * backs the v8 FounderInbox viewer. Both routes are dev-only: they respond `404` when
 * `NODE_ENV=production` (per the contract's `x-env: dev-only`), so nothing leaks in production.
 *
 * The outbox route is intentionally UNAUTHENTICATED (a candidate views their OTP before they hold a
 * token). To keep that open without leaking the credential, the OTP plaintext is REDACTED from the
 * response — `kind: 'otp'` messages carry no `body`. Status emails (application_confirm/shortlisted/
 * rejection) are not secrets and keep their body. `body` is optional in the contract
 * (`OutboxMessage`), so redaction is contract-legal.
 *
 * The SignIn dev hint needs the actual code, so `GET /ops/dev/latest-otp?email=` returns the latest
 * OTP plaintext for one email — but ONLY in dev (404 in production, same guard as the outbox). This
 * is the single dev-only seam the plaintext is exposed through; `/ops/outbox` never carries it.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { OutboxMessage } from '@artpark/shared-types';
import { config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { validate } from '../http/validate.js';
import { listOutbox, latestOtpForEmail, type OutboxRow } from '../repositories/outbox.repo.js';
import { redriveFailedApplications } from '../services/fit/index.js';

export const opsRouter: Router = Router();

function toOutboxMessage(row: OutboxRow): OutboxMessage {
  // Redact the OTP plaintext — an unauthenticated reader must never see a live code (the dev hint
  // reads it from /ops/dev/latest-otp instead). Non-OTP bodies (status emails) are not secrets.
  const includeBody = row.body !== null && row.kind !== 'otp';
  return {
    id: row.id,
    to: row.to_email,
    subject: row.subject,
    kind: row.kind,
    createdAt: row.created_at,
    ...(includeBody ? { body: row.body as string } : {}),
  };
}

/** Reject any ops request in production — these surfaces are dev-only (contract `x-env: dev-only`). */
function assertDevOnly(): void {
  if (config.isProduction) {
    throw ApiError.notFound('Not available in production');
  }
}

opsRouter.get('/ops/outbox', (req: Request, res) => {
  assertDevOnly();
  const messages = listOutbox(req.app.locals.db).map(toOutboxMessage);
  res.status(200).json(messages);
});

const latestOtpQuery = z.object({ email: z.string().email() }).strict();

// GET /ops/dev/latest-otp?email= → { code } — DEV-ONLY plaintext OTP for the SignIn hint. 404 in prod.
opsRouter.get('/ops/dev/latest-otp', validate({ query: latestOtpQuery }), (req: Request, res) => {
  assertDevOnly();
  const { email } = req.query as unknown as z.infer<typeof latestOtpQuery>;
  const row = latestOtpForEmail(req.app.locals.db, email);
  const match = row?.body ? /\b(\d{4,8})\b/.exec(row.body) : null;
  if (!match) {
    throw ApiError.notFound('No OTP found for that email');
  }
  res.status(200).json({ code: match[1] });
});

const redriveBody = z.object({ applicationId: z.string().min(1).optional() }).strict();

/**
 * POST /ops/dev/redrive-ai-scoring — DEV/OPS-ONLY (404 in production). Recovers FIT-v3 applications left
 * `failed` after a transient LLM-provider outage: resets them to `provisional` (clean attempt count) and
 * runs a sweep to re-score. Body `{ applicationId? }` — one row, or all `failed` rows when omitted. This
 * is the human escape hatch for the machine-terminal `failed` state; it is NOT part of the HR/candidate
 * API surface and never appears in the contract. Returns `{ reset, sweep: {attempted, completed, failed} }`.
 */
opsRouter.post(
  '/ops/dev/redrive-ai-scoring',
  validate({ body: redriveBody }),
  (req: Request, res, next) => {
    assertDevOnly();
    const { applicationId } = req.body as z.infer<typeof redriveBody>;
    redriveFailedApplications(req.app.locals.db, applicationId)
      .then((result) => res.status(200).json(result))
      .catch(next);
  },
);
