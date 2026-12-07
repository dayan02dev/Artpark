/**
 * ai_evidence_cache repository (FIT v3, task V3.3). Parameterized SQL only (invariant #10). Caches the
 * LLM-scored AI-evidence half of the fit-v3 scorer per (candidate, role, scoring_version,
 * profile_version) so a pair is never re-scored by the LLM. Mirrors `narratives.repo.ts` exactly:
 * ONLY a real LLM result is cached; a PROVISIONAL fallback is NOT written, so it re-attempts the LLM
 * on a later call once the key/provider recovers.
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';

/** One cached AI dimension's earned points + the quoted evidence that justified them. */
export interface AiEvidenceDimensionRow {
  dimension: string;
  earned: number;
  max: number;
  reason: string;
  evidence: string;
}

export interface AiEvidenceCacheRow {
  candidate_id: string;
  role_id: string;
  scoring_version: string;
  profile_version: number;
  /** The per-dimension earned/evidence blob (parsed lazily by the caller). */
  dimensions: AiEvidenceDimensionRow[];
  model: string;
  created_at: string;
}

/** The composite cache key (identical shape to `NarrativeKey`). */
export interface AiEvidenceKey {
  candidateId: string;
  roleId: string;
  scoringVersion: string;
  profileVersion: number;
}

interface RawRow {
  candidate_id: string;
  role_id: string;
  scoring_version: string;
  profile_version: number;
  dimensions_json: string;
  model: string;
  created_at: string;
}

/** Look up a cached AI-evidence result for the exact key, or undefined. */
export function findCachedAiEvidence(db: Db, key: AiEvidenceKey): AiEvidenceCacheRow | undefined {
  const raw = db
    .prepare(
      `SELECT * FROM ai_evidence_cache
       WHERE candidate_id = @candidateId AND role_id = @roleId
         AND scoring_version = @scoringVersion AND profile_version = @profileVersion`,
    )
    .get(key) as RawRow | undefined;
  if (!raw) return undefined;
  return {
    candidate_id: raw.candidate_id,
    role_id: raw.role_id,
    scoring_version: raw.scoring_version,
    profile_version: raw.profile_version,
    dimensions: JSON.parse(raw.dimensions_json) as AiEvidenceDimensionRow[],
    model: raw.model,
    created_at: raw.created_at,
  };
}

/**
 * Upsert a cached AI-evidence result. Only ever called for a REAL LLM score (never a provisional), so
 * we never pay twice for the same pair AND a provisional is always re-attempted later (see the
 * service). Mirrors `upsertNarrative`'s rule exactly.
 */
export function upsertAiEvidence(
  db: Db,
  key: AiEvidenceKey,
  value: { dimensions: AiEvidenceDimensionRow[]; model: string },
): void {
  db.prepare(
    `INSERT INTO ai_evidence_cache
       (candidate_id, role_id, scoring_version, profile_version, dimensions_json, model, created_at)
     VALUES (@candidateId, @roleId, @scoringVersion, @profileVersion, @dimensionsJson, @model, @createdAt)
     ON CONFLICT (candidate_id, role_id, scoring_version, profile_version)
     DO UPDATE SET dimensions_json = excluded.dimensions_json, model = excluded.model,
                   created_at = excluded.created_at`,
  ).run({
    ...key,
    dimensionsJson: JSON.stringify(value.dimensions),
    model: value.model,
    createdAt: nowIso(),
  });
}
