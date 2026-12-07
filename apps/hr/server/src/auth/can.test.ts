import { describe, expect, it } from 'vitest';
import { CAN, capabilitiesFor, isPersonaEnabled, personaCan } from './can.js';

describe('CAN map', () => {
  it('defines all six personas', () => {
    expect(Object.keys(CAN).sort()).toEqual(
      ['candidate', 'finance', 'hiring_manager', 'hr', 'interviewer', 'marketing'].sort(),
    );
  });

  it('enables hiring_manager, hr, candidate; keeps finance/interviewer/marketing disabled', () => {
    expect(isPersonaEnabled('hiring_manager')).toBe(true); // CS3: enabled
    expect(isPersonaEnabled('hr')).toBe(true);
    expect(isPersonaEnabled('candidate')).toBe(true);
    expect(isPersonaEnabled('finance')).toBe(false); // 1.18.0: the approver persona was retired
    expect(isPersonaEnabled('interviewer')).toBe(false);
    expect(isPersonaEnabled('marketing')).toBe(false);
  });

  it('grants the TIR hiring manager a FULL HR-equivalent capability set (data isolation does the scoping)', () => {
    // A TIR now runs a full portal — same surfaces as HR. Isolation to "my roles only" is a DATA-layer
    // filter (ownerScope), NOT a capability restriction, so the TIR holds the whole set.
    for (const cap of [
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
    ] as const) {
      expect(personaCan('hiring_manager', cap)).toBe(true);
    }
    // The ONE thing a TIR must never hold: the finance package side (`approve_role`, finance-only).
    expect(personaCan('hiring_manager', 'approve_role')).toBe(false);
  });

  it('grants hr the catalogue/edit/publish + pool/decision caps; NOT authoring or submit (CS3)', () => {
    expect(personaCan('hr', 'view_roles')).toBe(true);
    expect(personaCan('hr', 'edit_role')).toBe(true);
    expect(personaCan('hr', 'transition_role')).toBe(true);
    expect(personaCan('hr', 'publish_website')).toBe(true);
    expect(personaCan('hr', 'decide_application')).toBe(true);
    // CS3: HR no longer authors (create_role) nor submits (submit_role) — those are the hiring manager's.
    expect(personaCan('hr', 'create_role')).toBe(false);
    expect(personaCan('hr', 'submit_role')).toBe(false);
    // HR never owns the package (finance-only `approve_role`).
    expect(personaCan('hr', 'approve_role')).toBe(false);
    // candidate self-service.
    expect(personaCan('candidate', 'apply')).toBe(true);
    expect(personaCan('candidate', 'manage_own_profile')).toBe(true);
    expect(personaCan('candidate', 'create_role')).toBe(false);
  });

  it('grants finance NO capabilities (1.18.0: the approver persona is retired + disabled)', () => {
    expect(isPersonaEnabled('finance')).toBe(false);
    expect(capabilitiesFor('finance')).toEqual([]);
    // The old approval capabilities are gone for finance too.
    expect(personaCan('finance', 'review_role')).toBe(false);
    expect(personaCan('finance', 'approve_role')).toBe(false);
  });

  it('does not grant the (retired) approval capabilities to ANY persona', () => {
    for (const cap of ['review_role', 'approve_role'] as const) {
      expect(personaCan('hr', cap)).toBe(false);
      expect(personaCan('finance', cap)).toBe(false);
      expect(personaCan('candidate', cap)).toBe(false);
      expect(personaCan('hiring_manager', cap)).toBe(false);
    }
  });

  it('still defines capabilities for disabled personas (so v1.1 enablement is additive)', () => {
    expect(capabilitiesFor('hiring_manager').length).toBeGreaterThan(0);
    expect(capabilitiesFor('marketing')).toContain('publish_website');
  });
});
