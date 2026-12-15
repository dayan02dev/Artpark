/**
 * Applications orchestration. NO SQL here (repos own it) and NO HTTP wiring (routes handle status/
 * validation). This layer validates domain rules, builds the immutable snapshot blobs, computes FIT
 * via the frozen scorer, writes audit rows (invariant #7) + the automated candidate emails, and
 * returns contract shapes via the mappers. The UI renders the stored FIT verbatim (invariant #3) —
 * scoring happens ONLY here.
 *
 * Surface (2.A.2; CS3.5 removed the public name+email quick-apply — applying always uses a live profile):
 *   • `createApplication`  — authenticated apply-with-profile: snapshot the live profile, compute +
 *                            store a real FIT breakdown, UNIQUE→409. The ONLY way to create an application.
 *   • `listRoleApplications` — HR FIT-ranked list (legacy profile-incomplete rows sorted below + flagged).
 *   • `getApplication`     — HR (any) or the owning candidate (self only).
 *   • `decideApplication`  — HR review/shortlist/reject; status+stage in sync; email on a real
 *                            transition (invariant #9).
 *   • `rescoreOpenApplicationsForCandidate` — when a legacy profile-incomplete candidate later goes
 *                            live, re-score their un-decided applications against the real profile.
 */
import type {
  Application,
  ApplicationWithCandidate,
  ApplicationStatus,
  CandidateProfile,
  CustomQuestion,
  CustomAnswer,
  CustomAnswerInput,
} from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { applicationFlags } from './flags.service.js';
import { writeAudit } from '../audit/audit-log.js';
import { type Principal, ownerScopeForPrincipal } from '../auth/principal.js';
import {
  assertLegalStatusTransition,
  STATUS_TO_STAGE,
  notifyEventForStatus,
} from './application-transitions.js';
import { rowToApplication, rowToApplicationWithCandidate } from '../db/application-mappers.js';
import { findRoleById, type RoleRowWithCounts } from '../repositories/roles.repo.js';
import { rowToRole } from '../db/role-mappers.js';
import { findCandidateById } from '../repositories/candidates.repo.js';
import { findUserById } from '../repositories/users.repo.js';
import {
  insertApplication,
  findApplicationByCandidateAndRole,
  findApplicationById,
  findApplicationsForCandidate,
  listApplicationsForRole,
  listAllApplications as listAllApplicationsRepo,
  updateApplicationStatusStage,
  findOpenApplicationsForCandidate,
  updateApplicationScore,
  type ApplicationRow,
} from '../repositories/applications.repo.js';
import {
  scoreCandidateV1,
  scoreCandidateV3,
  scoreAiEvidenceAndFinalize,
  type ScorableProfileV1,
  type ScorableRoleV1,
  type ScorableProfileV3,
  type ScorableRoleV3,
} from './fit/index.js';
import { llmClient, type LlmClient } from '../integrations/llm/llm-client.js';
import { emitNotification } from '../integrations/notifications.js';

// ───────────────────────────── authenticated profile apply ─────────────────────────────

/** Narrow a full role row to the fields FIT reads (jobFamily/subFamily/workMode/experience + band). */
function roleToScorable(roleRow: RoleRowWithCounts): ScorableRoleV1 {
  const role = rowToRole(roleRow);
  return {
    jobFamily: role.jobFamily,
    workMode: role.workMode,
    experience: role.experience,
    ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
    ...(role.salaryBand !== undefined ? { salaryBand: role.salaryBand } : {}),
  };
}

/** Narrow a candidate profile to the FIT-scorable subset (the scorer is pure over this shape). */
function profileToScorable(profile: CandidateProfile): ScorableProfileV1 {
  return profile;
}

