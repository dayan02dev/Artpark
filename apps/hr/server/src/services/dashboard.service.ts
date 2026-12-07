/**
 * Dashboard + funnel analytics orchestration (3.A.2). NO SQL here (repos own it) and NO HTTP wiring
 * (routes handle status/validation). Two HR-only reads:
 *
 *   • `getDashboardStats`  — the four Dashboard tiles: live jobs, total applications, matched
 *                            applications (FIT ≥ 70), and the median time-to-hire (create→hired).
 *   • `getFunnelAnalytics` — how many applications REACHED each pipeline stage over a trailing window,
 *                            derived from audit_log, plus the same median time-to-hire.
 *
 * The median time-to-hire is derived from `audit_log` (the create event's timestamp vs the
 * stage-move-to-`hired` event's), NOT stored — so the number is always honest and needs no denormalized
 * column. Reads write no audit rows.
 */
import type {
  DashboardStats,
  FunnelAnalytics,
  FunnelStageCount,
  PipelineStage,
} from '@artpark/shared-types';
import { activeMatchedThreshold } from './fit/index.js';
import type { Db } from '../db/index.js';
import { countLiveRoles } from '../repositories/roles.repo.js';
import {
  countAllApplications,
  countMatchedApplications,
} from '../repositories/applications.repo.js';
import { listApplicationAuditSince, type AuditRow } from '../repositories/audit.repo.js';

/** The audit actions the funnel reads (create + the two decision events + a pipeline stage move). */
const FUNNEL_ACTIONS = [
  'application.created',
  'application.shortlisted',
  'application.rejected',
  'application.stage_moved',
] as const;

/** The v1 funnel stages, in board order. `applied` is the entry stage every application reaches. */
const V1_FUNNEL_STAGES: readonly PipelineStage[] = ['applied', 'shortlisted', 'hired', 'rejected'];

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse a payload_json string defensively (an audit payload is always JSON we wrote, or null). */
function payload(row: AuditRow): Record<string, unknown> {
  if (!row.payload_json) return {};
  try {
    return JSON.parse(row.payload_json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The ISO timestamp `windowDays` before `now` (defaults to the current instant). */
function windowStartIso(windowDays: number, now = new Date()): string {
  return new Date(now.getTime() - windowDays * DAY_MS).toISOString();
}

/**
 * Reduce the funnel audit rows into: the set of application ids created in-window (funnel entry), the
 * set that reached each stage, and per-app create→hired durations (for the median). "Reached hired" is
 * a `stage_moved` event whose `to` is `hired`; "reached shortlisted/rejected" is the decision event OR
 * a stage move to that stage; "reached applied" is every created application.
 */
function reduceFunnel(rows: AuditRow[]): {
  created: Set<string>;
  createdAt: Map<string, string>;
  reached: Record<PipelineStage, Set<string>>;
  hireDurations: number[];
} {
  const created = new Set<string>();
  const createdAt = new Map<string, string>();
  const reached: Record<string, Set<string>> = {
    applied: new Set(),
    shortlisted: new Set(),
    hired: new Set(),
    rejected: new Set(),
  };

  for (const row of rows) {
    const id = row.entity_id;
    if (!id) continue;
    switch (row.action) {
      case 'application.created':
        created.add(id);
        createdAt.set(id, row.created_at);
        reached['applied']!.add(id); // every created application reached the entry stage
        break;
      case 'application.shortlisted':
        reached['shortlisted']!.add(id);
        break;
      case 'application.rejected':
        reached['rejected']!.add(id);
        break;
      case 'application.stage_moved': {
        const to = payload(row)['to'];
        if (typeof to === 'string' && reached[to]) reached[to].add(id);
        break;
      }
    }
  }

  // create→hired durations (days), only for hires whose create event is also in the window.
  const hireDurations: number[] = [];
  const hiredRows = rows.filter(
    (r) => r.action === 'application.stage_moved' && payload(r)['to'] === 'hired',
  );
  for (const hiredRow of hiredRows) {
    const id = hiredRow.entity_id;
    const startedAt = id ? createdAt.get(id) : undefined;
    if (!startedAt) continue;
    const days = (new Date(hiredRow.created_at).getTime() - new Date(startedAt).getTime()) / DAY_MS;
    if (days >= 0) hireDurations.push(days);
  }

  return {
    created,
    createdAt,
    reached,
    hireDurations,
  };
}

/** Median of a number list rounded to whole days, or null when empty. */
function medianDays(durations: number[]): number | null {
  if (durations.length === 0) return null;
  const sorted = [...durations].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
  return Math.round(median);
}

/**
 * The Dashboard tiles. Counts are direct aggregates (live roles, all applications, matched ≥70). The
 * median time-to-hire is derived from audit_log over a generous trailing window (365 days — the tile
 * is "recent hiring", and v1 has little history), and is `null` before any hire exists.
 */
export function getDashboardStats(db: Db, ownerScope?: string): DashboardStats {
  const rows = listApplicationAuditSince(db, FUNNEL_ACTIONS, windowStartIso(365));
  const { hireDurations } = reduceFunnel(rows);
  // ownerScope (a TIR's user id) limits every count to that TIR's roles; undefined (HR) = org-wide.
  return {
    jobsLive: countLiveRoles(db, ownerScope),
    totalApplications: countAllApplications(db, ownerScope),
    matchedApplications: countMatchedApplications(db, activeMatchedThreshold(), ownerScope),
    medianTimeToHireDays: medianDays(hireDurations),
  };
}

/**
 * The hiring funnel over a trailing `windowDays`. `totalApplications` is the funnel ENTRY count
 * (applications created in the window). Each stage's `reached` is how many of those (plus any older
 * application that reached the stage in-window) touched it. Median time-to-hire uses create→hired.
 */
export function getFunnelAnalytics(db: Db, windowDays: number): FunnelAnalytics {
  const rows = listApplicationAuditSince(db, FUNNEL_ACTIONS, windowStartIso(windowDays));
  const { created, reached, hireDurations } = reduceFunnel(rows);

  const stages: FunnelStageCount[] = V1_FUNNEL_STAGES.map((stage) => ({
    stage,
    reached: reached[stage]?.size ?? 0,
  }));

  return {
    windowDays,
    totalApplications: created.size,
    stages,
    medianTimeToHireDays: medianDays(hireDurations),
  };
}
