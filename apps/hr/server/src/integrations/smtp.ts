/**
 * Real SMTP delivery (Gmail App Password) — the provider adapter the mock mailer's doc-comment always
 * anticipated. This module is OPTIONAL and fallback-safe: when `config.SMTP.enabled` is false (no
 * SMTP_USER/SMTP_PASS), `deliverSmtp` is a no-op and the app behaves exactly as before (outbox-only).
 *
 * Design:
 *   • The `sendMail` seam still writes the durable outbox row synchronously. This module is called
 *     AFTER that, fire-and-forget, so a slow (~1–2s) or failing Gmail send never blocks the HTTP
 *     request, never breaks a transaction, and never throws into a caller (invariant: a missing/failed
 *     email is not an error — the outbox row is the source of truth).
 *   • The transporter is a lazy singleton (one pooled connection), built on first real send.
 *   • Nothing here is imported by tests' hot paths; `config.SMTP.enabled` is false under NODE_ENV=test
 *     (no creds), so the suite keeps using the outbox with zero network.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';
import { logError, logInfo } from '../logger.js';

let transporter: Transporter | null = null;

/** Build (once) the pooled Gmail transporter. Only called when `config.SMTP.enabled` is true. */
function getTransporter(): Transporter {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: config.SMTP.host,
    port: config.SMTP.port,
    secure: config.SMTP.port === 465, // 465 = implicit TLS (Gmail); 587 = STARTTLS
    auth: { user: config.SMTP.user, pass: config.SMTP.pass },
    pool: true,
  });
  return transporter;
}

export interface SmtpMail {
  to: string;
  subject: string;
  body: string;
}

/**
 * Deliver one email over real SMTP, fire-and-forget. Resolves to `false` (never throws) when SMTP is
 * disabled or the send fails; `true` on a successful handoff to Gmail. Callers may ignore the result.
 */
export async function deliverSmtp(mail: SmtpMail): Promise<boolean> {
  if (!config.SMTP.enabled) return false;
  try {
    await getTransporter().sendMail({
      from: config.SMTP.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.body,
    });
    logInfo(`[smtp] delivered "${mail.subject}" to ${mail.to}`);
    return true;
  } catch (err) {
    // Never propagate: the outbox row already recorded the message; delivery is best-effort.
    logError(`[smtp] delivery failed for ${mail.to}`, err);
    return false;
  }
}