// ───────────────────────────── FIT v3 apply path (V3.4) ─────────────────────────────
//
// FLIPPED to v3 (scoring finalization, 2026-07-29). A real apply now scores under the fit-v3 scorer:
// the deterministic layer computes synchronously (stored `provisional`, ≤55), then the AI-evidence
// layer finalizes it to `complete` (/100) in the background. The frozen v1 scorer stays in the tree
// (historical rows keep their fit-v1 scores, immutable — invariant #1) but is no longer the default.
// Tests can still force a mode via `setScoringModeForTests`.

type ScoringMode = 'v1' | 'v3';

/** The active scoring mode. Default `'v3'` since the scoring-finalization flip; overridable in tests. */
let scoringModeOverride: ScoringMode | null = null;
function activeScoringMode(): ScoringMode {
  return scoringModeOverride ?? 'v3';
}
/** TEST-ONLY: force the scoring mode (pass `null` to restore the default). */
export function setScoringModeForTests(mode: ScoringMode | null): void {
  scoringModeOverride = mode;
}

/** Narrow a full role row to the v3-scorable fields (adds required/nice skills over the v1 subset). */
function roleToScorableV3(roleRow: RoleRowWithCounts): ScorableRoleV3 {
  const role = rowToRole(roleRow);
  return {
    jobFamily: role.jobFamily,
    workMode: role.workMode,
    experience: role.experience,
    ...(role.subFamily !== undefined ? { subFamily: role.subFamily } : {}),
    ...(role.salaryBand !== undefined ? { salaryBand: role.salaryBand } : {}),
    ...(role.requiredSkills !== undefined ? { requiredSkills: role.requiredSkills } : {}),
    ...(role.niceToHaveSkills !== undefined ? { niceToHaveSkills: role.niceToHaveSkills } : {}),
  };
}

/** The candidate profile IS the v3-scorable shape (a Pick of CandidateProfile). */
function profileToScorableV3(profile: CandidateProfile): ScorableProfileV3 {
  return profile;
}

/**
 * Schedule the background AI-evidence finalization for a freshly-created provisional application. Uses
 * `setImmediate` so the apply HTTP response returns instantly (the AI call can take up to 15s). Guarded
 * on `client.enabled` — with no LLM key the row simply stays `provisional` and the catch-up sweep is a
 * no-op, so unit tests that don't inject a client never spawn a timer. The runner never throws.
 */
function scheduleAiFinalization(db: Db, applicationId: string, client: LlmClient): void {
  if (!client.enabled) return;
  setImmediate(() => {
    void scoreAiEvidenceAndFinalize(db, applicationId, client);
  });
}

/**
 * Authenticated apply-with-profile (contract `createApplication`). Snapshots the candidate's stored
 * profile, computes a REAL FIT breakdown against the role, stores both immutably (invariant #1) with
 * the scoring version, and honors `UNIQUE(candidate_id, role_id)` (409). Requires:
 *   • a live profile (422 `PROFILE_NOT_LIVE`) — you apply WITH a profile;
 *   • a live role (404 if missing/not live — a draft/paused role isn't applyable).
 * Fires an `application_confirm` email and writes an audit row. Returns the `Application`.
 *
 * Scoring is v1 by default (synchronous, stored `complete`). Under the v3 mode (dormant until V3.6) it
 * stores the deterministic v3 breakdown `provisional` and schedules the AI-evidence finalization in the
 * background. `client` is injectable for tests (defaults to the process LLM client).
 */
/** True when an answer value (string or string[]) carries no meaningful content. */
function isBlankAnswer(answer: string | string[] | undefined): boolean {
  if (answer === undefined) return true;
  if (Array.isArray(answer)) return answer.filter((a) => a.trim() !== '').length === 0;
  return answer.trim() === '';
}

/**
 * Validate the candidate's answers against the role's custom questions and return the snapshotted
 * answers to store (each carries the question label/type as asked). Enforces, server-side:
 *   • every REQUIRED question has a non-blank answer (else 422 REQUIRED_ANSWER_MISSING);
 *   • each answer references a real question id (unknown ids are ignored, not an error);
 *   • a choice answer is one of (single) / a subset of (multi) the question's options (else 422);
 *   • `multi_select` answers are stored as arrays, all others as a single string.
 * Returns undefined when the role has no questions (nothing to store).
 */
