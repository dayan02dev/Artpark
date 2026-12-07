-- 006_scoring_status.sql — FIT v3 async provisional scoring flow (task V3.4, contract 1.6.0)
--
-- Adds the SYSTEM-OWNED scoring-lifecycle columns to `applications`. A fit-v3 application is stored
-- with the deterministic score (≤60) and `scoring_status='provisional'` while the AI-evidence layer
-- (+40) computes in the background; a finalizer flips it to `complete`, or to `failed` after the retry
-- cap. Every fit-v1 application is `complete` at create (v1 scoring is synchronous) — so all existing
-- rows inherit `'complete'` from the DEFAULT and no backfill UPDATE is needed.
--
-- `scoring_status` is orthogonal to `status` (the HR decision axis) and distinct from
-- `fit_breakdown_json.profileIncomplete` (which means *no profile to score*). It is NEVER client-set:
-- only the server writes it. No CHECK constraint is declared — SQLite cannot add one without a full
-- table rebuild, and the value is entirely server-controlled (the repo layer is the guard). The allowed
-- set is: 'provisional' | 'complete' | 'failed'.
--
-- `ai_scoring_attempts` counts background AI-scoring attempts (retry cap = 5, enforced in the runner);
-- `ai_last_attempt_at` is the ISO timestamp of the most recent attempt (NULL until the first), used by
-- the sweep's per-row backoff so a persistent provider outage is retried with increasing spacing rather
-- than hammered every tick. All three are nullable/defaulted, so these are plain ADD COLUMNs (no rebuild).

ALTER TABLE applications ADD COLUMN scoring_status TEXT NOT NULL DEFAULT 'complete';
ALTER TABLE applications ADD COLUMN ai_scoring_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN ai_last_attempt_at TEXT;
