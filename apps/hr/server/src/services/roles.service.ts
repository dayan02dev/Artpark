/**
 * Roles orchestration — create/edit/transition/publish + the HR & public reads. NO SQL here (repos
 * own it) and NO HTTP wiring (routes handle status/validation); this layer validates domain rules,
 * serialises the JD/salary blobs, drives the lifecycle state machine, writes audit rows (invariant
 * #7), and returns contract shapes via the row mappers.
 *
 * Domain rules enforced here (beyond zod's shape checks):
 *   • subFamily, when given, must belong to jobFamily per the WTW taxonomy (422) — the contract's
 *     flat enums can't express the nesting, so it lives in @artpark/shared-types/taxonomy.
 *   • Lifecycle transitions follow the state machine (see LEGAL_TRANSITIONS). `submitted`/`approved`
 *     are set ONLY by the finance approval flow (`/submit`, `/approval`), never by `/transition`
 *     (422 if attempted), so the approval side effects can't be bypassed. `draft→live` is NOT a
 *     transition — publishing a finance-`approved` role is the only path to live (FIN.2 gate).
 *   • publish requires status `approved` (422 NOT_APPROVED) and rejects any social channel (422, v1.1).
 *   • a MATERIAL edit (title/family/sub/experience/band/JD bullets) to an approved/live role reverts
 *     it to `submitted` for re-approval (see updateRole + the re-approval guard).
 */
import type {
  Role,
  PublicRole,
  RoleCreate,
  RoleUpdate,
  RoleStatus,
  RoleJD,
  SalaryBand,
  RoleApprovalRound,
  CustomQuestion,
  CustomQuestionInput,
} from '@artpark/shared-types';
import { isValidFamilySubPair } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { newId } from '../db/ids.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import type { Persona } from '../auth/principal.js';
import { rowToRole, rowToPublicRole } from '../db/role-mappers.js';
import { rowToApprovalRound, rowToApprovalSummary } from '../db/role-approval-mappers.js';
import { materialHash, type MaterialFields } from './role-material-hash.js';
import {
  insertRole,
  findRoleById,
  listRoles as listRolesRepo,
  listLiveRoles,
  findLiveRoleById,
  updateRole as updateRoleRepo,
  setRoleStatus,
  setRoleStatusAndWebsite,
  setRoleApproved,
  setRoleStatusClearingApproval,
  deleteRoleCascade,
  type RoleRowWithCounts,
  type RoleWriteFields,
} from '../repositories/roles.repo.js';
import {
  listRoundsForRole,
  latestRoundForRole,
  latestRoundsForRoles,
  type RoleApprovalRow,
} from '../repositories/role-approvals.repo.js';
import {
  findUsersByPersona,
  findUserById,
  findUserNamesByIds,
} from '../repositories/users.repo.js';
import { sendMail } from '../integrations/mailer.js';
import { roleApprovedForHr } from '../integrations/email-templates.js';

/** Format a band pair as a human label for a notification (e.g. "INR 20–32 LPA"). */
function bandLabelFor(min: number | null, max: number | null): string {
  if (min === null || max === null) return 'an unspecified band';
  return `INR ${min}–${max} LPA`;
}

/** The acting staff member, for audit rows + capability-scoped edit-window checks (CS3). */
export interface Actor {
  userId: string;
  persona: Persona;
  /** The principal's capabilities — used to distinguish the author (HM) from HR in edit windows. */
  capabilities?: readonly string[];
}

/**
 * TIR data-isolation: the owner filter for a staff actor's role/application/pipeline reads.
 *
 *   • a TIR (`hiring_manager`) → their own user id → they see/act on ONLY roles they own.
 *   • HR (and any other all-seeing staff persona) → undefined → NO filter (sees everything).
 *
 * This is the ONE place the "whose data can this actor see" rule is decided; every scoped read passes
 * the result into the repo layer. HR's cross-TIR view is preserved by returning undefined.
 */