function buildCustomAnswers(
  questionsJson: string | null,
  submitted: CustomAnswerInput[] | undefined,
): CustomAnswer[] | undefined {
  const questions: CustomQuestion[] =
    questionsJson && questionsJson !== '' ? (JSON.parse(questionsJson) as CustomQuestion[]) : [];
  if (questions.length === 0) return undefined;

  const answersById = new Map((submitted ?? []).map((a) => [a.questionId, a.answer]));

  const snapshot: CustomAnswer[] = [];
  for (const q of questions) {
    const raw = answersById.get(q.id);
    const blank = isBlankAnswer(raw);
    if (q.required && blank) {
      throw ApiError.unprocessable(`Please answer: "${q.label}"`, 'REQUIRED_ANSWER_MISSING');
    }
    if (blank) continue; // optional + unanswered → nothing to store for this question

    let value: string | string[];
    if (q.type === 'multi_select') {
      const picks = (Array.isArray(raw) ? raw : [raw as string])
        .map((s) => s.trim())
        .filter(Boolean);
      const allowed = new Set(q.options ?? []);
      for (const p of picks) {
        if (!allowed.has(p)) {
          throw ApiError.unprocessable(
            `"${p}" is not an option for "${q.label}"`,
            'INVALID_ANSWER',
          );
        }
      }
      value = picks;
    } else if (q.type === 'single_choice') {
      const pick = (Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).trim();
      if (!(q.options ?? []).includes(pick)) {
        throw ApiError.unprocessable(
          `"${pick}" is not an option for "${q.label}"`,
          'INVALID_ANSWER',
        );
      }
      value = pick;
    } else {
      // short_text / long_text / yes_no → a single trimmed string.
      value = (Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).trim();
    }
    snapshot.push({ questionId: q.id, label: q.label, type: q.type, answer: value });
  }
  return snapshot;
}

