-- 012_comment_ratings.sql — optional interview scorecard on a staff comment (contract 1.15.0).
--
-- Extends candidate_comments (011) so a note can carry an interview SCORECARD: five 1–5 parameter
-- scores an interviewer records after a shortlisted candidate's interview (roleFit, skills,
-- communication, collaboration, motivation). Stored as a JSON blob (the InterviewRatings shape),
-- parsed by the repo; NULL for a plain text note. Additive — existing rows keep ratings_json = NULL.
-- The shortlisted-gate is enforced in the UI (the endpoint stays candidate-scoped); the score RANGE
-- (1–5 each) is validated in the service.
ALTER TABLE candidate_comments ADD COLUMN ratings_json TEXT;
