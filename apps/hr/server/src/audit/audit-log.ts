/**
 * The audit sink. Invariant #7: every API state change (and every authz denial) writes an
 * `audit_log` row (actor, persona, action, entity, payload). This is the single writer — services
 * and middleware call `writeAudit`; nothing INSERTs into `audit_log` directly.
 *
 * `actor_id` is polymorphic (a `users.id`, a `candidates.id`, or null for anonymous actions) and
 * deliberately NOT a foreign key (see 001_init.sql). SQL is parameterized.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';
import type { Persona } from '../auth/principal.js';

export interface AuditEntry {
  /** users.id / candidates.id, or null for anonymous (e.g. a refused sign-in with no account). */
  actorId?: string | null;
  /** The acting persona, if known. */
  persona?: Persona | null;
  /** Verb-ish action key, e.g. 'access_denied', 'role.published', 'application.shortlisted'. */
  action: string;
  /** The entity kind touched, e.g. 'role', 'application', 'route'. */
  entityType?: string | null;
  /** The entity id touched, if any. */
  entityId?: string | null;
  /** Arbitrary JSON-serialisable context (stored as payload_json). */
  payload?: unknown;
}

/** Insert one audit row. Returns the new row id. */
export function writeAudit(db: Db, entry: AuditEntry): string {
  const id = newId('audit');
  db.prepare(
    `INSERT INTO audit_log (id, actor_id, persona, action, entity_type, entity_id, payload_json, created_at)
     VALUES (@id, @actor_id, @persona, @action, @entity_type, @entity_id, @payload_json, @created_at)`,
  ).run({
    id,
    actor_id: entry.actorId ?? null,
    persona: entry.persona ?? null,
    action: entry.action,
    entity_type: entry.entityType ?? null,
    entity_id: entry.entityId ?? null,
    payload_json: entry.payload === undefined ? null : JSON.stringify(entry.payload),
    created_at: nowIso(),
  });
  return id;
}
