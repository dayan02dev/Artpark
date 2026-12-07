/**
 * Marketing / syndication service (contract 1.17.0) — the Marketing screen behind three HR ops:
 *
 *   • getRoleMarketing     — the public link + saved per-channel post state for a LIVE role.
 *   • generateMarketingCopy — AI-generate platform-tailored post copy for one channel (LLM with a
 *                             deterministic template fallback — never fails), NOT persisted.
 *   • saveMarketingPost    — upsert a channel's copy + posted flag (the manual "I posted it" toggle);
 *                             stamps the acting HR user + time and audits.
 *
 * NO SQL here (marketing.repo owns it). Posting is MANUAL in v1 — HR copies the generated copy into
 * each platform; no external API is called. The role must be `live` (a role isn't publicly linkable
 * before it's published). The LLM is the SAME injectable adapter the JD generator uses; a missing
 * key / timeout / error degrades to the template (source: 'template'), so the screen always works.
 */
import type {
  MarketingChannel,
  MarketingCopy,
  MarketingPost,
  RoleMarketing,
} from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import type { Principal } from '../auth/principal.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { nowIso } from '../db/ids.js';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';
import {
  marketingSystemPrompt,
  marketingUserPrompt,
  type MarketingRoleFacts,
} from '../integrations/llm/marketing.prompt.js';
import { findRoleById } from '../repositories/roles.repo.js';
import { findUserById } from '../repositories/users.repo.js';
import {
  listMarketingForRole,
  findMarketingPost,
  upsertMarketingPost,
  type MarketingRow,
} from '../repositories/marketing.repo.js';

/** The channels a role can be syndicated to, in display order. */
export const MARKETING_CHANNELS: readonly MarketingChannel[] = ['linkedin', 'naukri', 'indeed'];

const TIMEOUT_MS = 15000;
const MAX_TOKENS = 500;

/** The public link to a role (relative path; the client prefixes the site origin). */
function publicUrlFor(roleId: string): string {
  return `/roles/${roleId}`;
}

/** Load a live role or throw (404 unknown, 422 not-live — a role isn't linkable before publish). */
function requireLiveRole(db: Db, roleId: string) {
  const row = findRoleById(db, roleId);
  if (!row) throw ApiError.notFound('Role not found');
  if (row.status !== 'live') {
    throw ApiError.unprocessable(
      'Publish the role first — marketing is for live roles',
      'ROLE_NOT_LIVE',
    );
  }
  return row;
}

/** Extract the facts we feed the copy generator from a role row. */
function roleFacts(
  row: ReturnType<typeof findRoleById> & object,
  publicUrl: string,
): MarketingRoleFacts {
  let jd: { summary?: string; about?: string; doing?: string[]; looking?: string[] } = {};
  try {
    jd = row.jd_json ? (JSON.parse(row.jd_json) as typeof jd) : {};
  } catch {
    jd = {};
  }
  return {
    title: row.title,
    team: row.team ?? undefined,
    location: row.location ?? undefined,
    workMode: row.work_mode,
    jobType: row.job_type,
    experience: row.experience,
    summary: jd.summary,
    about: jd.about,
    doing: jd.doing,
    looking: jd.looking,
    publicUrl,
  };
}

/** Map a stored row to the contract MarketingPost. */
function rowToPost(row: MarketingRow, authorName: string | null): MarketingPost {
  return {
    channel: row.channel as MarketingChannel,
    copy: row.copy,
    posted: row.posted === 1,
    postedById: row.posted_by,
    postedByName: row.posted ? authorName : null,
    postedAt: row.posted_at,
  };
}

/** An empty (not-yet-touched) post for a channel. */
function emptyPost(channel: MarketingChannel): MarketingPost {
  return { channel, copy: '', posted: false, postedById: null, postedByName: null, postedAt: null };
}

