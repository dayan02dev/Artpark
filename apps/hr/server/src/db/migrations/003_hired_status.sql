-- 003_hired_status (CS2.1) — add the `hired` terminal application status + hired email kind.
--
-- SQLite can't ALTER a CHECK constraint in place, so we rebuild the two affected tables with the
-- classic new-table → copy → drop → rename pattern (FKs are re-created; `applications.stage` already
-- allowed 'hired' since 001). Idempotent-by-migration: runs once, tracked in schema_migrations.
--
--   • applications.status CHECK: add 'hired' (new terminal status alongside 'rejected').
--   • outbox.kind      CHECK: add 'hired' (the exactly-once hired email).

PRAGMA foreign_keys = OFF;

-- ── applications: rebuild with 'hired' allowed in the status CHECK ──
CREATE TABLE applications_new (
  id                    TEXT PRIMARY KEY,
  role_id               TEXT NOT NULL REFERENCES roles(id),
  candidate_id          TEXT NOT NULL REFERENCES candidates(id),
  status                TEXT NOT NULL DEFAULT 'new'
                          CHECK (status IN ('new','reviewed','shortlisted','rejected','hired')),
  stage                 TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN
                          ('applied','requested','interviewing','feedback_pending','shortlisted','salary','offer','hired','rejected')),
  why_message           TEXT,
  profile_snapshot_json TEXT NOT NULL,
  fit_breakdown_json    TEXT NOT NULL,
  fit_score             INTEGER NOT NULL,
  scoring_version       TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  UNIQUE (candidate_id, role_id)
);
INSERT INTO applications_new SELECT * FROM applications;
DROP TABLE applications;
ALTER TABLE applications_new RENAME TO applications;

-- ── outbox: rebuild with 'hired' allowed in the kind CHECK ──
CREATE TABLE outbox_new (
  id                     TEXT PRIMARY KEY,
  to_email               TEXT NOT NULL,
  subject                TEXT NOT NULL,
  body                   TEXT,
  kind                   TEXT NOT NULL
                           CHECK (kind IN ('otp','application_confirm','shortlisted','rejection','hired')),
  related_application_id TEXT,
  created_at             TEXT NOT NULL
);
INSERT INTO outbox_new SELECT * FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_new RENAME TO outbox;

PRAGMA foreign_keys = ON;
