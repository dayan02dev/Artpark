/**
 * candidate_signals_cache repository (A4 / contract 1.9.0). Parameterized SQL only (invariant #10).
 * Caches the LLM signal analysis per (candidate, profile_version). Mirrors `ai-evidence.repo.ts` /
 * `narratives.repo.ts`: ONLY a real LLM result is cached; an empty "unavailable" fallback is NOT
 * written (so it re-attempts later), and a run that included HR-pasted LinkedIn text is NEVER cached
 * (the caller skips the cache read/write for those).
 *
 * Signals are DECORATIVE — this is a performance cache only; it never affects any FIT score.
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';
import type { CandidateSignal } from '@artpark/shared-types';

/** The composite cache key. */
export interface CandidateSignalsKey {
  candidateId: string;
  profileVersion: number;
}

export interface CandidateSignalsCacheRow {
  candidate_id: string;
  profile_version: number;
  signals: CandidateSignal[];
  model: string;
  created_at: string;
}

interface RawRow {
  candidate_id: string;
  profile_version: number;
  signals_json: string;
  model: string;
  created_at: string;
}

/** Look up a cached signals result for the exact key, or undefined. */
export function findCachedSignals(
  db: Db,
  key: CandidateSignalsKey,
): CandidateSignalsCacheRow | undefined {
  const raw = db
    .prepare(
      `SELECT * FROM candidate_signals_cache
       WHERE candidate_id = @candidateId AND profile_version = @profileVersion`,
    )
    .get(key) as RawRow | undefined;
  if (!raw) return undefined;
  return {
    candidate_id: raw.candidate_id,
    profile_version: raw.profile_version,
    signals: JSON.parse(raw.signals_json) as CandidateSignal[],
    model: raw.model,
    created_at: raw.created_at,
  };
}

/**
 * Upsert a cached signals result. Only ever called for a REAL LLM analysis that did NOT use HR-pasted
 * LinkedIn text (the service enforces that), so we never pay twice for the same stable profile.
 */
export function upsertSignals(
  db: Db,
  key: CandidateSignalsKey,
  value: { signals: CandidateSignal[]; model: string },
): void {
  db.prepare(
    `INSERT INTO candidate_signals_cache
       (candidate_id, profile_version, signals_json, model, created_at)
     VALUES (@candidateId, @profileVersion, @signalsJson, @model, @createdAt)
     ON CONFLICT (candidate_id, profile_version)
     DO UPDATE SET signals_json = excluded.signals_json, model = excluded.model,
                   created_at = excluded.created_at`,
  ).run({
    ...key,
    signalsJson: JSON.stringify(value.signals),
    model: value.model,
    createdAt: nowIso(),
  });
}