export function ownerScopeFor(actor: Actor): string | undefined {
  return actor.persona === 'hiring_manager' ? actor.userId : undefined;
}

/**
 * Role lifecycle state machine for the GENERIC `POST /roles/:id/transition` endpoint. Keys are the
 * current status; values are the statuses reachable via that endpoint. The approval-flow transitions
 * (draft→submitted, submitted→approved/draft, approved→live) do NOT live here — they are driven by the
 * dedicated `/submit`, `/approval`, and `/publish` endpoints so their side effects (rounds, band,
 * hash, notifications) always fire. `/transition` covers the operational moves around them:
 *   • a `submitted` or `approved` role can be pulled back to `draft` (HR abandons the requisition), or
 *     `closed`.
 *   • `live`/`paused` toggle and close as before. `closed` is terminal.
 * `draft→live` is intentionally absent — publishing (a finance-approved role) is the only path to live.
 */
const LEGAL_TRANSITIONS: Readonly<Record<string, readonly RoleStatus[]>> = {
  draft: ['closed'],
  submitted: ['draft', 'closed'],
  approved: ['draft', 'closed'],
  live: ['paused', 'closed'],
  paused: ['live', 'closed'],
  closed: [],
};

/**
 * `submitted`/`approved` are NOT directly settable through `/transition` — they are outcomes of the
 * finance approval endpoints (`/submit`, `/approval`). Setting them via the generic transition is
 * rejected so the approval side effects can never be bypassed.
 */
const APPROVAL_ONLY_TARGETS: readonly RoleStatus[] = ['submitted', 'approved'];

/** LPA min/max columns from a SalaryBand (null pair when the band is absent). */
function bandColumns(band: SalaryBand | undefined): { min: number | null; max: number | null } {
  return { min: band?.min ?? null, max: band?.max ?? null };
}

/**
 * The re-approval snapshot of a role row (CS3.3: the PACKAGE only). Finance approves the salary band;
 * the guard tracks only that band, so a JD/title/family/experience edit never re-triggers approval.
 */
function materialFieldsOf(row: RoleRowWithCounts): MaterialFields {
  const salaryBand = row.salary_band_json ? (JSON.parse(row.salary_band_json) as SalaryBand) : null;
  return { salaryBand };
}

/** The material hash of a role row as it currently stands. */
function currentMaterialHash(row: RoleRowWithCounts): string {
  return materialHash(materialFieldsOf(row));
}

/**
 * Map a role row to the contract `Role`, ENRICHED with its approval context: `latestApproval` (the
 * latest round summary) and `needsReapproval` (true when a live/approved role's material fields have
 * drifted from its approval snapshot — normally false because a material edit reverts to `submitted`,
 * but computed defensively). A single latest-round lookup; callers with many roles use `enrichRoles`.
 */
function enrichRole(db: Db, row: RoleRowWithCounts): Role {
  const latest = latestRoundForRole(db, row.id);
  const ownerName = row.created_by ? (findUserById(db, row.created_by)?.name ?? null) : null;
  return applyApprovalEnrichment(row, latest, ownerName);
}

/** Enrich a page of roles with one batched latest-round + owner-name query (no N+1). */
function enrichRoles(db: Db, rows: RoleRowWithCounts[]): Role[] {
  const latestByRole = latestRoundsForRoles(
    db,
    rows.map((r) => r.id),
  );
  // Resolve the owning TIR names for all rows in one query (admin "posted by" labels).
  const ownerNames = findUserNamesByIds(
    db,
    rows.map((r) => r.created_by).filter((id): id is string => id !== null),
  );
  return rows.map((r) =>
    applyApprovalEnrichment(
      r,
      latestByRole.get(r.id),
      r.created_by ? (ownerNames.get(r.created_by) ?? null) : null,
    ),
  );
}

