/**
 * Enum label layer — maps the contract's canonical code enums to the v8 display strings, and back.
 *
 * The contract uses code enums (`on_site`, `full_time`, `student_0_1`, …) while the v8 UI shows
 * human labels ("On-site", "Full-time", "Student / 0–1 years"). The label mapping is specified in
 * the openapi enum descriptions; this is the single presentation-edge translation so the invariant
 * "the UI renders what the API returns" holds (we translate codes → labels, never recompute data).
 *
 * Part of the local design system pending promotion to `packages/ui`.
 */
import type { WorkMode, JobType, ExperienceBand } from '@artpark/shared-types';

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  on_site: 'On-site',
  hybrid: 'Hybrid',
  remote_india: 'Remote (India)',
};

export const JOB_TYPE_LABELS: Record<JobType, string> = {
  full_time: 'Full-time',
  contract: 'Contract',
  internship: 'Internship · 6 months',
  fellowship: 'Fellowship',
};

export const EXPERIENCE_BAND_LABELS: Record<ExperienceBand, string> = {
  student_0_1: 'Student / 0–1 years',
  '2_4': '2–4 years',
  '3_6': '3–6 years',
  '5_9': '5–9 years',
  '7_plus': '7+ years',
};

/** Ordered option lists for the PostRole selects (code + v8 label). */
export const WORK_MODE_OPTIONS = Object.entries(WORK_MODE_LABELS) as [WorkMode, string][];
export const JOB_TYPE_OPTIONS = Object.entries(JOB_TYPE_LABELS) as [JobType, string][];
export const EXPERIENCE_BAND_OPTIONS = Object.entries(EXPERIENCE_BAND_LABELS) as [
  ExperienceBand,
  string,
][];

export const workModeLabel = (m: WorkMode): string => WORK_MODE_LABELS[m] ?? m;
export const jobTypeLabel = (t: JobType): string => JOB_TYPE_LABELS[t] ?? t;
export const experienceLabel = (e: ExperienceBand): string => EXPERIENCE_BAND_LABELS[e] ?? e;
