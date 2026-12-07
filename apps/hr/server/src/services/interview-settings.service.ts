/**
 * Interview-scheduling settings (contract 1.16.0) — the org Calendly `schedulingUrl` (+ optional
 * default message) HR shares with shortlisted candidates. NO SQL here (org-settings.repo owns it);
 * this layer (de)serializes the JSON blob and defaults to empty strings when unset. Every write is
 * audited (invariant #7).
 */
import type { InterviewSettings } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { type Principal, ownerScopeForPrincipal } from '../auth/principal.js';
import { writeAudit } from '../audit/audit-log.js';
import { getSetting, putSetting } from '../repositories/org-settings.repo.js';

const KEY = 'interview';
const EMPTY: InterviewSettings = { schedulingUrl: '', message: '' };

/**
 * The storage key for an owner's interview settings. The scheduling link is PER-OWNER (data isolation,
 * like roles): HR uses the base `interview` key; each TIR has its own `interview:<tirUserId>`, so a
 * TIR never sees — and never shares to candidates — another owner's (or HR's) Calendly link.
 */
function keyFor(ownerScope: string | undefined): string {
  return ownerScope ? `${KEY}:${ownerScope}` : KEY;
}

/**
 * Read the interview settings for an owner, or the empty default when unset. `ownerScope` is a TIR's
 * user id (from `ownerScopeForPrincipal`) — undefined means HR / the shared base settings.
 */
export function getInterviewSettings(db: Db, ownerScope?: string): InterviewSettings {
  const raw = getSetting(db, keyFor(ownerScope));
  if (!raw) return { ...EMPTY };
  try {
    const parsed = JSON.parse(raw) as Partial<InterviewSettings>;
    return {
      schedulingUrl: typeof parsed.schedulingUrl === 'string' ? parsed.schedulingUrl : '',
      message: typeof parsed.message === 'string' ? parsed.message : '',
    };
  } catch {
    return { ...EMPTY };
  }
}

/**
 * Save the interview settings for the acting owner (HR → base key; a TIR → their own key). Trims the
 * inputs; stores exactly what's given (validation at the edge).
 */
export function updateInterviewSettings(
  db: Db,
  actor: Principal,
  input: InterviewSettings,
): InterviewSettings {
  const ownerScope = ownerScopeForPrincipal(actor);
  const storageKey = keyFor(ownerScope);
  const next: InterviewSettings = {
    schedulingUrl: input.schedulingUrl.trim(),
    message: input.message.trim(),
  };
  putSetting(db, storageKey, JSON.stringify(next));
  writeAudit(db, {
    actorId: actor.userId ?? null,
    persona: actor.persona,
    action: 'settings.interview_updated',
    entityType: 'settings',
    entityId: storageKey,
    payload: { hasUrl: next.schedulingUrl !== '' },
  });
  return next;
}
