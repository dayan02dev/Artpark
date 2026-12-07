import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { writeAudit } from './audit-log.js';

interface AuditRow {
  id: string;
  actor_id: string | null;
  persona: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  payload_json: string | null;
  created_at: string;
}

describe('writeAudit', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
  });
  afterEach(() => {
    db.close();
  });

  it('inserts a well-formed audit row and returns its id', () => {
    const id = writeAudit(db, {
      actorId: 'u_hr1',
      persona: 'hr',
      action: 'role.published',
      entityType: 'role',
      entityId: 'r01',
      payload: { website: true },
    });
    expect(id).toMatch(/^audit_/);

    const row = db.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) as AuditRow;
    expect(row.actor_id).toBe('u_hr1');
    expect(row.persona).toBe('hr');
    expect(row.action).toBe('role.published');
    expect(row.entity_type).toBe('role');
    expect(row.entity_id).toBe('r01');
    expect(JSON.parse(row.payload_json ?? '{}')).toEqual({ website: true });
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/); // ISO-8601 UTC
  });

  it('allows a null actor + null payload (anonymous action)', () => {
    const id = writeAudit(db, { actorId: null, action: 'otp.requested' });
    const row = db.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) as AuditRow;
    expect(row.actor_id).toBeNull();
    expect(row.payload_json).toBeNull();
    expect(row.persona).toBeNull();
  });
});
