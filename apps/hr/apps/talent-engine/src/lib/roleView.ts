import type {
  ExperienceBand,
  JobFamily,
  JobType,
  PublicRole,
  WorkMode,
} from '@artpark/shared-types';

/**
 * The v8 prototype's JOBS seed carried presentation-only fields the API's PublicRole does NOT model:
 * `company`, `companyShort`, `category`, `tags`, `posted`, `featured`. This module derives those for
 * display from the real contract shape so the ported v8 markup renders unchanged. It is a pure view
 * layer — nothing here is sent back to the API.
 *
 * NOTE (flag): the external `category` filter facet is derived from `jobFamily` here. Task 1.A.3
 * owns a canonical category↔family map on the server; if that map is later exposed on PublicRole,
 * swap this heuristic for it. See memory: candidate-golive-design-judgements.
 */

// Canonical code → human label maps, from the contract enum descriptions (v8 labels).
export const WORK_MODE_LABEL: Record<WorkMode, string> = {
  on_site: 'On-site',
  hybrid: 'Hybrid',
  remote_india: 'Remote (India)',
};

export const JOB_TYPE_LABEL: Record<JobType, string> = {
  full_time: 'Full-time',
  contract: 'Contract',
  internship: 'Internship',
  fellowship: 'Fellowship',
};

export const EXPERIENCE_LABEL: Record<ExperienceBand, string> = {
  student_0_1: 'Student / 0–1 years',
  '2_4': '2–4 years',
  '3_6': '3–6 years',
  '5_9': '5–9 years',
  '7_plus': '7+ years',
};

// External-facing Browse categories (v8 CATEGORIES), derived from the internal WTW jobFamily.
export type BrowseCategory =
  'Engineering' | 'Research' | 'Product & Design' | 'Operations & Business' | 'Leadership';

export const BROWSE_CATEGORIES: BrowseCategory[] = [
  'Engineering',
  'Research',
  'Product & Design',
  'Operations & Business',
  'Leadership',
];

const FAMILY_TO_CATEGORY: Record<JobFamily, BrowseCategory> = {
  'Applied Research & Scientific Development': 'Research',
  'Customer Discovery, Partnerships & Technical Advisory': 'Operations & Business',
  'Design, Human Factors & User Experience': 'Product & Design',
  'Executive Leadership, Strategy & Venture Creation': 'Leadership',
  'Manufacturing, Supply Chain & Deployment Engineering': 'Engineering',
  'People, Finance & Innovation Enablement': 'Operations & Business',
  'Productization & Technology Development': 'Product & Design',
  'Program, Portfolio & R&D Operations': 'Operations & Business',
  'Software, AI & Computational Engineering': 'Engineering',
  'Systems, Hardware & Advanced Engineering': 'Engineering',
};

export function categoryOf(role: PublicRole): BrowseCategory {
  return FAMILY_TO_CATEGORY[role.jobFamily] ?? 'Engineering';
}

/** The 2–3 char square badge in cards — team initials, else "AP" for the ARTPARK team. */
export function companyShortOf(role: PublicRole): string {
  const source = role.team?.trim();
  if (!source) return 'AP';
  const initials = source
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return initials || 'AP';
}

/** Human org/team label under the badge. v1 roles are all ARTPARK team, so default to that. */
export function companyOf(role: PublicRole): string {
  return role.team?.trim() || 'ARTPARK @ IISc';
}

/** Chips shown on the card: subFamily + team, whatever is present. */
export function tagsOf(role: PublicRole): string[] {
  return [role.subFamily, role.team].filter((t): t is string => Boolean(t && t.trim()));
}

/** Coarse "N days/weeks ago" from postedAt. `now` is injectable for deterministic tests. */
export function postedAgo(role: PublicRole, now: Date = new Date()): string {
  if (!role.postedAt) return '';
  const then = new Date(role.postedAt).getTime();
  if (Number.isNaN(then)) return '';
  const days = Math.max(0, Math.floor((now.getTime() - then) / 86_400_000));
  if (days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks === 1) return '1 week ago';
  if (weeks < 5) return `${weeks} weeks ago`;
  const months = Math.floor(days / 30);
  return months <= 1 ? '1 month ago' : `${months} months ago`;
}

export function workModeLabel(role: PublicRole): string {
  return WORK_MODE_LABEL[role.workMode];
}
export function jobTypeLabel(role: PublicRole): string {
  return JOB_TYPE_LABEL[role.jobType];
}
export function experienceLabel(role: PublicRole): string {
  return EXPERIENCE_LABEL[role.experience];
}
