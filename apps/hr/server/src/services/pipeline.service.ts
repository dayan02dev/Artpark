/**
 * Pipeline orchestration (3.A.2) — the PipelineBoard read + the stage-move write. NO SQL here (repos
 * own it) and NO HTTP wiring (routes handle status/validation). Two HR operations:
 *
 *   • `getPipelineBoard`  — GET /roles/:id/pipeline: one column per v1 stage, each with its count and
 *                           the applications in it (ApplicationWithCandidate, fit-desc within a stage).
 *   • `movePipelineStage` — POST /applications/:id/pipeline: move an application to `toStage`, keeping
 *                           `status` in sync via the SHARED status machine (application-transitions.ts)
 *                           — the same one the decision endpoint uses, so status + stage always agree and
 *                           legality is enforced identically. A drag to `hired` sets status `hired` and
 *                           fires the hired email (CS2.1); an illegal move (e.g. rejected→hired) → 422.
 *                           The candidate email fires ONLY on a real status TRANSITION (invariant #9).
 *                           Reserved v1.1 stages → 422. Writes an `application.stage_moved` audit row.
 *
 * Stage and status are two views of one row; this service is the pipeline-side writer that keeps them
 * in sync (the decision endpoint is the other). Both share the exactly-once email rule + the same
 * legal-transition guard, so neither can produce a stage/status split.
 */
import type {
  Application,
  ApplicationStatus,
  ApplicationWithCandidate,
  CandidateProfile,
  PipelineBoard,
  PipelineColumn,
  PipelineStage,
} from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { type Principal, ownerScopeForPrincipal } from '../auth/principal.js';
import { writeAudit } from '../audit/audit-log.js';
import { emitNotification } from '../integrations/notifications.js';
import {
  assertLegalStatusTransition,
  STAGE_TO_STATUS,
  notifyEventForStatus,
} from './application-transitions.js';
import { getInterviewSettings } from './interview-settings.service.js';
import { rowToApplication, rowToApplicationWithCandidate } from '../db/application-mappers.js';
import { findRoleById } from '../repositories/roles.repo.js';
import {
  findApplicationById,
  listApplicationsByStageForRole,
  updateApplicationStatusStage,
} from '../repositories/applications.repo.js';
import { findCandidateById } from '../repositories/candidates.repo.js';

/** The v1 stages, in board order (interviewing sits between shortlisted and hired, 1.16.0). The
 *  remaining reserved v1.1 stages are rejected by a move (422). */
const V1_STAGES: readonly PipelineStage[] = [
  'applied',
  'shortlisted',
  'interviewing',
  'hired',
  'rejected',
];

/** Is `stage` one of the v1 stages the pipeline accepts a move to? (Reserved v1.1 stages → 422.) */
function isV1Stage(
  stage: string,
): stage is 'applied' | 'shortlisted' | 'interviewing' | 'hired' | 'rejected' {
  return stage in STAGE_TO_STATUS;
}

/**
 * The PipelineBoard for a role: one column per v1 stage (always present, even if empty) with its count
 * and its applications (ApplicationWithCandidate). 404 if the role is unknown. Applications in reserved
 * v1.1 stages (none in v1) are simply not surfaced by the v1 column set.
 */
export function getPipelineBoard(db: Db, principal: Principal, roleId: string): PipelineBoard {
  const role = findRoleById(db, roleId);
  if (!role) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only view the pipeline for a role they own (else 404).
  const ownerScope = ownerScopeForPrincipal(principal);
  if (ownerScope && role.created_by !== ownerScope) throw ApiError.notFound('Role not found');

  const byStage = listApplicationsByStageForRole(db, roleId);
  const columns: PipelineColumn[] = V1_STAGES.map((stage) => {
    const rows = byStage.get(stage) ?? [];
    const items: ApplicationWithCandidate[] = rows.map((row) =>
      rowToApplicationWithCandidate(row, findCandidateById(db, row.candidate_id)),
    );
    return { stage, count: items.length, items };
  });

  return { roleId, columns };
}

/**
 * Move an application to `toStage`. Rejects a reserved v1.1 stage with 422 and an ILLEGAL status
 * transition with 422 (via the shared machine — e.g. rejected→hired). Persists the stage + the bijected
 * status together (CS2.1: a drag to `hired` sets status `hired`). The candidate email fires ONLY on a
 * real status transition (invariant #9) — now including → hired. Writes an `application.stage_moved`
 * audit row on any real move. Returns the updated `Application`.
 */
