/**
 * Email templates (3.A.1) — the ONE place every automated candidate email's subject + body is
 * authored. Each template is a pure function of its parameters returning `{ subject, body }`; the
 * notification bus renders one of these and hands it to the mailer. Centralizing the copy removes the
 * duplication that lived inline in the applications service (the two `application_confirm` variants,
 * the two decision variants) and gives the ops runbook a single file to review before a copy change.
 *
 * HARD RULE: a body carries NO secrets — no CTC, no FIT internals, no OTP (OTP copy lives with auth),
 * nothing beyond the role title and friendly next-steps. The outbox is a dev/demo inbox; treat every
 * body as candidate-visible.
 */

export interface RenderedEmail {
  subject: string;
  body: string;
}

/**
 * Candidate emails present the TIR COMPANY as the employer (ARTPARK is the hiring platform). When a
 * role carries a TIR entity (e.g. "Natheon"), the company leads the copy — "… at Natheon", "the Natheon
 * team" — and ARTPARK is named as the platform it was applied through. With no entity (a plain ARTPARK
 * role) it falls back to ARTPARK as the employer.
 */
function companyName(tirEntity?: string | null): string {
  return tirEntity ? tirEntity : 'ARTPARK';
}
function teamName(tirEntity?: string | null): string {
  return tirEntity ? `the ${tirEntity} team` : 'the ARTPARK team';
}
/** The "via ARTPARK" trailer — present only for a TIR company (a plain ARTPARK role needs no trailer). */
function viaArtpark(tirEntity?: string | null): string {
  return tirEntity ? ' via the ARTPARK platform' : '';
}

/** Confirmation for an application (CS3.5: applying always uses the caller's live profile, so this
 *  is now the single application-confirmation email; a real FIT was computed). */
export function applicationConfirmProfileApply(
  roleTitle: string,
  tirEntity?: string | null,
): RenderedEmail {
  const company = companyName(tirEntity);
  return {
    subject: `We've received your application to ${company}`,
    body: `Thanks for applying to the ${roleTitle} role at ${company}${viaArtpark(tirEntity)}. ${teamName(tirEntity)} will review your application and be in touch about next steps.`,
  };
}

/** HR shortlisted the candidate for a role. */
export function applicationShortlisted(
  roleTitle: string,
  tirEntity?: string | null,
): RenderedEmail {
  const company = companyName(tirEntity);
  return {
    subject: `You've been shortlisted — ${roleTitle} at ${company}`,
    body: `Good news — ${teamName(tirEntity)} has shortlisted your application for the ${roleTitle} role at ${company}. We'll reach out with next steps.`,
  };
}

/** HR rejected the candidate for a role (kind: `rejection`). */
export function applicationRejected(roleTitle: string, tirEntity?: string | null): RenderedEmail {
  const company = companyName(tirEntity);
  return {
    subject: `An update on your ${roleTitle} application`,
    body: `Thank you for applying to the ${roleTitle} role at ${company}${viaArtpark(tirEntity)}. After review, ${teamName(tirEntity)} won't be moving forward this time, but we'd welcome future applications.`,
  };
}

/** HR hired the candidate for a role (kind: `hired`, CS2.1). The terminal, celebratory email. */
export function applicationHired(roleTitle: string, tirEntity?: string | null): RenderedEmail {
  const company = companyName(tirEntity);
  return {
    subject: `Congratulations — you've been selected for ${roleTitle} at ${company}`,
    body: `Wonderful news — ${teamName(tirEntity)} has selected you for the ${roleTitle} role at ${company}. Someone will be in touch shortly with the details and next steps. Welcome aboard!`,
  };
}

/**
 * INTERNAL — to the TIR/hiring manager who owns the role, when a new candidate applies (point 4). Not a
 * candidate email: no candidate PII beyond a first name, and a pointer to review them in the portal.
 */
export function applicationReceivedForOwner(
  roleTitle: string,
  candidateName?: string | null,
): RenderedEmail {
  const who = candidateName ? candidateName : 'A new candidate';
  return {
    subject: `New applicant for ${roleTitle}`,
    body: `${who} just applied to ${roleTitle}. Open the ARTPARK hiring portal to review their profile, FIT score and résumé.`,
  };
}

// ───────────── finance-workflow STAFF notifications (FIN.5 → rerouted in CS3.4) ─────────────
// These go to STAFF (hiring manager / HR / finance), not candidates. They carry the role title + the
// band (internal comp context appropriate for staff), and NO candidate data. CS3 routing:
//   • submit  → finance.
//   • approve → HM (the submitter, FYI) AND HR (act: edit/publish).
//   • return  → HM only (the ball is in their court).
//   • band-change revert → finance (a role is back in the queue) + HR conditionally (unless HR made
//     the change — don't email someone about their own action).

/** To finance: a role has been submitted (or auto-resubmitted) and awaits approval. */
export function roleSubmittedForApproval(roleTitle: string, bandLabel: string): RenderedEmail {
  return {
    subject: `Approval needed: ${roleTitle}`,
    body: `${roleTitle} has been submitted for finance approval with a proposed band of ${bandLabel}. Review it in the finance portal to approve or return it.`,
  };
}

/** To HR: finance approved the role — HR now owns the JD edits + publishing. */
export function roleApprovedForHr(roleTitle: string, bandLabel: string): RenderedEmail {
  return {
    subject: `Ready to publish: ${roleTitle}`,
    body: `Finance approved ${roleTitle} at a band of ${bandLabel}. You can now edit the JD/requirements as needed and publish it to the careers site.`,
  };
}

/** To the hiring manager (submitter): finance approved your role — HR takes it from here. */
export function roleApprovedForHm(roleTitle: string, bandLabel: string): RenderedEmail {
  return {
    subject: `Approved: ${roleTitle}`,
    body: `Good news — finance approved ${roleTitle} at a band of ${bandLabel}. HR will finalise the JD and publish it.`,
  };
}

/** To the hiring manager (submitter): finance returned the role with comments (the reason). */
export function roleReturned(roleTitle: string, comments: string): RenderedEmail {
  return {
    subject: `Changes requested: ${roleTitle}`,
    body: `Finance returned ${roleTitle} for changes. Comments: “${comments}”. Update the role and resubmit it for approval.`,
  };
}

/** To finance/HR: an approved role's band changed, so it needs re-approval. */
export function roleReapprovalNeeded(roleTitle: string, bandLabel: string): RenderedEmail {
  return {
    subject: `Re-approval needed: ${roleTitle}`,
    body: `The compensation band on ${roleTitle} changed to ${bandLabel}, so it has returned to finance for re-approval before it can be (re)published.`,
  };
}