/** Attach `latestApproval` + `needsReapproval` to a mapped role from its latest round row. */
function applyApprovalEnrichment(
  row: RoleRowWithCounts,
  latest: RoleApprovalRow | undefined,
  ownerName?: string | null,
): Role {
  const role = rowToRole(row, ownerName);
  if (latest) role.latestApproval = rowToApprovalSummary(latest);
  // needsReapproval: an approved/live role whose material fields no longer match the approval
  // snapshot. The guard normally reverts such an edit to `submitted`, so this is a defensive read.
  if (
    (row.status === 'approved' || row.status === 'live') &&
    row.approved_material_hash !== null &&
    row.approved_material_hash !== currentMaterialHash(row)
  ) {
    role.needsReapproval = true;
  }
  return role;
}

/** Serialise a JD object to its column string, or null when absent. */
function jdColumn(jd: RoleJD | undefined): string | null {
  return jd === undefined ? null : JSON.stringify(jd);
}

/** Serialise a salary band to its column string, or null when absent. */
function salaryColumn(band: SalaryBand | undefined): string | null {
  return band === undefined ? null : JSON.stringify(band);
}

/** Serialise a skill list to its column string, or null when absent (empty array stays as `[]`). */
function skillsColumn(skills: string[] | undefined): string | null {
  return skills === undefined ? null : JSON.stringify(skills);
}

const CHOICE_TYPES = new Set(['single_choice', 'multi_select']);

/**
 * Normalise + serialise the TIR's custom questions to the column string, or null when absent.
 * Assigns a stable id to each new question (`newId('q')`) and PRESERVES an existing id so edits keep
 * the id candidate answers reference. Drops `options` for non-choice types and requires ≥1 option for
 * choice types (else 422). Trims labels/options. An empty array serialises to `[]` (questions cleared).
 */
function customQuestionsColumn(questions: CustomQuestionInput[] | undefined): string | null {
  if (questions === undefined) return null;
  const normalized: CustomQuestion[] = questions.map((q) => {
    const label = q.label.trim();
    if (!label) throw ApiError.unprocessable('A custom question needs a label', 'INVALID_QUESTION');
    const isChoice = CHOICE_TYPES.has(q.type);
    let options: string[] | undefined;
    if (isChoice) {
      options = (q.options ?? []).map((o) => o.trim()).filter((o) => o.length > 0);
      if (options.length < 1) {
        throw ApiError.unprocessable(
          `Question "${label}" needs at least one option`,
          'INVALID_QUESTION',
        );
      }
    }
    return {
      id: q.id ?? newId('q'),
      label,
      type: q.type,
      required: q.required ?? false,
      ...(options !== undefined ? { options } : {}),
    };
  });
  return JSON.stringify(normalized);
}

/**
 * Reject a create/update whose subFamily doesn't belong to its jobFamily. On update, `family` may be
 * the incoming value OR the role's existing one (so changing only subFamily still validates against
 * the stored family). A subFamily with no family in scope is rejected — it can't be validated.
 */
function assertFamilyPair(family: string | undefined, sub: string | undefined): void {
  if (sub === undefined) return;
  if (family === undefined) {
    throw ApiError.unprocessable('subFamily requires a jobFamily', 'INVALID_TAXONOMY');
  }
  if (!isValidFamilySubPair(family, sub)) {
    throw ApiError.unprocessable(
      `subFamily "${sub}" does not belong to jobFamily "${family}"`,
      'INVALID_TAXONOMY',
    );
  }
}

