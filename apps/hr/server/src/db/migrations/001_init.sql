-- 001_init.sql — ARTPARK Talent & Hiring Engine · v1 schema (task 0.A.4)
--
-- Conventions (see docs/openapi.yaml + CLAUDE.md invariants):
--   * Enums are stored as the contract's CANONICAL CODE VALUES (e.g. work_mode 'on_site',
--     never the v8 display string 'On-site'). CHECK constraints pin the allowed code set,
--     INCLUDING the states reserved for v1.1 so those rows land additively without a migration.
--   * Timestamps are RFC3339 ISO-8601 UTC strings supplied by app code (nowIso()), NOT
--     SQLite CURRENT_TIMESTAMP (which omits the 'T'/'Z' and is non-portable to Postgres).
--   * JobFamily/SubFamily are frozen human-readable strings (plain TEXT, no enum CHECK — the
--     48-value set is validated in the service layer via the shared-types taxonomy, not in SQL).
--   * v1.1 tables (refresh_tokens/sessions, pipeline_events) are intentionally NOT created here;
--     they are additive later. v1 refresh is stateless JWT; time-to-hire derives from audit_log.

-- ── users ── staff accounts only. Candidates are NOT users (they authenticate via OTP).
CREATE TABLE users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  -- All 5 personas are allowed so enabling hiring_manager/interviewer/marketing in v1.1 is
  -- additive; only 'hr' + 'candidate' are login-enabled in v1 (gated in the auth service, 0.A.5).
  persona         TEXT NOT NULL CHECK (persona IN ('candidate','hr','hiring_manager','interviewer','marketing')),
  password_hash   TEXT,
  org             TEXT,
  title           TEXT,
  avatar_initials TEXT,
  avatar_color    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- ── candidates ── canonical profile lives in profile_json; only lookup/filter fields are
