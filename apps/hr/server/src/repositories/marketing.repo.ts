/**
 * role_marketing_posts repository (contract 1.17.0) — per-channel marketing state for a role.
 * Parameterized SQL only (invariant #10); the service owns the channel set, LLM copy, and author
 * resolution. One row per (role_id, channel), upserted when HR saves copy / toggles posted.
 */
import type { Db } from '../db/index.js';
import { nowIso } from '../db/ids.js';

/** A role_marketing_posts row, verbatim. */
export interface MarketingRow {
  role_id: string;
  channel: string;
  copy: string;
  posted: number;
  posted_by: string | null;
  posted_at: string | null;
  updated_at: string;
}

/** All saved channel rows for a role (order not guaranteed; the service orders by channel). */
export function listMarketingForRole(db: Db, roleId: string): MarketingRow[] {
  return db
    .prepare(`SELECT * FROM role_marketing_posts WHERE role_id = ?`)
    .all(roleId) as MarketingRow[];
}

/** One channel row for a role, or undefined when none saved yet. */
export function findMarketingPost(
  db: Db,
  roleId: string,
  channel: string,
): MarketingRow | undefined {
  return db
    .prepare(`SELECT * FROM role_marketing_posts WHERE role_id = ? AND channel = ?`)
    .get(roleId, channel) as MarketingRow | undefined;
}

/** Fields for an upsert of a channel post. */
export interface MarketingWriteFields {
  roleId: string;
  channel: string;
  copy: string;
  posted: boolean;
  postedBy: string | null;
  postedAt: string | null;
}

/** Upsert a channel's post state; returns the stored row. */
export function upsertMarketingPost(db: Db, fields: MarketingWriteFields): MarketingRow {
  db.prepare(
    `INSERT INTO role_marketing_posts
       (role_id, channel, copy, posted, posted_by, posted_at, updated_at)
     VALUES (@role_id, @channel, @copy, @posted, @posted_by, @posted_at, @now)
     ON CONFLICT(role_id, channel) DO UPDATE SET
       copy = @copy, posted = @posted, posted_by = @posted_by, posted_at = @posted_at, updated_at = @now`,
  ).run({
    role_id: fields.roleId,
    channel: fields.channel,
    copy: fields.copy,
    posted: fields.posted ? 1 : 0,
    posted_by: fields.postedBy,
    posted_at: fields.postedAt,
    now: nowIso(),
  });
  return findMarketingPost(db, fields.roleId, fields.channel)!;
}
