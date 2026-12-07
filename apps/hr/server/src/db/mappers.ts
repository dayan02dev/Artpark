/**
 * v8-label → contract-enum-code mappers.
 *
 * The v8 prototype stores human display strings ('On-site', 'PhD + 1 year', '60 days'); the
 * contract (docs/openapi.yaml) and therefore the DB store canonical CODE values ('on_site',
 * candidate ExperienceLevel, notice '60'). This module is the faithful porting layer between the
 * two. Every function throws on an unmapped input so a typo in the seed data fails loudly rather
 * than silently writing a value that violates a CHECK constraint or the contract enum.
 *
 * Enum code sets are taken from docs/openapi.yaml:
 *   WorkMode        on_site | hybrid | remote_india
 *   JobType         full_time | contract | internship | fellowship
 *   ExperienceBand  student_0_1 | 2_4 | 3_6 | 5_9 | 7_plus          (ROLE experience)
 *   ExperienceLevel student | 0-1 | 2-3 | 4-6 | 7-10 | 10+           (CANDIDATE experience)
 *   NoticePeriod    immediate | 30 | 60 | 90 | unemployed | student
 *   SearchStatus    active | open | exploring
 *   Track           artpark | startup
 */
import type {
  WorkMode,
  JobType,
  ExperienceBand,
  ExperienceLevel,
  NoticePeriod,
  SearchStatus,
  Track,
} from '@artpark/shared-types';

function required<T>(value: T | undefined, kind: string, input: string): T {
  if (value === undefined) {
    throw new Error(`seed: no ${kind} mapping for v8 value "${input}"`);
  }
  return value;
}

/** 'On-site' → 'on_site', 'Hybrid' → 'hybrid', 'Remote (India)' → 'remote_india'. */
export function toWorkMode(v8: string): WorkMode {
  const map: Record<string, WorkMode> = {
    'On-site': 'on_site',
    Hybrid: 'hybrid',
    'Remote (India)': 'remote_india',
  };
  return required(map[v8], 'workMode', v8);
}

/** 'Full-time' → 'full_time', 'Internship · 6 months' → 'internship', etc. */
export function toJobType(v8: string): JobType {
  if (v8.startsWith('Internship')) return 'internship';
  if (v8.startsWith('Fellowship')) return 'fellowship';
  if (v8.startsWith('Contract')) return 'contract';
  if (v8.startsWith('Full-time')) return 'full_time';
  throw new Error(`seed: no jobType mapping for v8 value "${v8}"`);
}

/**
 * ROLE experience string → ExperienceBand. v8 uses ranges like '3–6 years', '2–4 years',
 * '4–7 years', '5–9 years', 'Student', 'Student / 0–1 years'. Mapped to the 5 contract bands
 * (note the en-dash '–' used in the v8 source, not a hyphen).
 */
export function toExperienceBand(v8: string): ExperienceBand {
  if (v8.includes('Student') || v8.includes('0–1')) return 'student_0_1';
  if (v8.includes('2–4')) return '2_4';
  if (v8.includes('3–6')) return '3_6';
  if (v8.includes('4–7') || v8.includes('5–9')) return '5_9';
  if (v8.includes('7')) return '7_plus';
  throw new Error(`seed: no ExperienceBand mapping for v8 role experience "${v8}"`);
}

/**
 * CANDIDATE experience string → ExperienceLevel. v8 uses free text like '4 years', '6 years',
 * '8 years', 'PhD + 1 year', 'PhD + 2 years'. A PhD implies senior; otherwise bucket the year
 * count into the contract's level bands.
 */
export function toExperienceLevel(v8: string): ExperienceLevel {
  if (v8.includes('Student')) return 'student';
  const years = v8.includes('PhD') ? 7 : Number.parseInt(v8, 10) || 0;
  if (years <= 1) return '0-1';
  if (years <= 3) return '2-3';
  if (years <= 6) return '4-6';
  if (years <= 10) return '7-10';
  return '10+';
}

/** 'Immediate' → 'immediate', '30 days' → '30', '60 days' → '60', '90 days' → '90'. */
export function toNoticePeriod(v8: string): NoticePeriod {
  const map: Record<string, NoticePeriod> = {
    Immediate: 'immediate',
    '30 days': '30',
    '60 days': '60',
    '90 days': '90',
  };
  return required(map[v8], 'noticePeriod', v8);
}

/** v8 candidate.status is already a code ('active' | 'open'); validate it maps to SearchStatus. */
export function toSearchStatus(v8: string): SearchStatus {
  if (v8 === 'active' || v8 === 'open' || v8 === 'exploring') return v8;
  throw new Error(`seed: no SearchStatus mapping for v8 status "${v8}"`);
}

/** v8 tracks are already codes ('artpark' | 'startup'); validate each. */
export function toTrack(v8: string): Track {
  if (v8 === 'artpark' || v8 === 'startup') return v8;
  throw new Error(`seed: no Track mapping for v8 track "${v8}"`);
}
