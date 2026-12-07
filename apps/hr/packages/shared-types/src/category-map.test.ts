import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALL_JOB_FAMILIES, isJobFamily } from './taxonomy.js';
import { CATEGORY_TO_FAMILIES, EXTERNAL_CATEGORIES, deriveJobFamilies } from './category-map.js';

/**
 * Read the v8 wizard's external category list straight out of the prototype so this test compares
 * against the TRUE source (invariant: the map's keys must equal the wizard's `EXT_CATEGORIES`). If
 * v8 ever changes the wizard's areas, `EXTERNAL_CATEGORIES` here must change with it — this fails
 * otherwise.
 */
function readV8ExternalCategories(): string[] {
  const path = fileURLToPath(
    new URL('../../../docs/prototypes/ARTPARK_Talent_Engine_Demo_v8.html', import.meta.url),
  );
  const html = readFileSync(path, 'utf8');
  const match = html.match(/const EXT_CATEGORIES = \[([^\]]*)\]/);
  if (!match) throw new Error('EXT_CATEGORIES not found in v8 talent prototype');
  return [...(match[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1] as string);
}

describe('external category → WTW family map', () => {
  it('keys exactly mirror the v8 wizard EXT_CATEGORIES (both directions)', () => {
    const v8 = readV8ExternalCategories();
    expect([...EXTERNAL_CATEGORIES].sort()).toEqual([...v8].sort());
    expect(Object.keys(CATEGORY_TO_FAMILIES).sort()).toEqual([...v8].sort());
  });

  it('every mapped family is a real WTW family', () => {
    for (const families of Object.values(CATEGORY_TO_FAMILIES)) {
      for (const f of families) expect(isJobFamily(f)).toBe(true);
    }
  });

  it('every WTW family is reachable from at least one category (no orphan families)', () => {
    const reachable = new Set(Object.values(CATEGORY_TO_FAMILIES).flat());
    for (const f of ALL_JOB_FAMILIES) expect(reachable.has(f)).toBe(true);
  });

  it('derives, de-dupes, and orders families in taxonomy order', () => {
    // Engineering + Research overlap on the software family — must appear once.
    const derived = deriveJobFamilies(['Engineering', 'Research']);
    expect(new Set(derived).size).toBe(derived.length);
    const indices = derived.map((f) => ALL_JOB_FAMILIES.indexOf(f));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
    expect(derived).toContain('Software, AI & Computational Engineering');
    expect(derived).toContain('Applied Research & Scientific Development');
  });

  it('ignores unknown/foreign categories rather than throwing', () => {
    expect(deriveJobFamilies(['definitely-not-a-category'])).toEqual([]);
    expect(deriveJobFamilies([])).toEqual([]);
    // A stale draft mixing a valid + invalid category still derives the valid one.
    expect(deriveJobFamilies(['Leadership', 'garbage'])).toEqual([
      'Executive Leadership, Strategy & Venture Creation',
    ]);
  });
});
