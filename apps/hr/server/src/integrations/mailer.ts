/**
 * Mailer. Every outbound email is ALWAYS recorded in the `outbox` table (the dev/demo inbox, surfaced
 * at GET /ops/outbox) — the durable, transactional source of truth that keeps OTP codes and status
 * emails inspectable and every existing test green. When real SMTP is configured (config.SMTP.enabled),
 * the message is ADDITIONALLY delivered for real, fire-and-forget, via the `smtp` adapter — the seam
 * this doc-comment always anticipated. Callers are unchanged; delivery is best-effort and never blocks
 * or throws (a failed send is logged, the outbox row still stands).
 */
import type { Db } from '../db/index.js';
import { insertOutbox, type OutboxKind } from '../repositories/outbox.repo.js';
import { deliverSmtp } from './smtp.js';

export interface OutgoingMail {
  to: string;
  subject: string;
  body: string;
  kind: OutboxKind;
  relatedApplicationId?: string;
}

/**
 * "Send" an email: record it in the outbox (always) and, when SMTP is enabled, deliver it for real in
 * the background. Returns the outbox message id. The real send is fire-and-forget — `void`-ed so a
 * slow/failed Gmail handoff never blocks the caller's request or transaction (deliverSmtp never throws).
 */
export function sendMail(db: Db, mail: OutgoingMail): string {
  const id = insertOutbox(db, {
    toEmail: mail.to,
    subject: mail.subject,
    body: mail.body,
    kind: mail.kind,
    ...(mail.relatedApplicationId ? { relatedApplicationId: mail.relatedApplicationId } : {}),
  });
  void deliverSmtp({ to: mail.to, subject: mail.subject, body: mail.body });
  return id;
}
