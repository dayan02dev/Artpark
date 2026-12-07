/**
 * THE CAN MAP — the server-side source of truth for RBAC (invariant #8). All six personas are
 * DEFINED; `hiring_manager`, `hr`, `finance`, and `candidate` are `enabled` (CS3 enabled the hiring
 * manager); `interviewer`/`marketing` stay disabled for v1.1. A token for a disabled persona is
 * rejected at the authorize layer with 403 + an audit row.
 *
 * `finance` (contract 1.7.0) is the compensation-approval persona: it reviews job-posting
 * requisitions HR submits, edits the JD + package, and approves/returns them. It is DELIBERATELY
 * scoped OUT of every candidate-facing surface — it holds NONE of `view_pool` /
 * `decide_application` / `manage_pipeline`, so `requireCapability` blocks finance (403 + audit) from
 * the pool, applications, suggested-matches, and pipeline routes. This is enforced here on the
 * server, not merely hidden in the finance UI (invariant #8).
 *
 * Structurally ported from the v8 hiring file's `CAN` object (hr/hiring_manager/interviewer/
 * marketing) plus the candidate persona. v8's fine-grained boolean flags collapse into the coarse
 * `Capability` set here; they are refined as endpoints land, but the enabled/disabled split and the
 * capability names are the stable contract of this task.
 */
import type { Capability, Persona } from './principal.js';

export interface PersonaPolicy {
  /** Whether this persona can authenticate/act in v1. Only hr + candidate are true. */
  enabled: boolean;
  /** Capabilities granted to the persona. */
  capabilities: readonly Capability[];
}

const CANDIDATE: PersonaPolicy = {
  enabled: true,
  capabilities: ['apply', 'manage_own_profile'],
};

// HR (CS3): no longer AUTHORS or SUBMITS JDs (that's the hiring manager). HR VIEWS the whole catalogue,
// EDITS the JD/requirements of an APPROVED role (the service blocks the package + gates to approved-only),
// TRANSITIONS roles (pause/close), PUBLISHES approved roles, and keeps the candidate pool / applications
// / pipeline. Neither `post_role`/`create_role` (authoring) nor `submit_role` (submission) is granted.
const HR: PersonaPolicy = {
  enabled: true,
  capabilities: [
    'view_roles',
    'edit_role',
    'transition_role',
    'publish_website',
    'view_pool',
    'decide_application',
    'comment_candidate',
    'manage_pipeline',
    'market_role',
    'view_fit_config',
  ],
};

// Finance (contract 1.7.0) — the compensation-approval persona. Enabled in v1. Scoped to the
// approval workflow ONLY: review the submitted-role queue/history and approve/return (band edits ride
// on approve-with-edits). CS3.6 removed finance's JD editor, so it no longer edits the JD/package
// directly. It intentionally holds NO candidate-facing capability (no view_pool / decide_application /
// manage_pipeline / apply / manage_own_profile), so the server-side capability guards block it from all
// candidate, application, and pipeline data.
// Finance / "Approver" — RETIRED (1.18.0). The approval step was removed: the hiring manager now
// submits a finished role straight to HR, who publishes it. The persona is kept DEFINED (so historical
// audit rows / tokens don't crash the type) but is DISABLED with NO capabilities — a finance token now
// 403s everywhere. `review_role`/`approve_role` are no longer granted to anyone.
const FINANCE: PersonaPolicy = {
  enabled: false,
  capabilities: [],
};

// Hiring Manager / TIR (CS3; TIR workflow point 1) — ENABLED. The role AUTHOR who now also PUBLISHES.
// The revised TIR model: the TIR drafts a JD (AI-from-prompt + manual edit) and publishes it directly
// to the careers site — no Submit-to-HR gate. So it now holds `publish_website` (its publish action
// sets the band + goes live in one step; see submitRoleForApproval). It still holds NONE of
// view_pool / decide_application / manage_pipeline / approve_role, so the server-side guards keep it off
// every candidate/application/pipeline surface and off the finance/package side. `edit_role` means
// editing its OWN draft (the service enforces draft-vs-approved: the author edits drafts, HR edits
// approved) — never another team's role.
// A TIR now runs a FULL hiring portal (same surfaces as HR), so it holds the whole capability set.
// The difference from HR is NOT in capabilities — it is DATA ISOLATION, enforced at the data layer:
// `ownerScopeFor` / `ownerScopeForPrincipal` restrict every role/application/pipeline/pool/dashboard
// read to roles the TIR owns (`created_by`). HR's identical capability set yields the org-wide view
// because its owner scope is undefined. So capabilities are the SAME; what each sees differs by owner.
const HIRING_MANAGER: PersonaPolicy = {
  enabled: true,
  capabilities: [
    'create_role',
    'view_roles',
    'edit_role',
    'submit_role',
    'transition_role',
    'publish_website',
    'view_pool',
    'decide_application',
    'manage_pipeline',
    'market_role',
    'view_fit_config',
    'comment_candidate',
  ],
};

const INTERVIEWER: PersonaPolicy = {
  enabled: false,
  capabilities: ['view_pool', 'comment_candidate'],
};

const MARKETING: PersonaPolicy = {
  enabled: false,
  // `market_role` (1.17.0) reserved here so enabling the marketing persona in v1.1 is additive; in v1
  // only HR holds it (the marketing persona stays disabled).
  capabilities: ['publish_website', 'market_role'],
};

/** The complete CAN map, keyed by persona. */
export const CAN: Readonly<Record<Persona, PersonaPolicy>> = {
  candidate: CANDIDATE,
  hr: HR,
  finance: FINANCE,
  hiring_manager: HIRING_MANAGER,
  interviewer: INTERVIEWER,
  marketing: MARKETING,
};

/** True when the persona is allowed to act in v1. */
export function isPersonaEnabled(persona: Persona): boolean {
  return CAN[persona]?.enabled ?? false;
}

/** The capabilities granted to a persona (empty for an unknown persona). */
export function capabilitiesFor(persona: Persona): readonly Capability[] {
  return CAN[persona]?.capabilities ?? [];
}

/** True when the persona holds the given capability. */
export function personaCan(persona: Persona, capability: Capability): boolean {
  return capabilitiesFor(persona).includes(capability);
}
