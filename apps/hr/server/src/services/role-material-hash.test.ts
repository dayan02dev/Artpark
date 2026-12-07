import { describe, expect, it } from 'vitest';
import { materialHash, type MaterialFields } from './role-material-hash.js';

/**
 * CS3.3: the re-approval guard tracks ONLY the compensation package (salary band). Finance approves the
 * money; HR then edits the JD/requirements freely. So the hash changes iff the BAND changes — and never
 * for a title/family/experience/JD edit (the key change from FIN.2's wider "material fields").
 */
describe('materialHash (CS3.3 — package-only)', () => {
  it('is stable for equal bands (deterministic)', () => {
    const a: MaterialFields = { salaryBand: { min: 18, max: 30, label: 'INR 18–30 LPA' } };
    const b: MaterialFields = { salaryBand: { min: 18, max: 30, label: 'INR 18–30 LPA' } };
    expect(materialHash(a)).toBe(materialHash(b));
  });

  it('ignores the salary-band label (cosmetic, not material)', () => {
    const withLabel: MaterialFields = { salaryBand: { min: 18, max: 30, label: 'INR 18–30 LPA' } };
    const noLabel: MaterialFields = { salaryBand: { min: 18, max: 30 } };
    expect(materialHash(withLabel)).toBe(materialHash(noLabel));
  });

  it('CHANGES when either band bound changes (the only re-approval trigger)', () => {
    const base: MaterialFields = { salaryBand: { min: 18, max: 30 } };
    expect(materialHash({ salaryBand: { min: 20, max: 30 } })).not.toBe(materialHash(base));
    expect(materialHash({ salaryBand: { min: 18, max: 34 } })).not.toBe(materialHash(base));
  });

  it('treats an absent band consistently (null == no band)', () => {
    expect(materialHash({})).toBe(materialHash({ salaryBand: null }));
  });

  it('distinguishes "a band" from "no band"', () => {
    expect(materialHash({ salaryBand: { min: 18, max: 30 } })).not.toBe(materialHash({}));
  });
});