/** Create a draft role from the PostRole payload. Validates the taxonomy pair; writes an audit row. */
export function createRole(db: Db, actor: Actor, input: RoleCreate): Role {
  assertFamilyPair(input.jobFamily, input.subFamily);

  // Copy the owning TIR's company label + overview onto the role so the careers card/detail + emails
  // present it as the TIR company (null for a non-TIR author → plain "ARTPARK").
  const owner = actor.userId ? findUserById(db, actor.userId) : undefined;

  const row = insertRole(db, {
    title: input.title,
    team: input.team ?? null,
    location: input.location ?? null,
    work_mode: input.workMode,
    job_type: input.jobType,
    experience: input.experience,
    job_family: input.jobFamily,
    sub_family: input.subFamily ?? null,
    jd_json: jdColumn(input.jd),
    custom_questions_json: customQuestionsColumn(input.customQuestions),
    required_skills_json: skillsColumn(input.requiredSkills),
    nice_to_have_skills_json: skillsColumn(input.niceToHaveSkills),
    salary_band_json: salaryColumn(input.salaryBand),
    created_by: actor.userId,
    tir_entity: owner?.tir_entity ?? null,
    tir_overview: owner?.tir_overview ?? null,
  });

  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.created',
    entityType: 'role',
    entityId: row.id,
    payload: { title: row.title, jobFamily: row.job_family },
  });
  return enrichRole(db, row);
}

/**
 * List roles, optional status filter, paginated, enriched with each role's latest approval.
 * Owner-scoped: a TIR sees only their own roles; HR sees all (see `ownerScopeFor`).
 */
export function listRoles(
  db: Db,
  actor: Actor,
  opts: { status?: RoleStatus; limit: number; offset: number },
): { items: Role[]; total: number } {
  const ownerScope = ownerScopeFor(actor);
  const { items, total } = listRolesRepo(db, { ...opts, ...(ownerScope ? { ownerScope } : {}) });
  return { items: enrichRoles(db, items), total };
}

/**
 * Get one role, any status. 404 if absent OR not visible to the actor (a TIR requesting a role they
 * don't own gets 404 — they can't even learn it exists). HR sees any role.
 */
export function getRole(db: Db, actor: Actor, id: string): Role {
  const row = findRoleById(db, id);
  if (!row) throw ApiError.notFound('Role not found');
  const ownerScope = ownerScopeFor(actor);
  if (ownerScope && row.created_by !== ownerScope) throw ApiError.notFound('Role not found');
  return enrichRole(db, row);
}

/**
 * Partially update an editable role. A role that is `closed` is immutable (422). Validates the
 * resulting family/subFamily pair against the effective family. Writes an audit row.
 *
 * CS3 EDIT WINDOWS (who edits when):
 *   • the hiring manager (`create_role`) edits its own DRAFT — full authoring; a `submitted` role is
 *     locked (awaiting finance) and an approved/live one is HR's, so HM editing those → 422.
 *   • HR (no `create_role`) edits an APPROVED or LIVE role's JD/requirements freely — never a draft.
 *
 * RE-APPROVAL GUARD (CS3.3 — narrowed to the PACKAGE only): the only edit that re-triggers approval is
 * a change to the salary BAND. On an approved/live role, if the band changed the role REVERTS to
 * `submitted` (finance must re-approve the money) and a fresh round opens; a JD/title/family/experience
 * edit leaves the status + approval untouched (this is the key CS3 change from FIN.2's wider guard).
 */
