/**
 * DB connection factory — `checkpointAndClose` (graceful-shutdown helper). Verifies it closes the
 * connection, folds committed writes so the reopened file sees them (WAL checkpoint), and is safe to
 * call on an already-closed db (idempotent, never throws — shutdown must always complete).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, checkpointAndClose } from './index.js';

describe('checkpointAndClose', () => {
  const dirs: string[] = [];
  function tempDbPath(): string {
    const dir = mkdtempSync(join(tmpdir(), 'artpark-db-'));
    dirs.push(dir);
    return join(dir, 'test.db');
  }
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('closes the connection', () => {
    const db = openDb(tempDbPath());
    expect(db.open).toBe(true);
    checkpointAndClose(db);
    expect(db.open).toBe(false);
  });

  it('committed writes survive: reopening the same file sees them', () => {
    const path = tempDbPath();
    const db = openDb(path);
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    db.prepare('INSERT INTO t (v) VALUES (?)').run('hello');
    checkpointAndClose(db);

    const reopened = openDb(path);
    const row = reopened.prepare('SELECT v FROM t').get() as { v: string } | undefined;
    expect(row?.v).toBe('hello');
    reopened.close();
  });

  it('is safe (no throw) when called on an already-closed db', () => {
    const db = openDb(tempDbPath());
    db.close();
    expect(() => checkpointAndClose(db)).not.toThrow();
  });
});
