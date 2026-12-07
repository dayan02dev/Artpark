/**
 * Application status transitions (CS2.1) — the SINGLE source of truth for which status changes are
 * legal, shared by BOTH writers (the decision PATCH and the pipeline move) so status and stage can
 * never disagree and an illegal move (e.g. rejected → hired) is rejected the same way from either path.
 *
 * The v1 status machine (HR decisions; `new` is the create state, never HR-set):
 *   new/reviewed → reviewed | shortlisted | rejected
 *   shortlisted  → reviewed | rejected | hired
 *   rejected     → (terminal)
 *   hired        → (terminal)
 *
 * `hired` (CS2.1) is a real terminal status like `rejected`, reachable ONLY from `shortlisted`.
 */
import type { ApplicationStatus, PipelineStage } from '@artpark/shared-types';
import { ApiError } from '../http/errors.js';

/** Legal target statuses from each current status. Terminal states map to an empty set. */
const LEGAL_STATUS_TRANSITIONS: Readonly<Record<ApplicationStatus, readonly ApplicationStatus[]>> =
  {
    new: ['reviewed', 'shortlisted', 'rejected'],
    reviewed: ['reviewed', 'shortlisted', 'rejected'],
    shortlisted: ['reviewed', 'shortlisted', 'rejected', 'hired'],
    rejected: [],
    hired: [],
  };

/**
 * Assert that `from → to` is a legal status transition. A no-op (from === to) is always allowed (it's
 * an idempotent re-decide the callers already treat as a no-op). Throws 422 INVALID_STATUS_TRANSITION
 * for anything illegal (e.g. rejected → hired, new → hired).
 */
export function assertLegalStatusTransition(from: ApplicationStatus, to: ApplicationStatus): void {
  if (from === to) return;
  if (!LEGAL_STATUS_TRANSITIONS[from].includes(to)) {
    throw ApiError.unprocessable(
      `Cannot move an application from "${from}" to "${to}"`,
      'INVALID_STATUS_TRANSITION',
    );
  }
}

/**
 * The v1 status → stage bijection (the SAME mapping the decision + pipeline writers use). `new` and
 * `reviewed` both live in the `applied` stage; the three decisions and `hired` map 1:1 to their stage.
 */
export const STATUS_TO_STAGE: Readonly<Record<ApplicationStatus, PipelineStage>> = {
  new: 'applied',
  reviewed: 'applied',
  shortlisted: 'shortlisted',
  rejected: 'rejected',
  hired: 'hired',
};

/**
 * The v1 stage → status bijection (the pipeline writer's view). `applied` maps to `reviewed`.
 * `interviewing` (1.16.0) is a stage progression WITHIN `shortlisted` — it maps back to the
 * `shortlisted` status (no new HR decision status, no email), so status↔stage stay consistent.
 */
export const STAGE_TO_STATUS: Readonly<
  Record<'applied' | 'shortlisted' | 'interviewing' | 'hired' | 'rejected', ApplicationStatus>
> = {
  applied: 'reviewed',
  shortlisted: 'shortlisted',
  interviewing: 'shortlisted',
  hired: 'hired',
  rejected: 'rejected',
};

/** The candidate-email event for a status transition, if any (exactly-once fires on the real change). */
export function notifyEventForStatus(
  status: ApplicationStatus,
): 'application.shortlisted' | 'application.rejected' | 'application.hired' | undefined {
  switch (status) {
    case 'shortlisted':
      return 'application.shortlisted';
    case 'rejected':
      return 'application.rejected';
    case 'hired':
      return 'application.hired';
    default:
      return undefined;
  }
}
