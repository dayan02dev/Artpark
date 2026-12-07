/**
 * Internal staff comments on a candidate (contract 1.14.0) — the HR "feedback" feature. Staff post
 * free-text notes on a candidate's profile, shown in the CandidateModal. Scoped to the CANDIDATE (not
 * an application), so a comment follows the person across every role they apply to.
 *
 * NO SQL here (comments.repo owns it) and NO HTTP wiring (routes handle status/validation). hide-from
 * is enforced on EVERY path (invariant #6): a candidate hidden from the caller's org resolves to 404,
 * never confirming existence — via `findVisibleCandidateForOrg`, which (unlike the pool read) does NOT
 * exclude import-scoped cohort candidates, since those are exactly the Applications-tab applicants HR
 * comments on. The author display is denormalized from the staff `users` row at write time. Delete is
 * AUTHOR-ONLY (403 otherwise) + a hard delete. Every write is audited (invariant #7).
 */
import type { CandidateComment, InterviewRatings } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import type { Principal } from '../auth/principal.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { findVisibleCandidateForOrg } from '../repositories/candidates.repo.js';
import { findUserById } from '../repositories/users.repo.js';
import {
  insertComment,
  listCommentsForCandidate,
  findCommentById,
  deleteCommentById,
  type CommentRow,
} from '../repositories/comments.repo.js';

/** Two-letter fallback initials from a display name (mirrors the UI fallback). */
function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '';
  return (first + last).toUpperCase() || '??';
}

/**
 * Resolve the reader's org for the hide-from filter. A staff user always has an org in v1 (seeded);
 * default to a sentinel that matches nothing so a mis-seeded null org can't silently disable the
 * filter (invariant #6 fails closed) — identical to the pool/suggested-matches paths.
 */
function readerOrg(db: Db, actorUserId: string): string {
  const user = findUserById(db, actorUserId);
  return user?.org ?? '__no_org__';
}

/** Assert the candidate exists and is visible to the caller's org, else 404 (never confirm existence). */
function assertVisibleCandidate(db: Db, actorUserId: string, candidateId: string): void {
  const org = readerOrg(db, actorUserId);
  const row = findVisibleCandidateForOrg(db, candidateId, org);
  if (!row) throw ApiError.notFound('Candidate not found');
}

/** The five 1–5 interview parameters (contract InterviewRatings). */
const RATING_KEYS = ['roleFit', 'skills', 'communication', 'collaboration', 'motivation'] as const;

/**
 * Validate a submitted interview scorecard: every one of the five parameters must be an integer 1–5.
 * Returns the normalized ratings, or throws a 400 for a missing/out-of-range/non-integer score.
 */
function validateRatings(input: unknown): InterviewRatings {
  if (typeof input !== 'object' || input === null) {
    throw ApiError.validation('Interview ratings must be an object with all five scores.');
  }
  const obj = input as Record<string, unknown>;
  const out = {} as InterviewRatings;
  for (const key of RATING_KEYS) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) {
      throw ApiError.validation(`Rating "${key}" must be an integer from 1 to 5.`);
    }
    out[key] = v;
  }
  return out;
}

/** Parse a stored ratings_json blob back to InterviewRatings, or null when absent/corrupt. */
function parseRatings(json: string | null): InterviewRatings | null {
  if (!json) return null;
  try {
    return validateRatings(JSON.parse(json));
  } catch {
    return null; // a corrupt legacy blob degrades to "no scorecard" rather than erroring the read
  }
}

/** Map a stored row to the contract shape, stamping `canDelete` for the CALLING principal. */
function rowToComment(row: CommentRow, callerUserId: string): CandidateComment {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    authorId: row.author_user_id,
    authorName: row.author_name,
    authorInitials: row.author_initials,
    authorColor: row.author_color,
    body: row.body,
    ratings: parseRatings(row.ratings_json),
    createdAt: row.created_at,
    canDelete: row.author_user_id === callerUserId,
  };
}

/** List a candidate's staff comments, newest first. hide-from enforced. */
export function listCandidateComments(
  db: Db,
  actor: Principal,
  candidateId: string,
): CandidateComment[] {
  const callerUserId = actor.userId!;
  assertVisibleCandidate(db, callerUserId, candidateId);
  return listCommentsForCandidate(db, candidateId).map((r) => rowToComment(r, callerUserId));
}

/**
 * Post a staff comment, optionally with an interview scorecard. The author is the authenticated
 * principal (never the request body). When `ratings` is present it is validated (all five 1–5) and
 * stored alongside the note; otherwise it's a plain text note. The shortlisted-gate is enforced in the
 * UI — the endpoint stays candidate-scoped so notes persist across every role.
 */
export function createCandidateComment(
  db: Db,
  actor: Principal,
  candidateId: string,
  body: string,
  ratings?: unknown,
): CandidateComment {
  const callerUserId = actor.userId!;
  assertVisibleCandidate(db, callerUserId, candidateId);

  const author = findUserById(db, callerUserId);
  // A valid staff principal always has a users row; if it somehow doesn't, we can't attribute → 403.
  if (!author) throw ApiError.forbidden('Unknown staff author');

  const validRatings = ratings === undefined || ratings === null ? null : validateRatings(ratings);

  const authorName = author.name;
  const authorInitials = author.avatar_initials ?? initialsFrom(authorName);

  const row = insertComment(db, {
    candidateId,
    authorUserId: callerUserId,
    authorName,
    authorInitials,
    authorColor: author.avatar_color ?? null,
    body,
    ratingsJson: validRatings ? JSON.stringify(validRatings) : null,
  });

  writeAudit(db, {
    actorId: callerUserId,
    persona: actor.persona,
    action: 'candidate.comment_created',
    entityType: 'candidate',
    entityId: candidateId,
    payload: { commentId: row.id, length: body.length, hasRatings: validRatings !== null },
  });

  return rowToComment(row, callerUserId);
}

/** Delete a staff comment. AUTHOR-ONLY (403 for anyone else); unknown id → 404. Audited. */
export function deleteCandidateComment(
  db: Db,
  actor: Principal,
  candidateId: string,
  commentId: string,
): void {
  const callerUserId = actor.userId!;
  assertVisibleCandidate(db, callerUserId, candidateId);

  const row = findCommentById(db, candidateId, commentId);
  if (!row) throw ApiError.notFound('Comment not found');
  if (row.author_user_id !== callerUserId) {
    throw ApiError.forbidden('Only the author can delete this comment');
  }

  deleteCommentById(db, commentId);

  writeAudit(db, {
    actorId: callerUserId,
    persona: actor.persona,
    action: 'candidate.comment_deleted',
    entityType: 'candidate',
    entityId: candidateId,
    payload: { commentId },
  });
}
