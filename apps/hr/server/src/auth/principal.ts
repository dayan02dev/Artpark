/**
 * The authenticated principal attached to each request, and the persona/capability vocabulary.
 *
 * `Persona` is the contract enum (candidate + the 4 staff personas). `Capability` is the coarse
 * server-side permission set the CAN map grants; it is refined as endpoints land, but the names
 * here are the stable ones later tasks build on. The UI mirrors these capabilities — it never
 * replaces the server-side check (invariant #8).
 */
import type { Persona as ContractPersona } from '@artpark/shared-types';

export type Persona = ContractPersona;

/** Coarse capabilities gating routes. Extended (not renamed) as real endpoints arrive. */
export type Capability =
  | 'apply' // candidate: apply to a role
  | 'manage_own_profile' // candidate: draft/go-live/read own profile
  // role authoring (CS3 split the old coarse `post_role` → finer caps for the HM→Finance→HR flow)
  | 'create_role' // hiring_manager: create a role draft + AI-draft JD/skills from a prompt
  | 'view_roles' // hiring_manager + hr: list roles + read a single role (the catalogue)
  | 'edit_role' // hiring_manager (own draft) + hr (post-approval JD/requirements) — never the package
  | 'submit_role' // hiring_manager: submit a role to finance for approval (moved off HR in CS3)
  | 'transition_role' // hr: operational lifecycle moves (pause/close/reopen) via /transition
  | 'publish_website' // hr: publish an approved role to the website
  | 'market_role' // hr (+ marketing later): syndicate a live role (marketing copy + posted status)
  | 'view_pool' // hr: read the candidate pool
  | 'decide_application' // hr: shortlist/reject
  | 'comment_candidate' // staff: post/read/delete internal comments on a candidate (contract 1.14.0)
  | 'manage_pipeline' // hr: move pipeline stages
  | 'view_fit_config' // hr: read the FIT config
  | 'review_role' // finance: view submitted roles + their approval queue/history
  | 'approve_role'; // finance: approve (incl. band edits), or return a submitted role

/** The principal derived from a verified token. */
export interface Principal {
  persona: Persona;
  /** users.id for staff personas. */
  userId?: string;
  /** candidates.id for the candidate persona. */
  candidateId?: string;
  /** The capabilities granted to this persona (from the CAN map). */
  capabilities: readonly Capability[];
}

/** The subject id regardless of persona (for audit actor_id). */
export function principalActorId(p: Principal): string | null {
  return p.userId ?? p.candidateId ?? null;
}

/**
 * TIR data-isolation owner filter for a staff principal (mirrors roles.service `ownerScopeFor`):
 *   • a TIR (`hiring_manager`) → their user id → scoped to roles/applications/candidates they own.
 *   • HR (or any other all-seeing staff) → undefined → no filter.
 * The single rule for "whose data can this principal see" across applications, pipeline and pool.
 */
export function ownerScopeForPrincipal(p: Principal): string | undefined {
  return p.persona === 'hiring_manager' ? p.userId : undefined;
}
