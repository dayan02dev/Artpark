-- 009_finance_outbox_kinds (FIN.5) — allow the finance-workflow notification kinds in the outbox.
--
-- The finance approval flow notifies STAFF (not candidates): finance on submission, HR on approve/
-- return. These are distinct outbox `kind`s so the dev outbox viewer can label them. SQLite can't
-- ALTER a CHECK in place, so we rebuild `outbox` (new-table → copy → drop → rename), extending the
-- kind CHECK. Idempotent-by-migration (tracked in schema_migrations).
--
--   • role_submitted → to finance: "A role is awaiting your approval"
--   • role_approved  → to HR:      "Your role was approved"
--   • role_returned  → to HR:      "Your role was returned with comments"

PRAGMA foreign_keys = OFF;

CREATE TABLE outbox_new (
  id                     TEXT PRIMARY KEY,
  to_email               TEXT NOT NULL,
  subject                TEXT NOT NULL,
  body                   TEXT,
  kind                   TEXT NOT NULL
                           CHECK (kind IN (
                             'otp','application_confirm','shortlisted','rejection','hired',
                             'role_submitted','role_approved','role_returned'
                           )),
  related_application_id TEXT,
  created_at             TEXT NOT NULL
);
INSERT INTO outbox_new SELECT * FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_new RENAME TO outbox;

PRAGMA foreign_keys = ON;
