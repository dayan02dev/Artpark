/**
 * PRE.5 + CS2.2 per-step completeness + step-field extraction. Truthful ticks: a step is "complete" only
 * when its required fields are filled (mirroring the server go-live set) — NOT set on visit. Optional
 * steps (4/6, no required fields) are complete only once visited-and-saved (`savedSteps`). jump-autosave
 * must PATCH only the current step's fields.
 */
import { describe, expect, it } from 'vitest';
import type { CandidateProfile } from '@artpark/shared-types';
import {
  isStepComplete,
  missingForStep,
  stepCompleteness,
  stepPatchFrom,
  STEP_FIELDS,
} from './completeness';

type Form = CandidateProfile & Record<string, unknown>;

const full: Form = {
  id: 'c1',
  status: 'draft',
  firstName: 'Priya',
  email: 'p@example.com',
  city: 'Bangalore',
  notice: '30',
  workModes: ['on_site'],
  categories: ['Engineering'],
  jobTypes: ['full_time'],
  experience: '4-6',
  orgMatrix: { nonprofit: 'pref' },
  expectedCtc: 30,
} as unknown as Form;

describe('isStepComplete', () => {
  it('null form → nothing complete', () => {
    expect(isStepComplete(1, null)).toBe(false);
  });

  it('marks a fully-filled profile complete on the required steps (1,2,3,5)', () => {
    expect(isStepComplete(1, full)).toBe(true);
    expect(isStepComplete(2, full)).toBe(true);
    expect(isStepComplete(3, full)).toBe(true);
    expect(isStepComplete(5, full)).toBe(true);
  });

  // CS2.2 bug fix: optional steps (4/6) must NOT show a premature tick on first render.
  it('optional steps (4 experience, 6 about) are INCOMPLETE until visited-and-saved', () => {
    expect(isStepComplete(4, full)).toBe(false); // not yet saved
    expect(isStepComplete(6, full)).toBe(false);
    expect(isStepComplete(4, full, new Set([4]))).toBe(true); // saved → complete
    expect(isStepComplete(6, full, new Set([6]))).toBe(true);
    // Saving a DIFFERENT step doesn't complete this one.
    expect(isStepComplete(4, full, new Set([6]))).toBe(false);
  });

  it('a step is INCOMPLETE while a required field is missing (truthful, not positional)', () => {
    const noCity = { ...full, city: '' };
    expect(isStepComplete(2, noCity)).toBe(false);
    const noCtc = { ...full };
    delete noCtc.expectedCtc;
    expect(isStepComplete(5, noCtc)).toBe(false);
  });

  // Per-step tick TRANSITIONS: false with the field empty → true once it's filled (data-driven).
  it('each required step ticks only once its own required fields are filled', () => {
    const base = {} as Form;
    expect(isStepComplete(1, base)).toBe(false);
    expect(isStepComplete(1, { firstName: 'P', email: 'p@x.com' } as Form)).toBe(true);
    expect(isStepComplete(1, { firstName: 'P' } as Form)).toBe(false); // email still missing

    expect(isStepComplete(2, { city: 'B', notice: '30' } as Form)).toBe(false); // workModes missing
    expect(isStepComplete(2, { city: 'B', notice: '30', workModes: ['on_site'] } as Form)).toBe(
      true,
    );

    expect(isStepComplete(3, { categories: ['Eng'], jobTypes: ['full_time'] } as Form)).toBe(false);
    expect(
      isStepComplete(3, {
        categories: ['Eng'],
        jobTypes: ['full_time'],
        experience: '4-6',
      } as Form),
    ).toBe(true);

    expect(isStepComplete(5, {} as Form)).toBe(false);
    expect(isStepComplete(5, { expectedCtc: 30 } as Form)).toBe(true);
  });

  it('missingForStep lists exactly the unfilled required fields (shared validator)', () => {
    expect(missingForStep(1, {} as Form).sort()).toEqual(['email', 'firstName']);
    expect(missingForStep(2, { city: 'B' } as Form).sort()).toEqual(['notice', 'workModes']);
    expect(missingForStep(5, { expectedCtc: 30 } as Form)).toEqual([]);
    expect(missingForStep(4, {} as Form)).toEqual([]); // no required fields
    expect(missingForStep(6, {} as Form)).toEqual([]);
  });

  it('stepCompleteness reflects saved optional steps', () => {
    // Required steps complete from data; optional steps only when in savedSteps.
    const c = stepCompleteness(full, new Set([4, 6]));
    expect(c).toEqual({ 1: true, 2: true, 3: true, 4: true, 5: true, 6: true });
    const noSaved = stepCompleteness(full);
    expect(noSaved).toMatchObject({ 1: true, 2: true, 3: true, 4: false, 5: true, 6: false });
    expect(stepCompleteness({ ...full, firstName: '' })[1]).toBe(false);
  });
});

describe('stepPatchFrom / STEP_FIELDS', () => {
  it('extracts only the target step’s fields (never foreign keys)', () => {
    const patch = stepPatchFrom(2, full);
    expect(Object.keys(patch).sort()).toEqual(['city', 'notice', 'workModes']);
    expect(patch).not.toHaveProperty('firstName');
    expect(patch).not.toHaveProperty('expectedCtc');
  });

  it('skips undefined fields', () => {
    expect(stepPatchFrom(1, { firstName: 'Priya' } as Form)).toEqual({ firstName: 'Priya' });
  });

  it('step-field allow-list matches the wizard’s 6 steps', () => {
    expect(Object.keys(STEP_FIELDS).map(Number).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