export function updateRole(db: Db, actor: Actor, id: string, input: RoleUpdate): Role {
  const existing = findRoleById(db, id);
  if (!existing) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only edit a role they own (others are invisible → 404).
  const ownerScope = ownerScopeFor(actor);
  if (ownerScope && existing.created_by !== ownerScope) throw ApiError.notFound('Role not found');
  if (existing.status === 'closed') {
    throw ApiError.unprocessable('A closed role cannot be edited', 'ROLE_IMMUTABLE');
  }

  // Edit-window enforcement, gated on OWNERSHIP (not the `create_role` capability). Under the
  // direct-TIR-publish model a TIR owns their role end-to-end (draft → live), so an owner-scoped
  // editor (a TIR, verified above to own this role) may edit it at ANY status except the two that are
  // genuinely locked: `closed` (immutable, handled above) and `submitted` (finance is deciding — no
  // one edits it). HR (unscoped) keeps the approved/live-only window it always had. The old check used
  // `has('create_role')` to mean "drafts-only author", but a TIR holds that capability for the role's
  // whole life, which wrongly 422'd every edit to their own approved/live role.
  const status = existing.status;
  if (ownerScope) {
    // TIR (owner of this role): locked only while submitted; otherwise editable (draft/approved/live).
    if (status === 'submitted') {
      throw ApiError.unprocessable(
        'A submitted role is locked while finance reviews it',
        'NOT_EDITABLE',
      );
    }
  } else {
    // HR (and any other unscoped editor): only an approved or live role.
    if (status !== 'approved' && status !== 'live') {
      throw ApiError.unprocessable(
        `HR can only edit an approved or live role (this one is ${status})`,
        'NOT_EDITABLE',
      );
    }
  }

  // Effective family/sub after the patch — a sub set without a family in the patch validates against
  // the stored family; clearing family (to null) is not expressible via RoleUpdate, so undefined
  // means "unchanged".
  const effectiveFamily = input.jobFamily ?? existing.job_family;
  const effectiveSub = input.subFamily ?? existing.sub_family ?? undefined;
  assertFamilyPair(effectiveFamily, effectiveSub);

  const fields: RoleWriteFields = {};
  if (input.title !== undefined) fields.title = input.title;
  if (input.team !== undefined) fields.team = input.team;
  if (input.location !== undefined) fields.location = input.location;
  if (input.workMode !== undefined) fields.work_mode = input.workMode;
  if (input.jobType !== undefined) fields.job_type = input.jobType;
  if (input.experience !== undefined) fields.experience = input.experience;
  if (input.jobFamily !== undefined) fields.job_family = input.jobFamily;
  if (input.subFamily !== undefined) fields.sub_family = input.subFamily;
  if (input.jd !== undefined) fields.jd_json = jdColumn(input.jd);
  if (input.customQuestions !== undefined)
    fields.custom_questions_json = customQuestionsColumn(input.customQuestions);
  if (input.requiredSkills !== undefined)
    fields.required_skills_json = skillsColumn(input.requiredSkills);
  if (input.niceToHaveSkills !== undefined)
    fields.nice_to_have_skills_json = skillsColumn(input.niceToHaveSkills);
  if (input.salaryBand !== undefined) fields.salary_band_json = salaryColumn(input.salaryBand);

  const hashBefore = currentMaterialHash(existing);
  const row = updateRoleRepo(db, id, fields)!;
  const hashAfter = currentMaterialHash(row);
  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.updated',
    entityType: 'role',
    entityId: id,
    payload: { fields: Object.keys(fields) },
  });

  // Re-approval guard: a MATERIAL change to an approved/live role invalidates the approval.
  const wasApproved = existing.status === 'approved' || existing.status === 'live';
  if (wasApproved && hashAfter !== hashBefore) {
    return revertForReapproval(db, actor, row, existing.status);
  }
  return enrichRole(db, row);
}

/**
 * Revert an approved/live role to `submitted` after a BAND change (CS3.3 — only the package re-triggers),
 * opening a fresh approval round so the finance queue reflects that re-approval is required. The new
 * round's proposed band is the role's CURRENT authoritative band (the just-changed value). Clears the
 * stored approval hash. Publishing is blocked again until finance re-approves. Audited with the prior
 * status.
 *
 * Notifications (CS3.4): finance is notified (a role is back in their queue). HR is notified too — but
 * ONLY when HR wasn't the one who made the change (don't email someone about their own action). Since
 * only HR edits an approved/live role today, this normally suppresses the HR email; the check is
 * future-proof for any other editor.
 */
/**
 * 1.18.0: with no approver, a compensation-band change on an approved/live role no longer routes to an
 * approval queue. It simply re-snapshots the material hash against the NEW band and moves the role to
 * `approved` (re-publishable) — the editor (HR) owns the band. A live role drops back to `approved` so
 * HR consciously re-publishes the changed comp. Audited; no round, no approver notification.
 */
