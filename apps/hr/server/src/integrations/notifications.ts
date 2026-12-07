/**
 * Notification event bus (3.A.1) — the decoupling seam between "a domain thing happened" and "an
 * automated candidate email is rendered + recorded". Services no longer author copy or call the mailer
 * inline; they `emitNotification(db, event)` and a single registered handler renders the right template
 * (email-templates.ts) and delivers it via the mailer (→ dev outbox).
 *
 * Design choices (deliberate for v1):
 *   • SYNCHRONOUS. The handler runs inline on emit, so the outbox row is written in the SAME request/
 *     transaction as the state change that triggered it — no lost mail on crash, no async race, and the
 *     existing tests that assert an outbox row right after the API call keep working.
 *   • The bus does NOT dedup. Exactly-once (invariant #9) stays where it belongs: the CALLER decides
 *     whether to emit — `decideApplication` emits only on a real status transition. The bus is a
 *     delivery mechanism, not an idempotency layer.
 *   • Every event carries the candidate's target email + the role title (already resolved by the
 *     caller), so the handler needs no DB reads to render — it only WRITES the outbox row. An event
 *     with no `to` email is a no-op (a candidate with no email on file simply gets no mail).
 *
 * Swapping the mock mailer for a real provider, or adding an async queue later, is a change to the
 * handler only — callers keep emitting the same typed events.
 */
import type { Db } from '../db/index.js';
import { sendMail } from './mailer.js';
import {
  applicationConfirmProfileApply,
  applicationShortlisted,
  applicationRejected,
  applicationHired,
  applicationReceivedForOwner,
  type RenderedEmail,
} from './email-templates.js';

/**
 * The domain notifications that produce an email. Most go to the CANDIDATE; `application.received` goes
 * to the role's OWNER (the TIR/HM). Extend additively as the funnel grows.
 */
export type NotificationEvent =
  | { type: 'application.confirmed' }
  | { type: 'application.shortlisted' }
  | { type: 'application.rejected' }
  | { type: 'application.hired' }
  | { type: 'application.received' }; // internal → the role owner (TIR), on a new apply (point 4)

/** Everything the handler needs to render + deliver, resolved by the caller (no DB reads on render). */
export interface NotificationContext {
  /** Recipient email; when absent the notification is silently dropped (no mail to send). */
  to: string | null | undefined;
  roleTitle: string;
  applicationId: string;
  /**
   * When true, this candidate has OPTED OUT of platform email (e.g. a Google-Form import who never
   * gave platform consent). The bus sends NOTHING — no confirmation, no status, no decision email —
   * even if `to` is set. Enforced here so a single missed check can't email someone who didn't sign
   * up. HR can still contact them manually. (Only applies to CANDIDATE events, never to the internal
   * `application.received` email, which goes to the TIR owner.)
   */
  notificationsOptOut?: boolean | undefined;
  /**
   * The role's TIR/project entity (point 5). When present, candidate copy reads "… with {entity} at
   * ARTPARK" / "the {entity} team"; absent → plain "ARTPARK".
   */
  tirEntity?: string | null | undefined;
  /** Candidate display name — used only by the internal `application.received` email to the owner. */
  candidateName?: string | null | undefined;
}

/** Map an event to the mailer `kind` (the outbox `kind` column enum). */
function outboxKindFor(
  event: NotificationEvent,
): 'application_confirm' | 'shortlisted' | 'rejection' | 'hired' | 'application_received' {
  switch (event.type) {
    case 'application.confirmed':
      return 'application_confirm';
    case 'application.shortlisted':
      return 'shortlisted';
    case 'application.rejected':
      return 'rejection';
    case 'application.hired':
      return 'hired';
    case 'application.received':
      return 'application_received';
  }
}

/** Render the copy for an event from the centralized templates. */
function renderFor(event: NotificationEvent, ctx: NotificationContext): RenderedEmail {
  switch (event.type) {
    case 'application.confirmed':
      return applicationConfirmProfileApply(ctx.roleTitle, ctx.tirEntity);
    case 'application.shortlisted':
      return applicationShortlisted(ctx.roleTitle, ctx.tirEntity);
    case 'application.rejected':
      return applicationRejected(ctx.roleTitle, ctx.tirEntity);
    case 'application.hired':
      return applicationHired(ctx.roleTitle, ctx.tirEntity);
    case 'application.received':
      return applicationReceivedForOwner(ctx.roleTitle, ctx.candidateName);
  }
}

/**
 * A notification handler: given the event + its context, deliver the email. The default handler renders
 * a template and writes the outbox row; tests can substitute a spy via `setNotificationHandler`.
 */
export type NotificationHandler = (
  db: Db,
  event: NotificationEvent,
  ctx: NotificationContext,
) => void;

/** The default handler: render the template + record the outbox row (a no-op when there's no `to`). */
export const defaultNotificationHandler: NotificationHandler = (db, event, ctx) => {
  // The candidate opt-out suppresses CANDIDATE mail only — never the internal "new applicant" email to
  // the TIR owner (that's an internal notification, not mail to the candidate).
  if (ctx.notificationsOptOut && event.type !== 'application.received') return;
  if (!ctx.to) return; // no email on file → nothing to send (not an error)
  const copy = renderFor(event, ctx);
  sendMail(db, {
    to: ctx.to,
    subject: copy.subject,
    body: copy.body,
    kind: outboxKindFor(event),
    relatedApplicationId: ctx.applicationId,
  });
};

let handler: NotificationHandler = defaultNotificationHandler;

/**
 * Emit a domain notification. Runs the registered handler synchronously. Returns nothing — a
 * notification never blocks or fails the state change that caused it (a missing email is not an error);
 * the handler is total.
 */
export function emitNotification(db: Db, event: NotificationEvent, ctx: NotificationContext): void {
  handler(db, event, ctx);
}

/** Override the handler (tests: spy on emitted notifications). Returns a restore function. */
export function setNotificationHandler(next: NotificationHandler): () => void {
  const prev = handler;
  handler = next;
  return () => {
    handler = prev;
  };
}
