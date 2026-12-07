/**
 * Applicant-import normalizer tests (B2). Table-driven against the ACTUAL messy values found in the
 * real People & Culture Lead CSV (CTC mixed units, notice free text, experience bands, multi-selects).
 * The invariant under test: bad/blank data never becomes a fake value (a blank CTC is UNKNOWN, not 0).
 */
import { describe, expect, it } from 'vitest';
import {
  normalizeHeader,
  normalizeCtc,
  normalizeNotice,
  normalizeExperience,
  splitMultiSelect,
  normalizeQualification,
} from './normalizers.js';

describe('normalizeHeader', () => {
  it('collapses embedded newlines + trailing spaces (the CSV headers have both)', () => {
    expect(normalizeHeader('Have you ever designed OKRs? \n')).toBe('Have you ever designed OKRs?');
    expect(normalizeHeader(' Current CTC (₹ LPA)  ')).toBe('Current CTC (₹ LPA)');
  });
});

describe('normalizeCtc — mixed units; blank/0 → UNKNOWN, never 0 LPA', () => {
  const table: Array<{ raw: string; lpa: number | null; unparseable: boolean; note: string }> = [
    { raw: '17', lpa: 17, unparseable: false, note: 'plain LPA' },
    { raw: '24', lpa: 24, unparseable: false, note: 'plain LPA' },
    { raw: '700000', lpa: 7, unparseable: false, note: 'absolute rupees → LPA' },
    { raw: '1000000', lpa: 10, unparseable: false, note: 'absolute rupees → LPA' },
    { raw: '1400000', lpa: 14, unparseable: false, note: 'absolute rupees → LPA' },
    { raw: '12 LPA', lpa: 12, unparseable: false, note: 'unit suffix' },
    { raw: '18LPA', lpa: 18, unparseable: false, note: 'unit suffix no space' },
    { raw: '35.8 LPA', lpa: 35.8, unparseable: false, note: 'decimal LPA' },
    { raw: '9.66 LPA', lpa: 9.7, unparseable: false, note: 'decimal LPA rounded' },
    { raw: '13.71lacs', lpa: 13.7, unparseable: false, note: 'lacs unit' },
    { raw: '15,00,000/-', lpa: 15, unparseable: false, note: 'Indian commas + /-' },
    { raw: '8.4 LPA + variable', lpa: 8.4, unparseable: false, note: 'takes the base LPA' },
    {
      raw: '1500000-1800000',
      lpa: 16.5,
      unparseable: false,
      note: 'absolute range → midpoint LPA',
    },
    { raw: '12-14 LPA( Negotiable)', lpa: 13, unparseable: false, note: 'LPA range → midpoint' },
    // Unknowns / unparseables — MUST NOT become 0.
    { raw: '', lpa: null, unparseable: false, note: 'blank → unknown (intentional non-answer)' },
    { raw: '0', lpa: null, unparseable: false, note: 'zero → unknown, NOT a real 0 salary' },
    { raw: 'NA', lpa: null, unparseable: false, note: 'NA → unknown' },
    {
      raw: 'Open to discussion',
      lpa: null,
      unparseable: true,
      note: 'free text → unknown+flagged',
    },
    {
      raw: 'As per market Standard',
      lpa: null,
      unparseable: true,
      note: 'free text → unknown+flagged',
    },
    { raw: 'Apcs', lpa: null, unparseable: true, note: 'garbage → unknown+flagged' },
    {
      raw: '12https://www.linkedin.com/in',
      lpa: 12,
      unparseable: true,
      note: 'digits+URL → base+flag',
    },
  ];
  it.each(table)('$raw → $note', ({ raw, lpa, unparseable }) => {
    const res = normalizeCtc(raw);
    expect(res.lpa).toBe(lpa);
    expect(res.unparseable).toBe(unparseable);
    // The invariant: a blank/zero is NEVER a real 0 salary.
    if (raw === '' || raw === '0') expect(res.lpa).toBeNull();
  });
});

describe('normalizeNotice — day-count buckets + free text', () => {
  const table: Array<{ raw: string; notice: string }> = [
    { raw: '15 Days', notice: '30' }, // 15 ≤ 30 → the 30-day bucket (immediate is ≤ 7 days)
    { raw: '30 Days', notice: '30' },
    { raw: '45 days', notice: '60' },
    { raw: '60', notice: '60' },
    { raw: '60 days', notice: '60' },
    { raw: '90 Days', notice: '90' },
    { raw: 'Immediate', notice: 'immediate' },
    { raw: 'Immediate joiner', notice: 'immediate' },
    { raw: 'I can join Immediately', notice: 'immediate' },
    { raw: '0', notice: 'immediate' },
    { raw: 'Immediate joiner, 0 days notice period', notice: 'immediate' },
    { raw: 'Negotiable', notice: '30' }, // no number → neutral 30
    { raw: '60 days Negotiable', notice: '60' },
  ];
  it.each(table)('$raw → $notice', ({ raw, notice }) => {
    expect(normalizeNotice(raw).notice).toBe(notice);
  });

  it('15-day notice is 30-bucket, not immediate (immediate is ≤ 7 days)', () => {
    expect(normalizeNotice('15 Days').notice).toBe('30');
    expect(normalizeNotice('5 days').notice).toBe('immediate');
  });
});

describe('normalizeExperience — form bands → ExperienceLevel', () => {
  const table: Array<{ raw: string; level: string; matched: boolean }> = [
    { raw: '4-6 Years', level: '4-6', matched: true },
    { raw: '6-8 Years', level: '7-10', matched: true },
    { raw: '8-10 Years', level: '7-10', matched: true },
    { raw: '>10 Years', level: '10+', matched: true },
    { raw: 'nonsense', level: '4-6', matched: false },
  ];
  it.each(table)('$raw → $level (matched=$matched)', ({ raw, level, matched }) => {
    const res = normalizeExperience(raw);
    expect(res.level).toBe(level);
    expect(res.matchedBand).toBe(matched);
    expect(res.band).toBeTruthy();
  });
});

describe('splitMultiSelect — semicolon-separated, keeps free-text Other, de-dups', () => {
  it('splits + trims + de-dups (case-insensitive), preserving unknown values', () => {
    expect(splitMultiSelect('Startup;Corporate;Consulting')).toEqual([
      'Startup',
      'Corporate',
      'Consulting',
    ]);
    expect(splitMultiSelect('English;Hindi;english')).toEqual(['English', 'Hindi']); // de-dup
    expect(splitMultiSelect('Talent Acquisition; Custom HR Thing')).toEqual([
      'Talent Acquisition',
      'Custom HR Thing', // free-text "Other" preserved, not dropped
    ]);
    expect(splitMultiSelect('')).toEqual([]);
  });
});

describe('normalizeQualification — form values → enum', () => {
  it.each([
    ["Master's Degree", 'pg'],
    ['MBA HR', 'mba'],
    ['PGDM HR', 'mba'],
    ["Bachelor's Degree", 'ug'],
    ['HRMA(IIMK)', 'other'],
    ['PhD', 'phd'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeQualification(raw)).toBe(expected);
  });
});