-- denormalized. hide_from is duplicated into candidate_hidden_orgs so invariant #6 (hide-from
-- enforced on EVERY candidate read) is a structural JOIN/NOT EXISTS, not a fragile JSON LIKE.
CREATE TABLE candidates (
  id                TEXT PRIMARY KEY,
  email             TEXT UNIQUE,                    -- nullable: a fresh draft may not have it yet
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live')),
  consent           INTEGER NOT NULL DEFAULT 0,     -- DPDP consent captured at profile creation
  search_status     TEXT CHECK (search_status IN ('active','open','exploring')),
  profile_version   INTEGER,                        -- stamped at go-live; increments on re-go-live
  profile_json      TEXT NOT NULL,                  -- the canonical CandidateProfile (source of truth)
  job_families_json TEXT NOT NULL DEFAULT '[]',     -- derived at go-live; denormalized for pool ?jobFamily=
  hide_from_json    TEXT NOT NULL DEFAULT '[]',     -- mirror of candidate_hidden_orgs, kept in sync
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- Structural hide-from (invariant #6). Every pool/search/suggested query filters via
--   NOT EXISTS (SELECT 1 FROM candidate_hidden_orgs h WHERE h.candidate_id = c.id AND h.org = :org)
CREATE TABLE candidate_hidden_orgs (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  org          TEXT NOT NULL,
  PRIMARY KEY (candidate_id, org)
);

-- ── roles ── applicationsCount/matchesCount are DERIVED on read (COUNT over applications /
-- COUNT WHERE fit_score >= 70) in the roles repository — not stored here, to avoid drift.
CREATE TABLE roles (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  team             TEXT,
  location         TEXT,
  work_mode        TEXT NOT NULL CHECK (work_mode IN ('on_site','hybrid','remote_india')),
  job_type         TEXT NOT NULL CHECK (job_type IN ('full_time','contract','internship','fellowship')),
  experience       TEXT NOT NULL CHECK (experience IN ('student_0_1','2_4','3_6','5_9','7_plus')),
  job_family       TEXT NOT NULL,                   -- WTW family (frozen string; validated in service)
  sub_family       TEXT,                            -- WTW sub-family (must belong to job_family)
  -- All 6 RoleStatus incl. v1.1 'submitted'/'approved' so requisition approvals slot in additively.
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','live','paused','closed')),
  allocation       TEXT,
  jd_json          TEXT,                            -- structured RoleJD (summary/about/doing/looking/nice)
  salary_band_json TEXT,                            -- HR-only SalaryBand {min,max,label}; excluded from PublicRole
  website          INTEGER NOT NULL DEFAULT 0,      -- published to the public site?
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

-- ── applications ── invariant #1: every row stores profile_snapshot_json + fit_breakdown_json +
-- scoring_version. invariant #5: UNIQUE(candidate_id, role_id) → the API returns 409 on a dupe apply.
-- status + stage are BOTH stored: stage 'hired' maps to status 'shortlisted', so stage is not
-- derivable from status (lossy). The (status, stage) pair is maintained together by the decision
-- and pipeline-move services (2.A.*/3.A.*). fit_score is denormalized from fit_breakdown_json purely
-- for indexed ranking/aggregation (ORDER BY fit_score DESC, matched = fit_score >= 70) — the UI still
-- renders the stored JSON verbatim (invariant #3).
CREATE TABLE applications (
  id                    TEXT PRIMARY KEY,
  role_id               TEXT NOT NULL REFERENCES roles(id),
  candidate_id          TEXT NOT NULL REFERENCES candidates(id),
  status                TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewed','shortlisted','rejected')),
  -- All 9 PipelineStage values incl. the 5 reserved for v1.1 (requested/interviewing/
  -- feedback_pending/salary/offer) so a v1.1 move stores additively without a migration.
  stage                 TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN
                          ('applied','requested','interviewing','feedback_pending','shortlisted','salary','offer','hired','rejected')),
  why_message           TEXT,
  profile_snapshot_json TEXT NOT NULL,              -- immutable CandidateProfile snapshot at apply time
  fit_breakdown_json    TEXT NOT NULL,              -- immutable full FitBreakdown {score,matched,version,breakdown,topReasons}
  fit_score             INTEGER NOT NULL,           -- denormalized score for ranking/aggregation only
  scoring_version       TEXT NOT NULL,              -- FIT config version at create time (matches fit.version)
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  UNIQUE (candidate_id, role_id)
);

-- ── audit_log ── invariant #7: every API state change writes a row. actor_id is POLYMORPHIC
-- (users.id for staff, candidates.id for candidate self-service, NULL for anonymous OTP requests) —
-- deliberately NOT a foreign key. Seeded fixtures write NO audit rows (audit records actions, not data).
CREATE TABLE audit_log (
  id           TEXT PRIMARY KEY,
  actor_id     TEXT,
  persona      TEXT,
  action       TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  payload_json TEXT,
  created_at   TEXT NOT NULL
);

-- ── outbox ── dev mock-mailer (OTP + automated status emails). Column is to_email; the repository
-- maps it to the contract's `to` field. related_application_id ties a status email to its application
-- (NULL for OTP). Seeded fixtures write NO outbox rows (outbox records API-triggered emails).
CREATE TABLE outbox (
  id                     TEXT PRIMARY KEY,
  to_email               TEXT NOT NULL,
  subject                TEXT NOT NULL,
  body                   TEXT,
  kind                   TEXT NOT NULL CHECK (kind IN ('otp','application_confirm','shortlisted','rejection')),
  related_application_id TEXT,
  created_at             TEXT NOT NULL
);

-- ── otp_codes ── candidate email OTP (task 1.A.1). Stores a HASH; the plaintext lives only in the
-- outbox body for the dev viewer. Single-use (consumed_at) with an expiry and attempt counter.
CREATE TABLE otp_codes (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

-- ── indexes ──
CREATE INDEX idx_app_role_fit    ON applications (role_id, fit_score DESC); -- FIT-ranked list (2.A.2)
CREATE INDEX idx_app_candidate   ON applications (candidate_id);            -- MyApplications
CREATE INDEX idx_cand_search     ON candidates (search_status);            -- pool filter
CREATE INDEX idx_roles_status    ON roles (status);                        -- public live-role list
CREATE INDEX idx_otp_email       ON otp_codes (email);                     -- OTP verify lookup
CREATE INDEX idx_audit_entity    ON audit_log (entity_type, entity_id);    -- entity history
CREATE INDEX idx_audit_created   ON audit_log (created_at);                -- funnel analytics window
