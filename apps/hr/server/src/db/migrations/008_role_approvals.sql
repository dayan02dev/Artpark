-- 008_role_approvals (finance-approval workstream, FIN.2) — the per-ROUND approval ledger + the
-- material-fields snapshot that powers the re-approval guard.
--
-- Compensation governance must be RECONSTRUCTIBLE per round, not reverse-engineered from audit_log:
-- one role legitimately cycles through many rounds (submit → return → resubmit → approve → material
-- edit → resubmit …), and each round's proposed band, finance comments, and decision must survive.
-- So a role_approvals table with one row per round, never an overwritten sub-object.
--
-- Band separation (deliberate): the AUTHORITATIVE band lives on roles.salary_band_json (what finance
-- approved — this feeds the FIT salary dimension and is what HR/candidates effectively act on). The
-- PROPOSED band (what HR asked for) and the EDITED band (what finance changed it to, if anything) live
-- on the round. They are never conflated: approving copies the effective (edited ?? proposed) band up
-- to roles.salary_band_json.
--
-- Re-approval guard: at approval we snapshot a hash of the MATERIAL fields (title, job family/
-- sub-family, experience band, salary band, JD bullets) into roles.approved_material_hash AND the
-- round's material_hash. A later material edit recomputes the hash; if it differs, the role reverts to
-- 'submitted' (re-approval required) — a reliable comparison, not a guess.

-- ── roles: carry the material-hash snapshot taken at the last approval (nullable ADD COLUMN, no rebuild) ──
ALTER TABLE roles ADD COLUMN approved_material_hash TEXT;

-- ── role_approvals: one row per approval ROUND ──
CREATE TABLE role_approvals (
  id                 TEXT PRIMARY KEY,
  role_id            TEXT NOT NULL REFERENCES roles(id),
  round_number       INTEGER NOT NULL,               -- 1-based, monotonic per role
  -- submission (set when HR opens the round)
  submitted_by       TEXT,                            -- users.id (HR); NULL if system-opened on a material-edit revert
  submitted_at       TEXT NOT NULL,
  proposed_band_min  REAL,                            -- HR's proposed compensation band (LPA)
  proposed_band_max  REAL,
  submission_notes   TEXT,
  -- decision (set when finance decides; NULL while the round is pending)
  decided_by         TEXT,                            -- users.id (finance)
  decided_at         TEXT,
  decision           TEXT CHECK (decision IN ('approved','changes_requested')),
  finance_comments   TEXT,
  -- finance's edited band (only when finance changed the proposed band on approval); NULL otherwise
  edited_band_min    REAL,
  edited_band_max    REAL,
  -- the material-fields hash captured at approval (mirrors roles.approved_material_hash for this round)
  material_hash      TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (role_id, round_number)
);

-- The finance dashboard queries pending rounds (decision IS NULL) and recent decided rounds; index the
-- hot paths: the pending queue (by role) and the decided-history ordering.
CREATE INDEX idx_role_approvals_role     ON role_approvals (role_id, round_number);
CREATE INDEX idx_role_approvals_pending  ON role_approvals (decision, submitted_at);
CREATE INDEX idx_role_approvals_decided  ON role_approvals (decided_at);
