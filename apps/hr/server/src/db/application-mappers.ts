/**
 * applications row ↔ contract mapper. The DB stores the immutable snapshot JSON blobs
 * (`profile_snapshot_json`, `fit_breakdown_json`) and enum CODE values; the contract `Application`
 * carries parsed objects + camelCase keys. This is the single translation layer — services return
 * the contract shape, never the raw row. The UI renders the stored `fit` verbatim (invariant #3).
 *
 * Optional fields are spread conditionally (`...(x ? {k} : {})`) rather than set to `undefined`
 * (server runs with `exactOptionalPropertyTypes` — an absent optional and one `undefined` differ).
 */
import type {
  Application,
  ApplicationWithCandidate,
  ApplicationStatus,
  PipelineStage,
  FitBreakdown,
  CandidateProfile,
  CustomAnswer,
} from '@artpark/shared-types';
import type { ApplicationRow } from '../repositories/applications.repo.js';
import type { CandidateRow } from '../repositories/candidates.repo.js';
import { rowToCandidateSummary } from './candidate-mappers.js';

/** Map a stored applications row to the contract `Application` shape. */
export function rowToApplication(row: ApplicationRow): Application {
  const fit = JSON.parse(row.fit_breakdown_json) as FitBreakdown;
  const profileSnapshot = JSON.parse(row.profile_snapshot_json) as CandidateProfile;
  const customAnswers =
    row.custom_answers_json && row.custom_answers_json !== ''
      ? (JSON.parse(row.custom_answers_json) as CustomAnswer[])
      : undefined;
  return {
    id: row.id,
    roleId: row.role_id,
    candidateId: row.candidate_id,
    status: row.status as ApplicationStatus,
    scoringStatus: row.scoring_status,
    stage: row.stage as PipelineStage,
    fit,
    scoringVersion: row.scoring_version,
    profileSnapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.why_message ? { whyMessage: row.why_message } : {}),
    ...(customAnswers !== undefined ? { customAnswers } : {}),
  };
}

/**
 * Map an application row + its candidate row to `ApplicationWithCandidate` (the HR list/modal shape):
 * the full `Application` plus the redacted `CandidateSummary`. The summary is the ONLY candidate data
 * HR sees in the list; private CTC stays on `profileSnapshot`. `candidate` is optional in the
 * contract, so a missing candidate row (should not happen — FK-backed) simply omits it.
 */
export function rowToApplicationWithCandidate(
  row: ApplicationRow,
  candidateRow: CandidateRow | undefined,
): ApplicationWithCandidate {
  const base = rowToApplication(row);
  return {
    ...base,
    ...(candidateRow ? { candidate: rowToCandidateSummary(candidateRow) } : {}),
  };
}