/** The marketing state for a live role: public URL + a post per channel (empty where untouched). */
export function getRoleMarketing(db: Db, roleId: string): RoleMarketing {
  const row = requireLiveRole(db, roleId);
  const saved = new Map(listMarketingForRole(db, roleId).map((r) => [r.channel, r]));
  const posts = MARKETING_CHANNELS.map((channel) => {
    const r = saved.get(channel);
    if (!r) return emptyPost(channel);
    const authorName = r.posted_by ? (findUserById(db, r.posted_by)?.name ?? null) : null;
    return rowToPost(r, authorName);
  });
  return { roleId, roleTitle: row.title, publicUrl: publicUrlFor(roleId), posts };
}

/** Deterministic template copy per channel (the LLM-off fallback — always works). */
function templateCopy(channel: MarketingChannel, f: MarketingRoleFacts): string {
  const loc = f.location ? ` · ${f.location}` : '';
  const mode = f.workMode ? ` (${f.workMode.replace('_', ' ')})` : '';
  const summary = f.summary ?? f.about ?? `Join ARTPARK as a ${f.title}.`;
  if (channel === 'linkedin') {
    return [
      `🚀 We're hiring: ${f.title}${loc}${mode}`,
      '',
      summary,
      '',
      'If you want to build AI & robotics that ships in the real world, let us talk.',
      `Apply → ${f.publicUrl}`,
      '',
      '#hiring #robotics #AI #ARTPARK #IISc',
    ].join('\n');
  }
  const bullets = (f.doing ?? []).map((d) => `- ${d}`).join('\n');
  const reqs = (f.looking ?? []).map((d) => `- ${d}`).join('\n');
  return [
    `${f.title}${loc}${mode} — ARTPARK (AI & Robotics Technology Park, IISc Bangalore).`,
    '',
    summary,
    ...(bullets ? ['', 'Responsibilities:', bullets] : []),
    ...(reqs ? ['', 'Requirements:', reqs] : []),
    '',
    `Apply: ${f.publicUrl}`,
  ].join('\n');
}

/**
 * Generate post copy for one channel. LLM when available (source 'llm'), else the deterministic
 * template (source 'template'). Never throws; not persisted (HR edits, then saves on mark-posted).
 * `client` injectable for tests.
 */
export async function generateMarketingCopy(
  db: Db,
  roleId: string,
  channel: MarketingChannel,
  client: LlmClient = llmClient,
): Promise<MarketingCopy> {
  const row = requireLiveRole(db, roleId);
  const publicUrl = publicUrlFor(roleId);
  const facts = roleFacts(row, publicUrl);

  if (client.enabled) {
    const res = await client.complete({
      system: marketingSystemPrompt(),
      user: marketingUserPrompt(channel, facts),
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
    });
    if (res.ok && res.text.trim() !== '') {
      return { channel, copy: res.text.trim(), source: 'llm', publicUrl };
    }
  }
  return { channel, copy: templateCopy(channel, facts), source: 'template', publicUrl };
}

/** Save a channel's copy + posted flag. Stamps the acting user + time on posted; audits. */
export function saveMarketingPost(
  db: Db,
  actor: Principal,
  roleId: string,
  channel: MarketingChannel,
  input: { copy: string; posted: boolean },
): MarketingPost {
  requireLiveRole(db, roleId);

  const existing = findMarketingPost(db, roleId, channel);
  const wasPosted = existing?.posted === 1;
  const callerUserId = actor.userId ?? null;

  // Preserve the original poster/time if it was already posted and stays posted; stamp fresh on a
  // new post; clear both when un-posting.
  let postedBy: string | null = null;
  let postedAt: string | null = null;
  if (input.posted) {
    postedBy = wasPosted ? (existing?.posted_by ?? callerUserId) : callerUserId;
    postedAt = wasPosted ? (existing?.posted_at ?? nowIso()) : nowIso();
  }

  const row = upsertMarketingPost(db, {
    roleId,
    channel,
    copy: input.copy,
    posted: input.posted,
    postedBy,
    postedAt,
  });

  writeAudit(db, {
    actorId: callerUserId,
    persona: actor.persona,
    action: input.posted ? 'role.marketing_posted' : 'role.marketing_saved',
    entityType: 'role',
    entityId: roleId,
    payload: { channel, posted: input.posted, length: input.copy.length },
  });

  const authorName = row.posted_by ? (findUserById(db, row.posted_by)?.name ?? null) : null;
  return rowToPost(row, authorName);
}
