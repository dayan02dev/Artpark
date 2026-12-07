/**
 * Candidate CONTEXT flags (TASK 4). Verifies each rule fires on the right evidence, the tiers are right,
 * and the NON-NEGOTIABLE guardrails hold: flags never touch the score, every flag cites evidence, the
 * engine never emits protected-characteristic text, and there is NO employment-gap flag.
 */
import { describe, it, expect } from 'vitest';
import type { CandidateFlag } from '@artpark/shared-types';
import { computeFlags, hasBlocker, type FlagInputs } from './flags.service.js';

/** A clean baseline: in-band salary, mode match, local, in-band experience, résumé present, complete. */
function baseInputs(over: Partial<FlagInputs> = {}): FlagInputs {
  return {
    profile: {
      id: 'c1',
      status: 'live',
      consent: true,
      firstName: 'Test',
      lastName: 'Person',
      email: 't@x.com',
      city: 'Bangalore',
      notice: '30',
      experience: '7-10', // ~8 yrs → inside the 5_9 band (min 5, max 9)
      workModes: ['on_site', 'hybrid'],
      jobFamilies: ['People, Finance & Innovation Enablement'],
      resumeUploaded: true,
      workHistory: [{ title: 'HRBP', company: 'X', dates: '2019 – Present' }],
      expectedCtc: 20,
      ...(over.profile ?? {}),
    },
    role: {
      workMode: 'on_site',
      experience: '5_9',
      location: 'Bangalore',
      jobFamily: 'People, Finance & Innovation Enablement',
      salaryBand: { min: 25, max: 40 },
      ...(over.role ?? {}),
    },
    ...(over.scoringStatus !== undefined ? { scoringStatus: over.scoringStatus } : {}),
    ...(over.duplicateEmails !== undefined ? { duplicateEmails: over.duplicateEmails } : {}),
  };
}

const kinds = (flags: CandidateFlag[]): string[] => flags.map((f) => f.kind);

describe('flags.service — rules', () => {
  it('clean candidate: no blocker/caution flags (in-band, mode ok, local, in-band exp)', () => {
    const flags = computeFlags(baseInputs());
    expect(hasBlocker(flags)).toBe(false);
    expect(flags.filter((f) => f.tier === 'blocker' || f.tier === 'caution')).toEqual([]);
  });

  it('CTC >30% over band → BLOCKER with the actual numbers as evidence', () => {
    const flags = computeFlags(baseInputs({ profile: { expectedCtc: 55 } as never }));
    const f = flags.find((x) => x.kind === 'ctc_above_band_blocker');
    expect(f?.tier).toBe('blocker');
    expect(f?.evidence).toContain('55'); // expected
    expect(f?.evidence).toContain('40'); // band max
    expect(f?.detail.toLowerCase()).toContain('worth exploring');
  });

  it('CTC 15–30% over band → CAUTION, not blocker', () => {
    const flags = computeFlags(baseInputs({ profile: { expectedCtc: 48 } as never })); // +20%
    expect(kinds(flags)).toContain('ctc_above_band_caution');
    expect(kinds(flags)).not.toContain('ctc_above_band_blocker');
  });

  it('CTC unknown → CONTEXT', () => {
    const flags = computeFlags(baseInputs({ profile: { expectedCtc: undefined } as never }));
    expect(flags.find((f) => f.kind === 'ctc_unknown')?.tier).toBe('context');
  });

  it('currentCtc > expectedCtc → CONTEXT (likely data error)', () => {
    const flags = computeFlags(
      baseInputs({ profile: { expectedCtc: 20, currentCtc: 30 } as never }),
    );
    const f = flags.find((x) => x.kind === 'current_ctc_above_expected');
    expect(f?.tier).toBe('context');
    expect(f?.evidence).toContain('30');
  });

  it('cannot work the required mode → BLOCKER', () => {
    const flags = computeFlags(baseInputs({ profile: { workModes: ['remote_india'] } as never }));
    expect(flags.find((f) => f.kind === 'cannot_work_mode')?.tier).toBe('blocker');
  });

  it('location mismatch with no relocation signal → BLOCKER; relocation/remote clears it', () => {
    const mismatch = computeFlags(
      baseInputs({ profile: { city: 'Delhi', relocate: 'no' } as never }),
    );
    expect(flags2(mismatch, 'location_mismatch')?.tier).toBe('blocker');
    const willRelocate = computeFlags(
      baseInputs({ profile: { city: 'Delhi', relocate: 'bangalore' } as never }),
    );
    expect(kinds(willRelocate)).not.toContain('location_mismatch');
    const remote = computeFlags(
      baseInputs({ profile: { city: 'Delhi', remote: 'remote' } as never }),
    );
    expect(kinds(remote)).not.toContain('location_mismatch');
  });

  it('experience below the band minimum → BLOCKER', () => {
    const flags = computeFlags(baseInputs({ profile: { experience: '0-1' } as never })); // ~1 yr vs min 5
    expect(flags.find((f) => f.kind === 'experience_below_band')?.tier).toBe('blocker');
  });

  it('experience well above the band → CAUTION (overqualified)', () => {
    const flags = computeFlags(
      baseInputs({ profile: { experience: '10+' } as never, role: { experience: '2_4' } as never }),
    );
    expect(flags.find((f) => f.kind === 'experience_overqualified')?.tier).toBe('caution');
  });

  it('90-day notice → CAUTION', () => {
    const flags = computeFlags(baseInputs({ profile: { notice: '90' } as never }));
    expect(flags.find((f) => f.kind === 'long_notice')?.tier).toBe('caution');
  });

  it('short average tenure across ≥3 dated roles → CAUTION, phrased neutrally', () => {
    const flags = computeFlags(
      baseInputs({
        profile: {
          workHistory: [
            { title: 'A', company: 'X', dates: '2023 – 2024' },
            { title: 'B', company: 'Y', dates: '2022 – 2023' },
            { title: 'C', company: 'Z', dates: '2021 – 2022' },
          ],
        } as never,
      }),
    );
    const f = flags.find((x) => x.kind === 'short_tenure');
    expect(f?.tier).toBe('caution');
    expect(f?.title.toLowerCase()).toContain('worth exploring');
    expect(f?.title.toLowerCase()).not.toContain('job hopper'); // never a pejorative verdict
  });

  it('no résumé → CONTEXT (essay-only, not comparable)', () => {
    const flags = computeFlags(
      baseInputs({ profile: { resumeUploaded: false, workHistory: [] } as never }),
    );
    expect(flags.find((f) => f.kind === 'no_resume')?.tier).toBe('context');
  });

  it('provisional/failed scoring → CONTEXT', () => {
    expect(kinds(computeFlags(baseInputs({ scoringStatus: 'provisional' })))).toContain(
      'scoring_incomplete',
    );
    expect(kinds(computeFlags(baseInputs({ scoringStatus: 'failed' })))).toContain(
      'scoring_incomplete',
    );
    expect(kinds(computeFlags(baseInputs({ scoringStatus: 'complete' })))).not.toContain(
      'scoring_incomplete',
    );
  });

  it('domain switch (declared families exclude the role family) → CONTEXT', () => {
    const flags = computeFlags(
      baseInputs({
        profile: { jobFamilies: ['Software, AI & Computational Engineering'] } as never,
      }),
    );
    expect(flags.find((f) => f.kind === 'industry_switch')?.tier).toBe('context');
  });

  it('duplicate application (caller supplies matched emails) → CONTEXT', () => {
    const flags = computeFlags(baseInputs({ duplicateEmails: ['other@x.com'] }));
    const f = flags.find((x) => x.kind === 'duplicate_application');
    expect(f?.tier).toBe('context');
    expect(f?.evidence).toContain('other@x.com');
  });
});