function revertForReapproval(
  db: Db,
  actor: Actor,
  row: RoleRowWithCounts,
  fromStatus: string,
): Role {
  const currentBand = row.salary_band_json
    ? (JSON.parse(row.salary_band_json) as SalaryBand)
    : undefined;
  const materialAtApproval = materialHash({
    ...materialFieldsOf(row),
    salaryBand: currentBand ?? null,
  });
  setRoleApproved(db, row.id, row.salary_band_json, materialAtApproval);
  const reapproved = findRoleById(db, row.id)!;
  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.reapproval_required',
    entityType: 'role',
    entityId: row.id,
    payload: { from: fromStatus, to: 'approved', reason: 'band_changed' },
  });
  return enrichRole(db, reapproved);
}

/**
 * Transition a role's lifecycle status via the v1 state machine. `submitted`/`approved` → 422
 * (v1.1-reserved). Any move not in LEGAL_TRANSITIONS for the current status → 422 INVALID_TRANSITION.
 * Moving out of `live`/`paused` (e.g. →paused, →closed) also clears the website flag so a non-live
 * role is never marked published. Writes an audit row.
 */
export function transitionRole(db: Db, actor: Actor, id: string, to: RoleStatus): Role {
  const existing = findRoleById(db, id);
  if (!existing) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only transition (pause/close) a role they own.
  const ownerScope = ownerScopeFor(actor);
  if (ownerScope && existing.created_by !== ownerScope) throw ApiError.notFound('Role not found');

  if (APPROVAL_ONLY_TARGETS.includes(to)) {
    throw ApiError.unprocessable(
      `Status "${to}" is set by the finance approval flow (use /submit or /approval), not /transition`,
      'INVALID_TRANSITION',
    );
  }
  const allowed = LEGAL_TRANSITIONS[existing.status] ?? [];
  if (!allowed.includes(to)) {
    throw ApiError.unprocessable(
      `Cannot transition a ${existing.status} role to ${to}`,
      'INVALID_TRANSITION',
    );
  }

  // `live` is the only status a public reader sees; leaving it must drop the website flag so a
  // paused/closed role disappears from the public site immediately (contract note on /transition).
  // Pulling a submitted/approved role back to `draft` also clears the approval snapshot (a new
  // requisition round will be needed to go live again).
  const row =
    to === 'live'
      ? setRoleStatus(db, id, to)!
      : to === 'draft'
        ? setRoleStatusClearingApproval(db, id, 'draft')!
        : setRoleStatusAndWebsite(db, id, to, false)!;

  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: `role.${to}`,
    entityType: 'role',
    entityId: id,
    payload: { from: existing.status, to },
  });
  return enrichRole(db, row);
}

/**
 * PERMANENTLY delete a role (and its applications/pipeline/narratives/evidence/marketing/approvals).
 * Unlike `transitionRole('closed')` (reversible archive), this is irreversible. TIR isolation: a TIR
 * may delete only a role they own (else 404 — they can't even learn it exists). HR may delete any.
 * Writes an audit row before the rows vanish. Idempotent-safe: a missing role is a 404.
 */
export function deleteRole(db: Db, actor: Actor, id: string): void {
  const existing = findRoleById(db, id);
  if (!existing) throw ApiError.notFound('Role not found');
  const ownerScope = ownerScopeFor(actor);
  if (ownerScope && existing.created_by !== ownerScope) throw ApiError.notFound('Role not found');

  // Audit BEFORE deleting (capture the title/status that's about to disappear).
  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.deleted',
    entityType: 'role',
    entityId: id,
    payload: { title: existing.title, status: existing.status },
  });
  deleteRoleCascade(db, id);
}

/** The publish request shape (validated to this in the route). Social is v1.1-only. */
export interface PublishInput {
  website: boolean;
  social?: { linkedin?: boolean | undefined; twitter?: boolean | undefined };
}