export function movePipelineStage(
  db: Db,
  actor: Principal,
  applicationId: string,
  toStage: PipelineStage,
): Application {
  const row = findApplicationById(db, applicationId);
  if (!row) throw ApiError.notFound('Application not found');
  // TIR isolation: a TIR can only move an application in a pipeline they own (else 404).
  const ownerScope = ownerScopeForPrincipal(actor);
  if (ownerScope) {
    const role = findRoleById(db, row.role_id);
    if (!role || role.created_by !== ownerScope) throw ApiError.notFound('Application not found');
  }

  if (!isV1Stage(toStage)) {
    throw ApiError.unprocessable(
      `Stage "${toStage}" is reserved for v1.1 and cannot be set in v1`,
      'STAGE_NOT_SUPPORTED',
    );
  }

  const targetStatus = STAGE_TO_STATUS[toStage];
  const stageChanged = row.stage !== toStage;
  const fromStatus = row.status as ApplicationStatus;
  const statusChanged = fromStatus !== targetStatus;

  // A no-op move (same stage AND same status) changes nothing and must not re-send or re-audit.
  if (!stageChanged && !statusChanged) {
    return rowToApplication(row);
  }

  // Enforce the SAME status machine as the decision PATCH (shortlisted→hired legal; rejected/hired
  // terminal) — so a board drag to `hired` sets status `hired` and can't skip from `rejected`. Status
  // and stage move together (CS2.1) — no path where stage says hired but status doesn't.
  assertLegalStatusTransition(fromStatus, targetStatus);

  const updated = updateApplicationStatusStage(db, applicationId, targetStatus, toStage)!;

  // Email fires on a real STATUS transition (invariant #9) — including → hired now (CS2.1). A pure
  // stage move with no status change (none remain in v1) sends nothing.
  const notify = statusChanged ? notifyEventForStatus(targetStatus) : undefined;
  if (notify) {
    const roleRow = findRoleById(db, row.role_id);
    const candidateRow = findCandidateById(db, row.candidate_id);
    const optOut = candidateRow
      ? (JSON.parse(candidateRow.profile_json) as CandidateProfile).provenance
          ?.notificationsOptOut === true
      : false;
    emitNotification(
      db,
      { type: notify },
      {
        to: candidateRow?.email,
        roleTitle: roleRow?.title ?? 'a role',
        applicationId,
        tirEntity: roleRow?.tir_entity,
        notificationsOptOut: optOut,
      },
    );
  }

  writeAudit(db, {
    actorId: actor.userId ?? null,
    persona: actor.persona,
    action: 'application.stage_moved',
    entityType: 'application',
    entityId: applicationId,
    payload: { from: row.stage, to: toStage, status: targetStatus },
  });

  return rowToApplication(updated);
}

/** The result of inviting a candidate to interview: the updated application + the link to share. */
export interface InterviewInviteResult {
  application: Application;
  /** The org Calendly link to share, or null when none is configured yet. */
  schedulingUrl: string | null;
}

/**
 * Invite a SHORTLISTED application to interview (1.16.0). Moves the pipeline stage
 * `shortlisted → interviewing` — the HR-facing STATUS stays `shortlisted` (a stage progression, not a
 * new decision), so no candidate email fires in v1 (delivery is handled outside the system for now).
 * Requires the application to be `shortlisted` (422 otherwise). Idempotent: a re-invite on an
 * already-`interviewing` application is a no-op that still returns the link. Returns the updated
 * application + the org scheduling link so the UI can show a copy/open control. Writes an audit row.
 */
export function inviteToInterview(
  db: Db,
  actor: Principal,
  applicationId: string,
): InterviewInviteResult {
  const row = findApplicationById(db, applicationId);
  if (!row) throw ApiError.notFound('Application not found');
  // TIR isolation: a TIR can only invite a candidate who applied to a role they own (else 404).
  const ownerScope = ownerScopeForPrincipal(actor);
  if (ownerScope) {
    const role = findRoleById(db, row.role_id);
    if (!role || role.created_by !== ownerScope) throw ApiError.notFound('Application not found');
  }

  // Use the ACTING owner's scheduling link (HR → base; a TIR → their own), never a shared one.
  const settings = getInterviewSettings(db, ownerScope);
  const schedulingUrl = settings.schedulingUrl !== '' ? settings.schedulingUrl : null;

  // Already at the interview stage → idempotent no-op (still hand back the link).
  if (row.stage === 'interviewing') {
    return { application: rowToApplication(row), schedulingUrl };
  }

  // Only a shortlisted application can be sent to interview.
  if (row.status !== 'shortlisted') {
    throw ApiError.unprocessable(
      'Only a shortlisted candidate can be invited to interview',
      'NOT_SHORTLISTED',
    );
  }

  // Stage → interviewing; status stays shortlisted (STAGE_TO_STATUS['interviewing'] === 'shortlisted').
  const updated = updateApplicationStatusStage(db, applicationId, 'shortlisted', 'interviewing')!;

  writeAudit(db, {
    actorId: actor.userId ?? null,
    persona: actor.persona,
    action: 'application.interview_invited',
    entityType: 'application',
    entityId: applicationId,
    payload: { from: row.stage, to: 'interviewing', hasSchedulingUrl: schedulingUrl !== null },
  });

  return { application: rowToApplication(updated), schedulingUrl };
}
