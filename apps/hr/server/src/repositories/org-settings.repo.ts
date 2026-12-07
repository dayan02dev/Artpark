/**
 * org_settings repository (contract 1.16.0) — a generic key/value store for single-value org settings.
 * Parameterized SQL only (invariant #10); JSON (de)serialization + shape validation live in the
 * service. v1 uses one key ('interview') for the interview-scheduling settings.
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';

/** Read the raw JSON string for a settings key, or undefined when unset. */
export function getSetting(db: Db, key: string): string | undefined {
  const row = db.prepare(`SELECT value_json FROM org_settings WHERE key = ?`).get(key) as
    { value_json: string } | undefined;
  return row?.value_json;
}

/** Upsert a settings key with a JSON string value. */
export function putSetting(db: Db, key: string, valueJson: string): void {
  db.prepare(
    `INSERT INTO org_settings (key, value_json, updated_at)
     VALUES (@key, @value_json, @now)
     ON CONFLICT(key) DO UPDATE SET value_json = @value_json, updated_at = @now`,
  ).run({ key, value_json: valueJson, now: nowIso() });
}
