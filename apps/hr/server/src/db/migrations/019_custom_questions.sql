-- 019_custom_questions (contract 1.26.0) — TIR-authored custom application questions + candidate answers.
--
-- `roles.custom_questions_json`        — a nullable TEXT JSON array of CustomQuestion
--                                        ({id,label,type,required,options?}). Same pattern as jd_json.
-- `applications.custom_answers_json`   — a nullable TEXT JSON array of CustomAnswer snapshotted at apply
--                                        time ({questionId,label,type,answer}). Null for roles with no
--                                        questions, or applications made before this feature.
--
-- Both are nullable ADD COLUMN → no table rebuild in SQLite.

ALTER TABLE roles ADD COLUMN custom_questions_json TEXT;
ALTER TABLE applications ADD COLUMN custom_answers_json TEXT;