/**
 * Publish a role to the website: sets status `live` + website `true` atomically. `website` must be
 * true (400 otherwise); any social channel true → 422 (v1.1). Requires a publishable JD summary.
 * Idempotent on an already-live role. Writes an audit row. Returns the contract `PublishResult`.
 */
export function publishRole(
  db: Db,
  actor: Actor,
  id: string,
  input: PublishInput,
): { role: Role; publicUrl: string } {
  const existing = findRoleById(db, id);
  if (!existing) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only publish a role they own.
  const ownerScope = ownerScopeFor(actor);
  if (ownerScope && existing.created_by !== ownerScope) throw ApiError.notFound('Role not found');

  if (input.website !== true) {
    throw ApiError.badRequest('website must be true to publish');
  }
  if (input.social && (input.social.linkedin || input.social.twitter)) {
    throw ApiError.unprocessable('Social publishing is not available in v1', 'SOCIAL_NOT_IN_V1');
  }
  if (existing.status === 'closed') {
    throw ApiError.unprocessable('A closed role cannot be published', 'ROLE_IMMUTABLE');
  }
  // FINANCE GATE (FIN.2): only a finance-`approved` role may be published. This is server-enforced —
  // the gate must not be UI-only. An already-`live` role is idempotently re-publishable (it was
  // approved to get live); everything else (draft/submitted/paused) is blocked.
  if (existing.status !== 'approved' && existing.status !== 'live') {
    throw ApiError.unprocessable(
      `A role must be finance-approved before publishing (current status: ${existing.status})`,
      'NOT_APPROVED',
    );
  }
  // A live role needs a one-line summary — the public JobDetail leads with it.
  const jd = existing.jd_json ? (JSON.parse(existing.jd_json) as RoleJD) : undefined;
  if (!jd?.summary || jd.summary.trim() === '') {
    throw ApiError.unprocessable('A jd.summary is required to publish', 'JD_INCOMPLETE');
  }

  const row = setRoleStatusAndWebsite(db, id, 'live', true)!;
  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.published',
    entityType: 'role',
    entityId: id,
    payload: { from: existing.status, website: true },
  });
  return { role: enrichRole(db, row), publicUrl: `/roles/${id}` };
}

// ─────────────────────────── finance approval flow (FIN.2) ───────────────────────────

/** The package the hiring manager submits with when handing a role to HR. */
export interface SubmitInput {
  proposedBand: SalaryBand;
  notes?: string | undefined;
}

/** Statuses a role can be submitted-to-HR FROM (a fresh draft, or one pulled back to draft). */
const SUBMITTABLE_FROM: readonly string[] = ['draft'];

/**
 * A finished role leaves the author's hands with its band set. TWO paths, chosen by the actor's
 * capabilities (point 1 — TIR direct publish):
 *
 *   • TIR / owner (holds `publish_website`): the role is PUBLISHED DIRECTLY to `live` — the TIR's final
 *     action is Publish, not Submit-to-HR. The band they enter is authoritative and no HR handoff
 *     happens. (The operating guide's revised model.)
 *   • an author WITHOUT publish rights: the role goes to `approved` (ready) and HR is notified to
 *     publish it — the earlier hand-to-HR flow, kept so the model is additive, not a hard cutover.
 *
 * Either way the band is written and the material hash is snapshotted exactly as an approval used to,
 * so HR's later JD edits (which re-check the hash) still work. Only a `draft` role is submittable (422
 * otherwise); a publishable `jd.summary` is required. Writes an audit row.
 *
 * (Kept the operation id `submitRoleForApproval` for contract stability — the route/UI now call it
 * "Publish" for the TIR.)
 */
