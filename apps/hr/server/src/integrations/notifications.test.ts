/**
 * Notification bus tests (3.A.1). The bus is the decoupling seam: `emitNotification` renders the right
 * template and records an outbox row. These assert the default handler writes the correct outbox `kind`
 * + related application id for each event, drops a notification with no `to` email (not an error), the
 * application-confirmation copy, and a custom handler can be swapped in (the seam a real provider or
 * async queue would use). The exactly-once RULE is a CALLER concern (asserted at the API layer in
 * applications.test.ts) — the bus itself does not dedup.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { listOutbox } from '../repositories/outbox.repo.js';
import {
  emitNotification,
  setNotificationHandler,
  defaultNotificationHandler,
  type NotificationEvent,
} from './notifications.js';

describe('notification bus (default handler → outbox)', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    runMigrations(db);
  });
  afterEach(() => {
    db.close();
  });

  const ctx = { to: 'cand@example.com', roleTitle: 'Perception Engineer', applicationId: 'app_1' };

  it('records an application_confirm outbox row for an application confirmation (CS3.5: single variant)', () => {
    emitNotification(db, { type: 'application.confirmed' }, ctx);
    const rows = listOutbox(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe('application_confirm');
    expect(rows[0]!.to_email).toBe('cand@example.com');
    expect(rows[0]!.related_application_id).toBe('app_1');
    expect(rows[0]!.body).toContain('Perception Engineer');
    expect(rows[0]!.body).toMatch(/next steps/i); // profile-apply promises follow-up
  });

  it('maps shortlisted/rejected events to the right outbox kinds with the role title', () => {
    emitNotification(db, { type: 'application.shortlisted' }, ctx);
    emitNotification(db, { type: 'application.rejected' }, ctx);
    const kinds = listOutbox(db).map((r) => r.kind);
    expect(kinds).toContain('shortlisted');
    expect(kinds).toContain('rejection');
    for (const r of listOutbox(db)) expect(r.subject).toContain('Perception Engineer');
  });

  it('drops a notification with no target email (no mail, not an error)', () => {
    emitNotification(db, { type: 'application.shortlisted' }, { ...ctx, to: null });
    emitNotification(db, { type: 'application.rejected' }, { ...ctx, to: undefined });
    expect(listOutbox(db)).toHaveLength(0);
  });
});

describe('notification bus (handler seam)', () => {
  it('runs a substituted handler and restores the default', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const seen: NotificationEvent[] = [];
    const restore = setNotificationHandler((_db, event) => {
      seen.push(event);
    });
    emitNotification(
      db,
      { type: 'application.shortlisted' },
      {
        to: 'x@example.com',
        roleTitle: 'R',
        applicationId: 'a',
      },
    );
    // The custom handler ran (captured the event) and wrote NO outbox row.
    expect(seen).toEqual([{ type: 'application.shortlisted' }]);
    expect(listOutbox(db)).toHaveLength(0);

    restore();
    // After restore, the default handler is back → an outbox row is written again.
    emitNotification(
      db,
      { type: 'application.rejected' },
      {
        to: 'x@example.com',
        roleTitle: 'R',
        applicationId: 'a',
      },
    );
    expect(listOutbox(db)).toHaveLength(1);
    expect(defaultNotificationHandler).toBeTypeOf('function');
    db.close();
  });
});
