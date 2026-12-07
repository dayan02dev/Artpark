-- 010_candidate_signals_cache.sql — the HR "Signals" panel cache (A4 / contract 1.9.0).
--
-- Caches the LLM signal analysis per (candidate_id, profile_version) so re-opening the CandidateModal
-- doesn't re-hit the model. Mirrors ai_evidence_cache / narrative_cache: ONLY a real LLM result is
-- cached; an empty "unavailable" fallback is NOT written (so it retries once the provider recovers),
-- and a run that included HR-pasted LinkedIn text is NEVER cached (that input is ephemeral + per-run).
--
-- Signals are DECORATIVE + insight-only: they never feed the FIT score or ranking. This table is a
-- performance cache, nothing more. `signals_json` holds the CandidateSignal[] blob (parsed by the repo).
CREATE TABLE candidate_signals_cache (
  candidate_id    TEXT NOT NULL REFERENCES candidates(id),
  profile_version INTEGER NOT NULL,
  signals_json    TEXT NOT NULL,   -- CandidateSignal[] as JSON
  model           TEXT NOT NULL,   -- the LLM model id that produced them
  created_at      TEXT NOT NULL,
  PRIMARY KEY (candidate_id, profile_version)
);
