-- 005_ai_evidence_cache.sql — FIT v3 AI-evidence cache (task V3.3).
--
-- Caches the LLM-scored AI-evidence half of the fit-v3 scorer (the three AI dimensions
-- work_relevance 20 · project_impact 15 · education_relevance 5 = 40 pts) so the same
-- (candidate, role, scoring_version, profile_version) pair is never sent to the LLM twice. Mirrors
-- narrative_cache exactly: the key includes BOTH the scoring version AND the candidate's profile
-- version, so a re-score (new scoring_version) or a profile edit (new profile_version) correctly
-- invalidates the cached evidence — stale AI points can never outlive the profile they scored.
--
-- ONLY a REAL LLM result is ever written (see the repo/service): a PROVISIONAL fallback (missing key /
-- provider error / timeout / failed validation) is intentionally NOT cached, so it re-attempts the LLM
-- on a later call once the provider recovers. `dimensions_json` stores the per-dimension earned points
-- and the QUOTED evidence string; `model` records the model that produced the score. No sensitive
-- profile fields are stored here — only the derived per-dimension points + the evidence quote.

CREATE TABLE ai_evidence_cache (
  candidate_id    TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  role_id         TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  scoring_version TEXT NOT NULL,               -- the FIT config version these AI points belong to
  profile_version INTEGER NOT NULL,            -- candidate profile_version at scoring time
  dimensions_json TEXT NOT NULL,               -- JSON: [{dimension, earned, max, reason, evidence}]
  model           TEXT NOT NULL,               -- LLM model id (a provisional result is never cached)
  created_at      TEXT NOT NULL,
  PRIMARY KEY (candidate_id, role_id, scoring_version, profile_version)
);