export function createApplication(
  db: Db,
  candidateId: string,
  input: { roleId: string; whyMessage?: string; customAnswers?: CustomAnswerInput[] },
  client: LlmClient = llmClient,
): Application {
  const candidateRow = findCandidateById(db, candidateId);
  if (!candidateRow) throw ApiError.notFound('Profile not found');
  if (candidateRow.status !== 'live') {
    throw ApiError.unprocessable('Make your profile live before applying', 'PROFILE_NOT_LIVE');
  }

  // findRoleById returns the row-with-counts the scorer's mapper path expects (incl. the HR-only
  // salaryBand); gate on `live` here so a draft/paused role isn't applyable (same 404 as public).
  const roleRow = findRoleById(db, input.roleId);
  if (!roleRow || roleRow.status !== 'live') throw ApiError.notFound('Role not found or not open');

  // A DEMO role is shown on the careers site for demonstration only — it never accepts applications.
  if (roleRow.is_demo === 1) {
    throw ApiError.unprocessable(
      'This is a demo role and is not accepting applications',
      'DEMO_ROLE',
    );
  }

  if (findApplicationByCandidateAndRole(db, candidateId, input.roleId)) {
    throw ApiError.conflict('You have already applied to this role', 'ALREADY_APPLIED');
  }

  // Validate the candidate's answers against the role's custom questions (required ones must be
  // answered → 422) BEFORE any write, and snapshot the question label/type onto each stored answer.
  const customAnswers = buildCustomAnswers(roleRow.custom_questions_json, input.customAnswers);

  const profileSnapshot = JSON.parse(candidateRow.profile_json) as CandidateProfile;

  // Score under the active mode. v1 → synchronous, stored `complete`. v3 → the deterministic layer now
  // (≤60), stored `provisional`, with the AI layer (+40) finalized in the background (scheduled below).
  const useV3 = activeScoringMode() === 'v3';
  const fit = useV3
    ? scoreCandidateV3(profileToScorableV3(profileSnapshot), roleToScorableV3(roleRow))
    : scoreCandidateV1(profileToScorable(profileSnapshot), roleToScorable(roleRow));

  let application: ApplicationRow;
  try {
    application = insertApplication(db, {
      roleId: input.roleId,
      candidateId,
      profileSnapshotJson: JSON.stringify(profileSnapshot),
      fitBreakdownJson: JSON.stringify(fit),
      fitScore: fit.score,
      scoringVersion: fit.version,
      scoringStatus: useV3 ? 'provisional' : 'complete',
      ...(input.whyMessage ? { whyMessage: input.whyMessage } : {}),
      ...(customAnswers !== undefined ? { customAnswersJson: JSON.stringify(customAnswers) } : {}),
    });
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed/.test(e.message)) {
      throw ApiError.conflict('You have already applied to this role', 'ALREADY_APPLIED');
    }
    throw e;
  }

  // v3: kick the background AI-evidence finalization (no-op without an LLM key; never blocks the apply).
  if (useV3) scheduleAiFinalization(db, application.id, client);

  const email = candidateRow.email ?? profileSnapshot.email;
  // Confirmation to the candidate — attributed to the role's TIR entity when set (point 5).
  emitNotification(
    db,
    { type: 'application.confirmed' },
    {
      to: email,
      roleTitle: roleRow.title,
      applicationId: application.id,
      tirEntity: roleRow.tir_entity,
      notificationsOptOut: profileSnapshot.provenance?.notificationsOptOut === true,
    },
  );

  // Point 4 — notify the TIR who owns this role that a new candidate applied. Internal (not suppressed
  // by the candidate's opt-out); a no-op if the role has no owner or the owner has no email.
  if (roleRow.created_by) {
    const owner = findUserById(db, roleRow.created_by);
    if (owner?.email) {
      const candidateName =
        [profileSnapshot.firstName, profileSnapshot.lastName].filter(Boolean).join(' ').trim() ||
        null;
      emitNotification(
        db,
        { type: 'application.received' },
        {
          to: owner.email,
          roleTitle: roleRow.title,
          applicationId: application.id,
          candidateName,
        },
      );
    }
  }

  writeAudit(db, {
    actorId: candidateId,
    persona: 'candidate',
    action: 'application.created',
    entityType: 'application',
    entityId: application.id,
    payload: { roleId: input.roleId, via: 'profile_apply', score: fit.score },
  });

  return rowToApplication(application);
}

// ───────────────────────────── candidate reads ─────────────────────────────

/** The calling candidate's own applications, newest first (contract `listMyApplications`, 2.B.4). */
export function listMyApplications(db: Db, candidateId: string): Application[] {
  return findApplicationsForCandidate(db, candidateId).map(rowToApplication);
}

// ───────────────────────────── HR reads ─────────────────────────────

/**
 * The FIT-ranked list of a role's applications (HR ApplicationsReceived). 404 if the role is unknown.
 * Default sort is `fit` (highest score first); quick-apply / profile-incomplete rows are pushed below
 * every genuinely-scored application by the repo regardless of sort (a placeholder 0 is not a real low
 * score — see `listApplicationsForRole`). Each item carries its stored `fit` breakdown + the redacted
 * candidate summary. The UI renders these verbatim (invariant #3).
 */
export function listRoleApplications(
  db: Db,
  principal: Principal,
  roleId: string,
  opts: { sort?: 'fit' | 'recent'; status?: ApplicationStatus },
): ApplicationWithCandidate[] {
  const role = findRoleById(db, roleId);
  if (!role) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only read applications to a role they own (else 404).
  const ownerScope = ownerScopeForPrincipal(principal);
  if (ownerScope && role.created_by !== ownerScope) throw ApiError.notFound('Role not found');
  const rows = listApplicationsForRole(db, roleId, {
    sort: opts.sort ?? 'fit',
    ...(opts.status ? { status: opts.status } : {}),
  });
  return rows.map((row) => ({
    ...rowToApplicationWithCandidate(row, findCandidateById(db, row.candidate_id)),
    flags: applicationFlags(db, row), // CONTEXT flags for HR — never affect the score.
  }));
}

