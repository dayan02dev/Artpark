/**
 * Real-SMTP adapter — fallback-safe behaviour. Under the test env no SMTP_USER/SMTP_PASS are set, so
 * `config.SMTP.enabled` is false: `deliverSmtp` must be a no-op that returns false WITHOUT touching the
 * network or throwing, and the mailer must STILL write the durable outbox row (delivery is additive,
 * never a precondition). This guards invariant: a missing/failed email is not an error, and the suite
 * never makes a real SMTP connection.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDb, type Db } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { listOutbox } from '../repositories/outbox.repo.js';
import { config } from '../config.js';
import { deliverSmtp } from './smtp.js';
import { sendMail } from './mailer.js';

describe('smtp adapter (disabled in test env → outbox-only, fallback-safe)', () => {
  it('config.SMTP.enabled is false without credentials', () => {
    expect(config.SMTP.enabled).toBe(false);
  });

  it('deliverSmtp is a no-op returning false when disabled (no network, no throw)', async () => {
    await expect(deliverSmtp({ to: 'x@example.com', subject: 'hi', body: 'body' })).resolves.toBe(
      false,
    );
  });

  describe('mailer still records the outbox row regardless of SMTP', () => {
    let db: Db;
    beforeEach(() => {
      db = openDb(':memory:');
      runMigrations(db);
    });
    afterEach(() => {
      db.close();
    });

    it('sendMail writes the outbox row even though real delivery is disabled', () => {
      const id = sendMail(db, {
        to: 'cand@example.com',
        subject: 'Your ARTPARK sign-in code',
        body: 'Your one-time sign-in code is 123456.',
        kind: 'otp',
      });
      expect(id).toBeTruthy();
      const box = listOutbox(db);
      expect(box).toHaveLength(1);
      expect(box[0]?.to_email).toBe('cand@example.com');
      expect(box[0]?.kind).toBe('otp');
    });
  });
});
