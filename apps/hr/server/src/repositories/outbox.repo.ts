/**
 * outbox repository — the dev mock-mailer sink. Parameterized SQL only (invariant #10). The row's
 * `to_email` maps to the contract's `OutboxMessage.to`.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

export type OutboxKind =
  | 'otp'
  | 'application_confirm'
  | 'shortlisted'
  | 'rejection'
  | 'hired'
  // finance workflow (FIN.5) — staff notifications
  | 'role_submitted' // to finance: a role awaits approval
  | 'role_approved' // to HR: your role was approved
  | 'role_returned' // to HR: your role was returned with comments
  // TIR workflow (point 4) — internal notification to the role owner
  | 'application_received'; // to the TIR/HM owner: a new candidate applied to their role

export interface OutboxRow {
  id: string;
  to_email: string;
  subject: string;
  body: string | null;
  kind: OutboxKind;
  related_application_id: string | null;
  created_at: string;
}

/** Insert an outbox message. Returns the new id. */
export function insertOutbox(
  db: Db,
  params: {
    toEmail: string;
    subject: string;
    body?: string;
    kind: OutboxKind;
    relatedApplicationId?: string;
  },
): string {
  const id = newId('mail');
  db.prepare(
    `INSERT INTO outbox (id, to_email, subject, body, kind, related_application_id, created_at)
     VALUES (@id, @to_email, @subject, @body, @kind, @related_application_id, @created_at)`,
  ).run({
    id,
    to_email: params.toEmail,
    subject: params.subject,
    body: params.body ?? null,
    kind: params.kind,
    related_application_id: params.relatedApplicationId ?? null,
    created_at: nowIso(),
  });
  return id;
}

/** All outbox messages, newest first. */
export function listOutbox(db: Db): OutboxRow[] {
  return db.prepare(`SELECT * FROM outbox ORDER BY created_at DESC, id DESC`).all() as OutboxRow[];
}

/**
 * The most recent OTP message sent to `email` (case-insensitive), or undefined. Backs the DEV-ONLY
 * `/ops/dev/latest-otp` endpoint so the SignIn dev hint can surface the plaintext code WITHOUT
 * `/ops/outbox` leaking OTP bodies. Never call this from a production-reachable path.
 */
export function latestOtpForEmail(db: Db, email: string): OutboxRow | undefined {
  // Tie-break on rowid (monotonic insertion order) so two OTPs minted in the same millisecond still
  // resolve to the truly-latest one — created_at alone (ms precision) and the random-UUID id can't.
  return db
    .prepare(
      `SELECT * FROM outbox
       WHERE kind = 'otp' AND lower(to_email) = lower(@email)
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`,
    )
    .get({ email }) as OutboxRow | undefined;
}