/**
 * The HR global Applications-Received list (CS2.6): every application across all roles, FIT-ranked and
 * paginated, with optional role/status filters. Returns `{ items, total }` (total for pagination). Same
 * honest incomplete-last ordering as the per-role list. The UI groups the flat list by role for display.
 */
export function listAllApplications(
  db: Db,
  principal: Principal,
  opts: {
    sort?: 'fit' | 'recent';
    roleId?: string;
    status?: ApplicationStatus;
    limit: number;
    offset: number;
  },
): { items: ApplicationWithCandidate[]; total: number } {
  // TIR isolation: a TIR sees only applications to roles they own; HR sees all.
  const ownerScope = ownerScopeForPrincipal(principal);
  const { rows, total } = listAllApplicationsRepo(db, {
    sort: opts.sort ?? 'fit',
    ...(opts.roleId ? { roleId: opts.roleId } : {}),
    ...(opts.status ? { status: opts.status } : {}),
    ...(ownerScope ? { ownerScope } : {}),
    limit: opts.limit,
    offset: opts.offset,
  });
  const items = rows.map((row) => ({
    ...rowToApplicationWithCandidate(row, findCandidateById(db, row.candidate_id)),
    flags: applicationFlags(db, row),
  }));
  return { items, total };
}

/**
 * A single application. HR may read any; a candidate may read ONLY their own (else 403 — never leak
 * another candidate's data, invariant #8). 404 if unknown. Returns the with-candidate shape (the
 * candidate summary is redacted; private CTC stays on the snapshot).
 */
export function getApplication(
  db: Db,
  principal: Principal,
  applicationId: string,
): ApplicationWithCandidate {
  const row = findApplicationById(db, applicationId);
  if (!row) throw ApiError.notFound('Application not found');
  if (principal.persona === 'candidate' && row.candidate_id !== principal.candidateId) {
    throw ApiError.forbidden('You can only read your own applications');
  }
  // TIR isolation: a TIR can only read an application to a role they own (else 404).
  const ownerScope = ownerScopeForPrincipal(principal);
  if (ownerScope) {
    const role = findRoleById(db, row.role_id);
    if (!role || role.created_by !== ownerScope) throw ApiError.notFound('Application not found');
  }
  const base = rowToApplicationWithCandidate(row, findCandidateById(db, row.candidate_id));
  // Flags are HR-facing CONTEXT — a candidate never sees flags about their own application.
  return principal.persona === 'candidate' ? base : { ...base, flags: applicationFlags(db, row) };
}

// ───────────────────────────── HR decision ─────────────────────────────

/**
 * HR decides an application: sets status (`reviewed`/`shortlisted`/`rejected`/`hired`) and the matching
 * stage together via the SHARED transition machine (application-transitions.ts) — the same one the
 * pipeline-move endpoint uses, so status and stage always agree and legality is enforced identically
 * from either path. FIT never sets these (invariant #2); the FIT snapshot is untouched. An illegal
 * transition (e.g. rejected → hired) is rejected 422. The automated candidate email fires ONLY on an
 * actual status TRANSITION (invariant #9): a no-op decision re-writes nothing and re-sends nothing.
 * Writes an audit row. Returns the updated `Application`.
 */
