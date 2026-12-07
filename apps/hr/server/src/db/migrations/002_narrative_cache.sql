-- 002_narrative_cache.sql — LLM narrative cache (WS2 step 6, contract 1.1.0)
--
-- Caches the recruiter-facing "why this candidate fits" narrative so the same (candidate, role,
-- scoring_version, profile_version) pair is never sent to the LLM twice. The key includes both the
-- scoring version AND the candidate's profile version, so a re-score (new scoring_version) or a
-- profile edit (new profile_version) correctly invalidates the cached narrative — a stale narrative
-- can never outlive the breakdown it explains.
--
-- `source` records whether the row is a real LLM generation or the deterministic template fallback,
-- so a fallback (written when the key was missing / the provider errored) is re-attempted against the
-- LLM on a later call rather than being cached as if it were a real generation.

CREATE TABLE narrative_cache (
  candidate_id    TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id         TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  scoring_version TEXT NOT NULL,               -- the FIT config version the narrative explains
  profile_version INTEGER NOT NULL,            -- candidate profile_version at generation time
  narrative       TEXT NOT NULL,               -- the 3–4 sentence text (or template rationale)
  source          TEXT NOT NULL CHECK (source IN ('llm','template')),
  model           TEXT,                        -- LLM model id when source='llm' (NULL for template)
  created_at      TEXT NOT NULL,
  PRIMARY KEY (candidate_id, role_id, scoring_version, profile_version)
);
