-- 004_role_skills (V3.1) — role skill lists for the FIT v3 skills dimension.
--
-- `required_skills_json` / `nice_to_have_skills_json` are nullable TEXT JSON arrays (same pattern as
-- `jd_json` / `salary_band_json`). Nullable ADD COLUMN needs no table rebuild in SQLite.

ALTER TABLE roles ADD COLUMN required_skills_json TEXT;
ALTER TABLE roles ADD COLUMN nice_to_have_skills_json TEXT;
