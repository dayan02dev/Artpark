-- 011_candidate_comments.sql — internal staff comments on a candidate (contract 1.14.0).
--
-- HR-side "feedback" feature: staff leave free-text comments on a candidate's profile, shown in the
-- CandidateModal. Scoped to the CANDIDATE (not a single application), so a comment about a person
-- persists across every role they apply to. INTERNAL ONLY — never surfaced to the candidate, never
-- emailed (unlike the audited application-decision note, these carry no candidate-facing effect).
--
-- The author fields (name/initials/colour) are DENORMALIZED at write time from the staff `users` row
-- so the display never changes retroactively and reads never need a join. `author_user_id` keeps the
-- FK for author-only delete + audit. Deletes are hard deletes (audited), author-only (enforced in the
-- service). Parameterized SQL only, in the repository (invariant #10).
CREATE TABLE candidate_comments (
  id               TEXT PRIMARY KEY,
  candidate_id     TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  author_user_id   TEXT NOT NULL REFERENCES users(id),
  author_name      TEXT NOT NULL,   -- denormalized staff display name at write time
  author_initials  TEXT NOT NULL,   -- avatar initials at write time
  author_color     TEXT,            -- avatar colour, when the user has one
  body             TEXT NOT NULL,
  created_at       TEXT NOT NULL
);

-- Every list read is "all comments for one candidate, newest first" → index the candidate + time.
CREATE INDEX idx_candidate_comments_candidate ON candidate_comments (candidate_id, created_at DESC);
