/**
 * role_approvals row ↔ contract mappers (FIN.2). The single translation layer between the DB row
 * (nullable REAL band columns, snake_case) and the contract shapes (`RoleApprovalRound`,
 * `RoleApprovalSummary`). Band pairs reassemble into `SalaryBand` objects only when BOTH bounds are
 * present. Optional fields are spread conditionally (server runs `exactOptionalPropertyTypes`).
 */
import type {
  ApprovalDecision,
  RoleApprovalRound,
  RoleApprovalSummary,
  SalaryBand,
} from '@artpark/shared-types';
import type { RoleApprovalRow } from '../repositories/role-approvals.repo.js';

/** Reassemble a `SalaryBand` from a min/max pair, or undefined when either bound is missing. */
function band(min: number | null, max: number | null): SalaryBand | undefined {
  if (min === null || max === null) return undefined;
  const label = `INR ${min}–${max} LPA`;
  return { min, max, label };
}

/** A round is `pending` until finance sets a decision. */
function roundStatus(row: RoleApprovalRow): 'pending' | 'decided' {
  return row.decision === null ? 'pending' : 'decided';
}

/** Full `RoleApprovalRound` from a row. */
export function rowToApprovalRound(row: RoleApprovalRow): RoleApprovalRound {
  const proposed = band(row.proposed_band_min, row.proposed_band_max);
  const edited = band(row.edited_band_min, row.edited_band_max);
  return {
    id: row.id,
    roleId: row.role_id,
    roundNumber: row.round_number,
    status: roundStatus(row),
    ...(row.submitted_by !== null ? { submittedBy: row.submitted_by } : {}),
    submittedAt: row.submitted_at,
    ...(proposed !== undefined ? { proposedBand: proposed } : {}),
    ...(row.submission_notes !== null ? { submissionNotes: row.submission_notes } : {}),
    ...(row.decision !== null ? { decision: row.decision as ApprovalDecision } : {}),
    ...(row.decided_by !== null ? { decidedBy: row.decided_by } : {}),
    ...(row.decided_at !== null ? { decidedAt: row.decided_at } : {}),
    ...(row.finance_comments !== null ? { financeComments: row.finance_comments } : {}),
    ...(edited !== undefined ? { editedBand: edited } : {}),
    ...(row.material_hash !== null ? { materialHash: row.material_hash } : {}),
  };
}

/** Compact `RoleApprovalSummary` (embedded on `Role.latestApproval`). */
export function rowToApprovalSummary(row: RoleApprovalRow): RoleApprovalSummary {
  return {
    roundNumber: row.round_number,
    status: roundStatus(row),
    ...(row.decision !== null ? { decision: row.decision as ApprovalDecision } : {}),
    ...(row.finance_comments !== null ? { financeComments: row.finance_comments } : {}),
    submittedAt: row.submitted_at,
    ...(row.decided_at !== null ? { decidedAt: row.decided_at } : {}),
  };
}
