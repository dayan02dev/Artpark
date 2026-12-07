/**
 * narrative_cache repository. Parameterized SQL only (invariant #10). Caches the LLM narrative per
 * (candidate, role, scoring_version, profile_version) so a pair is never re-generated (WS2 step 6).
 * Only real LLM generations are cached; a template fallback is NOT written, so it re-attempts the LLM
 * on a later call once the key/provider recovers.
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';

export interface NarrativeCacheRow {
  candidate_id: string;
  role_id: string;
  scoring_version: string;
  profile_version: number;
  narrative: string;
  source: 'llm' | 'template';
  model: string | null;
  created_at: string;
}

/** The composite cache key. */
export interface NarrativeKey {
  candidateId: string;
  roleId: string;
  scoringVersion: string;
  profileVersion: number;
}

/** Look up a cached narrative for the exact key, or undefined. */
export function findCachedNarrative(db: Db, key: NarrativeKey): NarrativeCacheRow | undefined {
  return db
    .prepare(
      `SELECT * FROM narrative_cache
       WHERE candidate_id = @candidateId AND role_id = @roleId
         AND scoring_version = @scoringVersion AND profile_version = @profileVersion`,
    )
    .get(key) as NarrativeCacheRow | undefined;
}

/**
 * Upsert a cached narrative. Only called for a REAL LLM generation (`source: 'llm'`) so we never pay
 * twice for the same pair — a template fallback is intentionally not cached (see the service).
 */
export function upsertNarrative(
  db: Db,
  key: NarrativeKey,
  value: { narrative: string; model: string },
): void {
  db.prepare(
    `INSERT INTO narrative_cache
       (candidate_id, role_id, scoring_version, profile_version, narrative, source, model, created_at)
     VALUES (@candidateId, @roleId, @scoringVersion, @profileVersion, @narrative, 'llm', @model, @createdAt)
     ON CONFLICT (candidate_id, role_id, scoring_version, profile_version)
     DO UPDATE SET narrative = excluded.narrative, source = 'llm', model = excluded.model,
                   created_at = excluded.created_at`,
  ).run({ ...key, narrative: value.narrative, model: value.model, createdAt: nowIso() });
}
