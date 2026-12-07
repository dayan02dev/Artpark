import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALL_JOB_FAMILIES,
  ALL_SUB_FAMILIES,
  JOB_FAMILIES,
  SUB_FAMILIES_BY_FAMILY,
  isJobFamily,
  isValidFamilySubPair,
  subFamiliesFor,
} from './taxonomy.js';

/**
 * Reads the enum values for a named schema straight out of `docs/openapi.yaml` (as text, no YAML
 * dep) so this test compares the ported taxonomy against the TRUE contract source, in both
 * directions. If v8/the taxonomy and the contract ever drift, one of the set comparisons fails.
 */
function readContractEnum(schema: 'JobFamily' | 'SubFamily'): string[] {
  const contractPath = fileURLToPath(new URL('../../../docs/openapi.yaml', import.meta.url));
  const yaml = readFileSync(contractPath, 'utf8');
  const lines = yaml.split('\n');
  // Anchor to the exact 4-space schema indent so we never match an inline property named the
  // same as the schema (robust as the contract grows).
  const start = lines.findIndex((l) => l === `    ${schema}:`);
  if (start === -1) throw new Error(`schema ${schema} not found in contract`);
  const values: string[] = [];
  let inEnum = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^ {4}[A-Za-z]/.test(line)) break; // next top-level schema (4-space indent)
    if (line.trim() === 'enum:') {
      inEnum = true;
      continue;
    }
    if (inEnum) {
      const m = /^\s*- (.+)$/.exec(line);
      if (m && m[1] !== undefined) values.push(m[1].trim());
      else if (line.trim() !== '' && !/^\s+/.test(line)) break;
    }
  }
  return values;
}

describe('contract enum extractor (self-check)', () => {
  // The drift guards below are only meaningful if the extractor actually reads values. If a
  // future contract edit (e.g. switching to `$ref`, or reindenting) made the parser return [],
  // the sorted set-compare could vacuously pass whenever the local list were also empty. These
  // sentinels ensure the extractor keeps returning a populated, deduped list.
  it('extracts a non-empty, unique JobFamily enum from the real contract', () => {
    const contract = readContractEnum('JobFamily');
    expect(contract.length).toBeGreaterThan(0);
    expect(new Set(contract).size).toBe(contract.length);
  });

  it('extracts a non-empty, unique SubFamily enum from the real contract', () => {
    const contract = readContractEnum('SubFamily');
    expect(contract.length).toBeGreaterThan(0);
    expect(new Set(contract).size).toBe(contract.length);
  });

  it('throws for a schema that is not present (does not silently return [])', () => {
    expect(() => readContractEnum('NotASchema' as 'JobFamily')).toThrow();
  });
});

describe('WTW taxonomy (ported from v8)', () => {
  it('has exactly 10 families', () => {
    expect(JOB_FAMILIES).toHaveLength(10);
    expect(ALL_JOB_FAMILIES).toHaveLength(10);
  });

  it('has the exact sub-family counts per family from v8', () => {
    // v8 JOB_FAMILIES sub counts, in order (Hiring_..._v8.html:288-297).
    const expected = [2, 3, 1, 2, 3, 9, 1, 5, 8, 14];
    expect(JOB_FAMILIES.map((f) => f.subs.length)).toEqual(expected);
  });

  it('has 48 unique sub-families total (2+3+1+2+3+9+1+5+8+14)', () => {
    expect(ALL_SUB_FAMILIES).toHaveLength(48);
    expect(new Set(ALL_SUB_FAMILIES).size).toBe(48);
  });

  it('has unique family names', () => {
    expect(new Set(ALL_JOB_FAMILIES).size).toBe(ALL_JOB_FAMILIES.length);
  });

  it('every family exactly matches the contract JobFamily enum (both directions)', () => {
    const contract = readContractEnum('JobFamily');
    expect([...ALL_JOB_FAMILIES].sort()).toEqual([...contract].sort());
  });

  it('every sub-family exactly matches the contract SubFamily enum (both directions)', () => {
    const contract = readContractEnum('SubFamily');
    expect([...ALL_SUB_FAMILIES].sort()).toEqual([...contract].sort());
  });

  it('family declaration order matches the contract exactly (catches reorders the sorted compare hides)', () => {
    // The set-compares above sort both sides, so a pure reorder in either source would slip
    // through. The seed (0.A.4) and dependent dropdowns derive presentation order from the
    // taxonomy, so keep it lockstep with the contract's declaration order too.
    expect([...ALL_JOB_FAMILIES]).toEqual(readContractEnum('JobFamily'));
    expect([...ALL_SUB_FAMILIES]).toEqual(readContractEnum('SubFamily'));
  });
});

describe('taxonomy helpers', () => {
  it('SUB_FAMILIES_BY_FAMILY maps every family to its subs', () => {
    for (const f of JOB_FAMILIES) {
      expect(SUB_FAMILIES_BY_FAMILY[f.family]).toEqual(f.subs);
    }
  });

  it('subFamiliesFor returns a family’s subs and [] for unknown families', () => {
    expect(subFamiliesFor('Design, Human Factors & User Experience')).toEqual([
      'Product & Visual Design',
    ]);
    expect(subFamiliesFor('Not A Real Family')).toEqual([]);
  });

  it('isJobFamily recognizes known families only', () => {
    expect(isJobFamily('Software, AI & Computational Engineering')).toBe(true);
    expect(isJobFamily('Nonsense')).toBe(false);
  });

  it('isValidFamilySubPair accepts a correct pair and rejects a cross-family pair', () => {
    expect(
      isValidFamilySubPair('Software, AI & Computational Engineering', 'Data Engineering'),
    ).toBe(true);
    // 'Data Engineering' is a real sub-family, but not under this family:
    expect(
      isValidFamilySubPair('Design, Human Factors & User Experience', 'Data Engineering'),
    ).toBe(false);
    expect(isValidFamilySubPair('Nonsense', 'Data Engineering')).toBe(false);
    // A real family paired with a non-existent sub is rejected:
    expect(isValidFamilySubPair('Software, AI & Computational Engineering', 'Not A Real Sub')).toBe(
      false,
    );
  });

  it('helpers are case- and whitespace-sensitive (exact WTW strings only)', () => {
    // These strings are the frozen contract enum values; loose matching would let bad data in.
    expect(isJobFamily('software, ai & computational engineering')).toBe(false);
    expect(isJobFamily(' Software, AI & Computational Engineering ')).toBe(false);
    expect(subFamiliesFor('Design, Human Factors & User Experience ')).toEqual([]);
    expect(
      isValidFamilySubPair('Software, AI & Computational Engineering', 'data engineering'),
    ).toBe(false);
  });

  it('helpers reject empty strings', () => {
    expect(isJobFamily('')).toBe(false);
    expect(subFamiliesFor('')).toEqual([]);
    expect(isValidFamilySubPair('', '')).toBe(false);
  });

  it('helpers are safe against Object.prototype keys (no prototype leakage, no throw)', () => {
    // Bracket lookups would otherwise resolve inherited members (Object, toString, …); a hostile
    // request body with jobFamily:"constructor" must yield [] / false, never a member or a throw.
    for (const key of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      expect(isJobFamily(key)).toBe(false);
      expect(subFamiliesFor(key)).toEqual([]);
      expect(isValidFamilySubPair(key, 'Data Engineering')).toBe(false);
    }
  });
});
