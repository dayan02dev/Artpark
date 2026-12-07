import { describe, it, expect } from 'vitest';
import {
  toWorkMode,
  toJobType,
  toExperienceBand,
  toExperienceLevel,
  toNoticePeriod,
  toSearchStatus,
  toTrack,
} from './mappers.js';

describe('v8-label → contract-code mappers', () => {
  it('maps work modes', () => {
    expect(toWorkMode('On-site')).toBe('on_site');
    expect(toWorkMode('Hybrid')).toBe('hybrid');
    expect(toWorkMode('Remote (India)')).toBe('remote_india');
    expect(() => toWorkMode('Anywhere')).toThrow(/no workMode mapping/);
  });

  it('maps job types (incl. the "· 6 months" internship suffix)', () => {
    expect(toJobType('Full-time')).toBe('full_time');
    expect(toJobType('Internship · 6 months')).toBe('internship');
    expect(() => toJobType('Gig')).toThrow(/no jobType mapping/);
  });

  it('maps every JobType branch including Fellowship and Contract prefixes', () => {
    expect(toJobType('Fellowship')).toBe('fellowship');
    expect(toJobType('Fellowship · 12 months')).toBe('fellowship');
    expect(toJobType('Contract')).toBe('contract');
    expect(toJobType('Contract · 1 year')).toBe('contract');
    // The prefix match is case/whitespace sensitive — a leading space must NOT silently pass.
    expect(() => toJobType(' Full-time')).toThrow(/no jobType mapping/);
    expect(() => toJobType('')).toThrow(/no jobType mapping/);
  });

  it('maps ROLE experience strings to ExperienceBand (en-dash ranges)', () => {
    expect(toExperienceBand('Student / 0–1 years')).toBe('student_0_1');
    expect(toExperienceBand('Student')).toBe('student_0_1');
    expect(toExperienceBand('2–4 years')).toBe('2_4');
    expect(toExperienceBand('3–6 years')).toBe('3_6');
    expect(toExperienceBand('4–7 years')).toBe('5_9');
    expect(toExperienceBand('5–9 years')).toBe('5_9');
    expect(toExperienceBand('7+ years')).toBe('7_plus'); // the fall-through '7' branch
    expect(() => toExperienceBand('decades')).toThrow(/no ExperienceBand mapping/);
  });

  it('rejects a hyphen-minus range that is NOT the v8 en-dash (guards a silent mismatch)', () => {
    // v8 sources use an en-dash '–'. A hyphen '-' must fall through to the throw, not map silently,
    // otherwise a copy-paste from a non-v8 source could land the wrong band without warning.
    expect(() => toExperienceBand('2-4 years')).toThrow(/no ExperienceBand mapping/);
    expect(() => toExperienceBand('3-6 years')).toThrow(/no ExperienceBand mapping/);
  });

  it('maps CANDIDATE experience strings to ExperienceLevel', () => {
    expect(toExperienceLevel('PhD + 1 year')).toBe('7-10'); // PhD ⇒ senior
    expect(toExperienceLevel('4 years')).toBe('4-6');
    expect(toExperienceLevel('6 years')).toBe('4-6');
    expect(toExperienceLevel('8 years')).toBe('7-10');
    expect(toExperienceLevel('3 years')).toBe('2-3');
    expect(toExperienceLevel('Student')).toBe('student');
  });

  it('buckets ExperienceLevel exactly at every band boundary', () => {
    // <=1 ⇒ '0-1'; <=3 ⇒ '2-3'; <=6 ⇒ '4-6'; <=10 ⇒ '7-10'; else '10+'
    expect(toExperienceLevel('0 years')).toBe('0-1'); // 0 is the floor
    expect(toExperienceLevel('1 year')).toBe('0-1'); // upper edge of 0-1
    expect(toExperienceLevel('2 years')).toBe('2-3'); // lower edge of 2-3
    expect(toExperienceLevel('7 years')).toBe('7-10'); // lower edge of 7-10
    expect(toExperienceLevel('10 years')).toBe('7-10'); // upper edge of 7-10
    expect(toExperienceLevel('11 years')).toBe('10+'); // first value in 10+
    expect(toExperienceLevel('20 years')).toBe('10+');
    // A PhD short-circuits to 7 years regardless of the trailing number.
    expect(toExperienceLevel('PhD + 5 years')).toBe('7-10');
    expect(toExperienceLevel('PhD')).toBe('7-10');
  });

  it('treats unparseable non-student experience as 0 years (⇒ 0-1), never throwing', () => {
    // `Number.parseInt('garbage', 10) || 0` ⇒ 0. This is a silent floor, not a throw — pin it so a
    // future change that starts throwing (or bucketing garbage as senior) is caught.
    expect(toExperienceLevel('garbage')).toBe('0-1');
    expect(toExperienceLevel('')).toBe('0-1');
  });

  it('maps notice periods to code values', () => {
    expect(toNoticePeriod('Immediate')).toBe('immediate');
    expect(toNoticePeriod('30 days')).toBe('30');
    expect(toNoticePeriod('60 days')).toBe('60');
    expect(toNoticePeriod('90 days')).toBe('90');
    expect(() => toNoticePeriod('two weeks')).toThrow(/no noticePeriod mapping/);
  });

  it('validates already-coded search statuses and tracks', () => {
    expect(toSearchStatus('active')).toBe('active');
    expect(toSearchStatus('exploring')).toBe('exploring');
    expect(() => toSearchStatus('idle')).toThrow(/no SearchStatus mapping/);
    expect(toTrack('artpark')).toBe('artpark');
    expect(() => toTrack('bigco')).toThrow(/no Track mapping/);
  });
});