export function submitRoleForApproval(db: Db, actor: Actor, id: string, input: SubmitInput): Role {
  const existing = findRoleById(db, id);
  if (!existing) throw ApiError.notFound('Role not found');
  // TIR isolation: a TIR can only submit/publish a role they own.
  const submitOwnerScope = ownerScopeFor(actor);
  if (submitOwnerScope && existing.created_by !== submitOwnerScope)
    throw ApiError.notFound('Role not found');
  if (!SUBMITTABLE_FROM.includes(existing.status)) {
    throw ApiError.unprocessable(
      `Only a draft role can be submitted (current status: ${existing.status})`,
      'NOT_SUBMITTABLE',
    );
  }
  const jd = existing.jd_json ? (JSON.parse(existing.jd_json) as RoleJD) : undefined;
  if (!jd?.summary || jd.summary.trim() === '') {
    throw ApiError.unprocessable('A jd.summary is required to submit', 'JD_INCOMPLETE');
  }

  // The author's band is authoritative. Write it + snapshot the material hash exactly as an approval
  // used to, so HR's later JD edits (which re-check the hash) still work.
  const band = input.proposedBand;
  const salaryBandJson = salaryColumn(band);
  const materialAtApproval = materialHash({
    ...materialFieldsOf(existing),
    salaryBand: band,
  });
  setRoleApproved(db, id, salaryBandJson, materialAtApproval);

  // Point 1 — a TIR (publish-capable author) publishes directly: approved → live + website on.
  const canPublish = actor.capabilities?.includes('publish_website') ?? false;
  const proposed = bandColumns(band);
  if (canPublish) {
    const row = setRoleStatusAndWebsite(db, id, 'live', true)!;
    writeAudit(db, {
      actorId: actor.userId,
      persona: actor.persona,
      action: 'role.published',
      entityType: 'role',
      entityId: id,
      payload: {
        from: existing.status,
        to: 'live',
        via: 'tir_direct_publish',
        band: { min: proposed.min, max: proposed.max },
        ...(input.notes ? { notes: input.notes } : {}),
      },
    });
    return enrichRole(db, row);
  }

  // Otherwise: hand to HR to publish (the earlier flow, retained for non-publishing authors).
  const row = findRoleById(db, id)!;
  writeAudit(db, {
    actorId: actor.userId,
    persona: actor.persona,
    action: 'role.submitted',
    entityType: 'role',
    entityId: id,
    payload: {
      from: existing.status,
      to: 'approved',
      band: { min: proposed.min, max: proposed.max },
      ...(input.notes ? { notes: input.notes } : {}),
    },
  });
  const bandLabel = bandLabelFor(proposed.min, proposed.max);
  for (const hr of findUsersByPersona(db, 'hr')) {
    const copy = roleApprovedForHr(existing.title, bandLabel);
    sendMail(db, { to: hr.email, subject: copy.subject, body: copy.body, kind: 'role_approved' });
  }
  return enrichRole(db, row);
}

// (Removed 1.18.0: the finance/approver decision flow — `ApprovalInput` + `decideRoleApproval`. The
// hiring manager now submits straight to HR (see submitRoleForApproval), so there is no approver
// decision. The approval-round ledger read below is kept for history.)

/** The full approval-round ledger for a role, oldest first. 404 if the role is absent. */
export function listRoleApprovals(db: Db, roleId: string): RoleApprovalRound[] {
  const role = findRoleById(db, roleId);
  if (!role) throw ApiError.notFound('Role not found');
  return listRoundsForRole(db, roleId).map(rowToApprovalRound);
}

// ─────────────────────────── public (unauthenticated) reads ───────────────────────────

/** List live public roles, optional jobFamily/workMode filters, paginated. */
export function listPublicRoles(
  db: Db,
  opts: { jobFamily?: string; workMode?: string; limit: number; offset: number },
): { items: PublicRole[]; total: number } {
  const { items, total } = listLiveRoles(db, opts);
  return { items: items.map(rowToPublicRole), total };
}

/** Get one live public role. 404 if absent or not live. */
export function getPublicRole(db: Db, id: string): PublicRole {
  const row = findLiveRoleById(db, id);
  if (!row) throw ApiError.notFound('Role not found');
  return rowToPublicRole(row);
}
