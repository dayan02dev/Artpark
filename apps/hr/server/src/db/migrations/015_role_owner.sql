-- 015_role_owner.sql — role ownership + TIR entity, and the "application received" notification kind.
--
-- The TIR hiring model (operating guide): each role is created and owned by a TIR (a founder hiring for
-- their own project), and the platform must (a) notify that TIR when a candidate applies, and (b) show
-- the TIR's project/entity name on the role + in candidate emails. Neither needs a new table — two
-- nullable columns on `roles` carry it:
--   • created_by  → users.id of the TIR/HM who created the role (the person we notify on a new apply).
--   • tir_entity  → the project/entity display label (e.g. "BlueForge", "Natheon · CSF Diagnostics")
--                   shown on the public role card and threaded into candidate emails.
-- Both are NULLABLE and additive: existing roles keep working with NULL (owner unknown → no TIR
-- notification; entity absent → emails fall back to plain "ARTPARK").
--
-- Also extend the outbox `kind` CHECK with `application_received` (the internal email to the TIR when a
-- candidate applies). SQLite can't ALTER a CHECK in place, so `outbox` is rebuilt (new → copy → swap),
-- mirroring 009. Idempotent-by-migration (tracked in schema_migrations).

ALTER TABLE roles ADD COLUMN created_by TEXT;   -- users.id of the owning TIR / hiring manager (nullable)
ALTER TABLE roles ADD COLUMN tir_entity TEXT;   -- project/entity display label for the role (nullable)

PRAGMA foreign_keys = OFF;

CREATE TABLE outbox_new (
  id                     TEXT PRIMARY KEY,
  to_email               TEXT NOT NULL,
  subject                TEXT NOT NULL,
  body                   TEXT,
  kind                   TEXT NOT NULL
                           CHECK (kind IN (
                             'otp','application_confirm','shortlisted','rejection','hired',
                             'role_submitted','role_approved','role_returned',
                             'application_received'
                           )),
  related_application_id TEXT,
  created_at             TEXT NOT NULL
);
INSERT INTO outbox_new SELECT * FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_new RENAME TO outbox;

PRAGMA foreign_keys = ON;