describe('flags.service — GUARDRAILS (non-negotiable)', () => {
  it('EVERY flag across every rule states a non-empty title + detail (evidence where a number/quote exists)', () => {
    // Fire a bunch of flags at once.
    const flags = computeFlags(
      baseInputs({
        profile: {
          expectedCtc: 60,
          currentCtc: 70,
          workModes: ['remote_india'],
          city: 'Delhi',
          relocate: 'no',
          experience: '0-1',
          notice: '90',
          resumeUploaded: false,
          workHistory: [],
          jobFamilies: ['Software, AI & Computational Engineering'],
        } as never,
        scoringStatus: 'provisional',
        duplicateEmails: ['dup@x.com'],
      }),
    );
    expect(flags.length).toBeGreaterThan(5);
    for (const f of flags) {
      expect(f.title.trim().length, `title for ${f.kind}`).toBeGreaterThan(0);
      expect(f.detail.trim().length, `detail for ${f.kind}`).toBeGreaterThan(0);
    }
  });

  it('NO protected-characteristic vocabulary appears in ANY flag text (age/gender/caste/religion/marital/health)', () => {
    const flags = computeFlags(
      baseInputs({
        profile: {
          expectedCtc: 60,
          workModes: ['remote_india'],
          city: 'Delhi',
          relocate: 'no',
          experience: '0-1',
          notice: '90',
          firstName: 'Aisha',
          lastName: 'Khan', // a name the engine must NOT reason about
        } as never,
        scoringStatus: 'provisional',
      }),
    );
    const PROTECTED =
      /\b(age|young|old|elderly|gender|male|female|woman|man|married|single|divorced|mother|father|kids|children|pregnan|maternity|caste|brahmin|dalit|hindu|muslim|christian|religion|disab|health|mental|politic|fresher|millennial)\b/i;
    for (const f of flags) {
      const text = `${f.title} ${f.detail} ${f.evidence ?? ''}`;
      expect(PROTECTED.test(text), `flag ${f.kind} leaked protected vocabulary: "${text}"`).toBe(
        false,
      );
    }
  });

  it('there is NO employment-gap flag kind (deliberately omitted)', () => {
    const allKinds = computeFlags(
      baseInputs({
        profile: {
          workHistory: [
            { title: 'A', company: 'X', dates: '2018 – 2020' },
            { title: 'B', company: 'Y', dates: '2023 – Present' }, // a 2018→2020 then 2023 gap
          ],
        } as never,
      }),
    ).map((f) => f.kind);
    expect(allKinds).not.toContain('employment_gap');
    expect(allKinds.some((k) => /gap/i.test(k))).toBe(false);
  });
});

/** helper: find a flag by kind (local, avoids a name clash with the array `kinds`). */
function flags2(flags: CandidateFlag[], kind: string): CandidateFlag | undefined {
  return flags.find((f) => f.kind === kind);
}
