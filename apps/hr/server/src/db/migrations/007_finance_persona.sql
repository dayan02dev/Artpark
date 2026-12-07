-- 007_finance_persona (finance-approval workstream, contract 1.7.0) — allow the `finance` persona.
--
-- The `users.persona` CHECK predates the finance persona and would reject a seeded finance row.
-- SQLite can't ALTER a CHECK in place, so we rebuild `users` with the classic
-- new-table → copy → drop → rename pattern. No table references `users` by foreign key, so no FK
-- re-creation is needed; the rebuild is self-contained. Idempotent-by-migration (tracked in
-- schema_migrations). The candidate persona stays in the enum for parity with the contract even
-- though candidates live in their own table.

PRAGMA foreign_keys = OFF;

CREATE TABLE users_new (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  -- Add 'finance' (contract 1.7.0). hr + finance are login-enabled in v1; the three v1.1 staff
  -- personas remain allowed here so enabling them later stays additive.
  persona         TEXT NOT NULL CHECK (persona IN ('candidate','hr','finance','hiring_manager','interviewer','marketing')),
  password_hash   TEXT,
  org             TEXT,
  title           TEXT,
  avatar_initials TEXT,
  avatar_color    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
INSERT INTO users_new SELECT * FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

PRAGMA foreign_keys = ON;
