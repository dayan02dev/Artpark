/**
 * audit_log READ repository (3.A.2). The audit sink (`writeAudit`) is the single WRITER; this is the
 * read side that backs funnel analytics and (later) an entity history view. Parameterized SQL only
 * (invariant #10). The table is append-only, so these are pure reads (no audit row for a read).
 */
import type { Db } from '../db/index.js';

/** An audit_log row, verbatim (payload stays JSON text — callers parse if they need it). */
export interface AuditRow {
  id: string;
  actor_id: string | null;
  persona: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  payload_json: string | null;
  created_at: string;
}

/**
 * All audit rows for the given actions on `application` entities created AT OR AFTER `sinceIso`,
 * oldest first. Backs the funnel: `application.created` marks funnel entry (reached `applied`);
 * `application.shortlisted` / `application.rejected` / `application.stage_moved` mark stage reach.
 * `actions` is an allow-list bound as parameters (never string-interpolated).
 */
export function listApplicationAuditSince(
  db: Db,
  actions: readonly string[],
  sinceIso: string,
): AuditRow[] {
  if (actions.length === 0) return [];
  const placeholders = actions.map((_, i) => `@a${i}`).join(', ');
  const params: Record<string, unknown> = { since: sinceIso };
  actions.forEach((a, i) => {
    params[`a${i}`] = a;
  });
  return db
    .prepare(
      `SELECT * FROM audit_log
       WHERE entity_type = 'application' AND action IN (${placeholders}) AND created_at >= @since
       ORDER BY created_at ASC, id ASC`,
    )
    .all(params) as AuditRow[];
}

/** Every audit row for one entity, oldest first — backs an entity history / status timeline. */
export function listAuditForEntity(db: Db, entityType: string, entityId: string): AuditRow[] {
  return db
    .prepare(
      `SELECT * FROM audit_log
       WHERE entity_type = @entityType AND entity_id = @entityId
       ORDER BY created_at ASC, id ASC`,
    )
    .all({ entityType, entityId }) as AuditRow[];
}
