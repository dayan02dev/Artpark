-- 013_org_settings.sql — a tiny key/value store for org-level settings (contract 1.16.0).
--
-- Backs the interview-scheduling settings (the Calendly `schedulingUrl` + an optional default
-- message) HR configures once and shares with shortlisted candidates. A generic key/value table so
-- future single-value org settings are additive (no new table each time). Values are JSON strings
-- parsed by the repo. v1 has exactly one row: key = 'interview'.
CREATE TABLE org_settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
