/**
 * candidate_comments repository (contract 1.14.0). Internal staff comments on a candidate's profile.
 * Parameterized SQL only (invariant #10); domain rules (author-only delete, author resolution) live
 * in the service. Author fields are stored denormalized at write time — reads never join `users`.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

/** A candidate_comments row, verbatim. `ratings_json` is the InterviewRatings blob (null for a plain note). */
export interface CommentRow {
  id: string;
  candidate_id: string;
  author_user_id: string;
  author_name: string;
  author_initials: string;
  author_color: string | null;
  body: string;
  ratings_json: string | null;
  created_at: string;
}

/** Fields needed to insert a comment (author already resolved from the staff user). */
export interface CommentWriteFields {
  candidateId: string;
  authorUserId: string;
  authorName: string;
  authorInitials: string;
  authorColor: string | null;
  body: string;
  /** Serialized InterviewRatings, or null for a plain text note. */
  ratingsJson: string | null;
}

/** Insert a comment; returns the stored row. */
export function insertComment(db: Db, fields: CommentWriteFields): CommentRow {
  const id = newId('cmt');
  const now = nowIso();
  db.prepare(
    `INSERT INTO candidate_comments
       (id, candidate_id, author_user_id, author_name, author_initials, author_color, body, ratings_json, created_at)
     VALUES (@id, @candidate_id, @author_user_id, @author_name, @author_initials, @author_color, @body, @ratings_json, @created_at)`,
  ).run({
    id,
    candidate_id: fields.candidateId,
    author_user_id: fields.authorUserId,
    author_name: fields.authorName,
    author_initials: fields.authorInitials,
    author_color: fields.authorColor,
    body: fields.body,
    ratings_json: fields.ratingsJson,
    created_at: now,
  });
  return db.prepare(`SELECT * FROM candidate_comments WHERE id = ?`).get(id) as CommentRow;
}

/** All comments for a candidate, newest first. */
export function listCommentsForCandidate(db: Db, candidateId: string): CommentRow[] {
  return db
    .prepare(
      `SELECT * FROM candidate_comments
       WHERE candidate_id = ?
       ORDER BY created_at DESC, id DESC`,
    )
    .all(candidateId) as CommentRow[];
}

/** One comment by id (scoped to a candidate so a mismatched pair is a clean miss). */
export function findCommentById(
  db: Db,
  candidateId: string,
  commentId: string,
): CommentRow | undefined {
  return db
    .prepare(`SELECT * FROM candidate_comments WHERE id = ? AND candidate_id = ?`)
    .get(commentId, candidateId) as CommentRow | undefined;
}

/** Hard-delete a comment by id. Returns true when a row was removed. */
export function deleteCommentById(db: Db, commentId: string): boolean {
  const info = db.prepare(`DELETE FROM candidate_comments WHERE id = ?`).run(commentId);
  return info.changes > 0;
}