export function decideApplication(
  db: Db,
  actor: Principal,
  applicationId: string,
  decision: { status: 'reviewed' | 'shortlisted' | 'rejected' | 'hired'; note?: string },
): Application {
  const row = findApplicationById(db, applicationId);
  if (!row) throw ApiError.notFound('Application not found');
  // TIR isolation: a TIR can only decide on an application to a role they own (else 404).
  const ownerScope = ownerScopeForPrincipal(actor);
  if (ownerScope) {
    const role = findRoleById(db, row.role_id);
    if (!role || role.created_by !== ownerScope) throw ApiError.notFound('Application not found');
  }

  const fromStatus = row.status as ApplicationStatus;
  const isTransition = fromStatus !== decision.status;
  // Enforce the shared status machine (shortlisted→hired legal; rejected/hired terminal). A no-op is
  // allowed by the guard and simply changes nothing below.
  assertLegalStatusTransition(fromStatus, decision.status);
  const stage = STATUS_TO_STAGE[decision.status];

  const updated = isTransition
    ? updateApplicationStatusStage(db, applicationId, decision.status, stage)!
    : row;

  // Notify + audit only on a real transition — a no-op decision changes nothing and must not re-send
  // (invariant #9). The bus is the delivery seam; exactly-once lives here, at the emit decision.
  if (isTransition) {
    const notify = notifyEventForStatus(decision.status);
    if (notify) {
      const roleRow = findRoleById(db, row.role_id);
      const candidateRow = findCandidateById(db, row.candidate_id);
      const optOut = candidateRow
        ? (JSON.parse(candidateRow.profile_json) as CandidateProfile).provenance
            ?.notificationsOptOut === true
        : false;
      emitNotification(
        db,
        { type: notify },
        {
          to: candidateRow?.email,
          roleTitle: roleRow?.title ?? 'a role',
          applicationId,
          tirEntity: roleRow?.tir_entity,
          notificationsOptOut: optOut,
        },
      );
    }
    writeAudit(db, {
      actorId: actor.userId ?? null,
      persona: actor.persona,
      action: `application.${decision.status}`,
      entityType: 'application',
      entityId: applicationId,
      payload: {
        from: row.status,
        to: decision.status,
        ...(decision.note ? { note: decision.note } : {}),
      },
    });
  }

  return rowToApplication(updated);
}

// ───────────────────────────── re-score on go-live ─────────────────────────────

/**
 * Re-score a candidate's still-open applications after they build a live profile. Called from the
 * candidate go-live flow (2.A.2): a quick-apply landed a profile-incomplete placeholder; once the
 * candidate is live we can compute a real FIT breakdown, so we overwrite the FIT snapshot (the sole
 * sanctioned post-create FIT mutation) for every un-decided application. Decided (shortlisted/
 * rejected) applications are left frozen — a human already acted on the placeholder. Only rows whose
 * role is still live are re-scored (a closed role can't be re-evaluated). Best-effort per row; writes
 * one audit row per re-score. Returns the count re-scored.
 */
export function rescoreOpenApplicationsForCandidate(db: Db, candidateId: string): number {
  const candidateRow = findCandidateById(db, candidateId);
  if (!candidateRow || candidateRow.status !== 'live') return 0;

  const profile = JSON.parse(candidateRow.profile_json) as CandidateProfile;
  const openApps = findOpenApplicationsForCandidate(db, candidateId);
  let rescored = 0;

  for (const app of openApps) {
    const roleRow = findRoleById(db, app.role_id);
    if (!roleRow || roleRow.status !== 'live') continue;
    const fit = scoreCandidateV1(profileToScorable(profile), roleToScorable(roleRow));
    updateApplicationScore(db, app.id, {
      profileSnapshotJson: JSON.stringify(profile),
      fitBreakdownJson: JSON.stringify(fit),
      fitScore: fit.score,
      scoringVersion: fit.version,
    });
    writeAudit(db, {
      actorId: candidateId,
      persona: 'candidate',
      action: 'application.rescored',
      entityType: 'application',
      entityId: app.id,
      payload: { roleId: app.role_id, score: fit.score, reason: 'profile_went_live' },
    });
    rescored += 1;
  }
  return rescored;
}
