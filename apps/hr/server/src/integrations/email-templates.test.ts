/**
 * Email template tests (3.A.1). The templates are the single source of the automated candidate email
 * copy. These assert each renders a subject + body, interpolates the role title, and — critically —
 * carries NO secrets (a body must never leak CTC/FIT internals; treat every body as candidate-visible).
 */
import { describe, it, expect } from 'vitest';
import {
  applicationConfirmProfileApply,
  applicationShortlisted,
  applicationRejected,
  applicationHired,
  applicationReceivedForOwner,
} from './email-templates.js';

const ROLE = 'Perception Engineer';
const ALL = [
  applicationConfirmProfileApply(ROLE),
  applicationShortlisted(ROLE),
  applicationRejected(ROLE),
  applicationHired(ROLE),
];

describe('email templates', () => {
  it('every template renders a non-empty subject and body', () => {
    for (const email of ALL) {
      expect(email.subject.length).toBeGreaterThan(0);
      expect(email.body.length).toBeGreaterThan(0);
    }
  });

  it('interpolates the role title into decision emails', () => {
    expect(applicationShortlisted(ROLE).subject).toContain(ROLE);
    expect(applicationRejected(ROLE).subject).toContain(ROLE);
    expect(applicationHired(ROLE).subject).toContain(ROLE);
    expect(applicationShortlisted(ROLE).body).toContain(ROLE);
    expect(applicationRejected(ROLE).body).toContain(ROLE);
    expect(applicationHired(ROLE).body).toContain(ROLE);
  });

  it('the application confirmation acknowledges the role and promises follow-up (CS3.5: single variant)', () => {
    const profile = applicationConfirmProfileApply(ROLE);
    expect(profile.subject).toMatch(/received your application/i);
    expect(profile.body).toContain(ROLE);
    expect(profile.body).toMatch(/next steps/i);
  });

  it('never leaks secrets — no CTC/salary/FIT/score terms in any body', () => {
    // The role title here is benign; render with a title that would surface a substring bug too.
    for (const email of [...ALL, applicationShortlisted('CTC Analyst')]) {
      const body = email.body.toLowerCase();
      expect(body).not.toMatch(/lpa|expected ctc|current ctc|fit score|\bscore\b|salary band/);
    }
  });

  // Point 5 — TIR/entity customization: when a role carries a TIR entity, candidate copy names it; with
  // no entity it falls back to plain "ARTPARK" (never an empty/"undefined" team name).
  describe('TIR entity customization (point 5)', () => {
    const ENTITY = 'BlueForge';
    it('names the TIR entity in candidate copy when provided', () => {
      expect(applicationConfirmProfileApply(ROLE, ENTITY).body).toContain(ENTITY);
      expect(applicationShortlisted(ROLE, ENTITY).body).toContain(ENTITY);
      expect(applicationRejected(ROLE, ENTITY).body).toContain(ENTITY);
      expect(applicationHired(ROLE, ENTITY).body).toContain(ENTITY);
    });

    it('falls back to "ARTPARK" with no entity — never "undefined" or an empty team name', () => {
      for (const email of ALL) {
        expect(email.body).toContain('ARTPARK');
        expect(email.body.toLowerCase()).not.toContain('undefined');
        expect(email.body).not.toMatch(/the\s+team/); // "the  team" with a blank entity
      }
    });
  });

  // Point 4 — the internal "new applicant" email to the role owner (TIR).
  describe('owner "application received" email (point 4)', () => {
    it('names the candidate + role and points the owner to the portal', () => {
      const email = applicationReceivedForOwner(ROLE, 'Asha Rao');
      expect(email.subject).toContain(ROLE);
      expect(email.body).toContain('Asha Rao');
      expect(email.body).toContain(ROLE);
      expect(email.body).toMatch(/portal/i);
    });

    it('degrades to a generic sender when the candidate name is missing', () => {
      const email = applicationReceivedForOwner(ROLE, null);
      expect(email.body).toMatch(/new candidate/i);
      expect(email.body.toLowerCase()).not.toContain('undefined');
    });
  });
});
