/**
 * Per-step completeness (PRE.5, fixed in CS2.2) — the TRUTHFUL "is this section done" signal for the
 * wizard nav ticks. This is the SINGLE shared per-step validator: `missingForStep` is the one place that
 * decides a step's required fields, and it MIRRORS the server's go-live required set
 * (server/src/services/candidates.service.ts → missingForGoLive) field-for-field, so the sidebar ticks
 * and the go-live gate can never disagree.
 *
 * TICK RULE (CS2.2): a step shows the blue tick ONLY when
 *   • it has required fields AND all of them are validly filled (data-driven — NOT set on visit); or
 *   • it has NO required fields (steps 4 & 6) AND it has been visited-and-SAVED (tracked by the wizard as
 *     `savedSteps`) — so an untouched optional step does NOT show a premature tick.
 * The previous bug: steps 4 & 6 returned `true` unconditionally, so their ticks lit on first render.
 *
 * Display aid only: it never gates navigation and never replaces the server go-live validation (the sole
 * authority). Free navigation must never let an incomplete profile go live — go-live still 422s.
 */
import type { CandidateProfile } from '@artpark/shared-types';

type Form = CandidateProfile & Record<string, unknown>;

function has(v: unknown): boolean {
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') return Object.keys(v).length > 0;
  return v != null;
}

/**
 * The list of a step's REQUIRED fields that are still MISSING from the draft — the single source of
 * truth for "what's left". Empty array ⇒ all required fields present. Steps 4 (résumé) and 6 (prose)
 * have no required fields, so they always return `[]` here — their tick is instead gated on
 * visited-and-saved (see `isStepComplete`). Field-for-field mirror of the server `missingForGoLive`.
 */
export function missingForStep(step: number, form: Form): string[] {
  const missing: string[] = [];
  const need = (ok: boolean, name: string): void => {
    if (!ok) missing.push(name);
  };
  switch (step) {
    case 1:
      need(has(form.firstName), 'firstName');
      need(has(form.email), 'email');
      break;
    case 2:
      need(has(form.city), 'city');
      need(has(form.notice), 'notice');
      need(has(form['workModes']), 'workModes');
      break;
    case 3:
      need(has(form['categories']), 'categories');
      need(has(form['jobTypes']), 'jobTypes');
      need(has(form.experience), 'experience');
      break;
    case 5:
      // CS2.4: orgMatrix no longer collected/required; only Expected CTC gates step 5.
      need(has(form.expectedCtc), 'expectedCtc');
      break;
    case 4:
    case 6:
      break; // no required fields — completeness is visited-and-saved (below)
  }
  return missing;
}

/** Steps with NO required fields — their tick reflects visited-and-saved, not field data. */
const OPTIONAL_STEPS = new Set([4, 6]);

/**
 * Whether a step shows the blue tick. `savedSteps` is the set of steps the candidate has visited AND
 * saved (Continue or a jump autosave). A required-field step ignores `savedSteps` — it's tick reflects
 * its data. An optional step (4/6) is complete only once it's in `savedSteps`.
 */
export function isStepComplete(
  step: number,
  form: Form | null,
  savedSteps: ReadonlySet<number> = new Set(),
): boolean {
  if (!form) return false;
  if (OPTIONAL_STEPS.has(step)) return savedSteps.has(step);
  return missingForStep(step, form).length === 0;
}

/** The completeness of all 6 steps, for the nav rail. */
export function stepCompleteness(
  form: Form | null,
  savedSteps: ReadonlySet<number> = new Set(),
): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (let s = 1; s <= 6; s++) out[s] = isStepComplete(s, form, savedSteps);
  return out;
}

/**
 * The fields each wizard step owns — MIRRORS the server's STEP_FIELDS allow-list so a jump-autosave
 * PATCHes exactly that step's fields (the strict server schema rejects foreign keys). Used by
 * free-navigation (PRE.5) to flush the current step before jumping.
 */
export const STEP_FIELDS: Readonly<Record<number, readonly string[]>> = {
  1: ['firstName', 'lastName', 'email', 'linkedin', 'phone', 'searchStatus', 'affiliation'],
  2: ['city', 'relocate', 'remote', 'workModes', 'notice', 'workAuth'],
  3: ['tracks', 'categories', 'jobTypes', 'experience', 'qualification'],
  4: ['expPath', 'resumeUploaded', 'skills', 'workHistory', 'education', 'resumeSummary'],
  5: ['orgMatrix', 'compPhilosophy', 'currentCtc', 'expectedCtc', 'ctcFirm', 'stipendOk'],
  6: ['tagline', 'looking', 'proud', 'projectLinks', 'projectFiles'],
};

/** Extract just `step`'s fields from the working form (skipping undefined) for a jump-autosave PATCH. */
export function stepPatchFrom(step: number, form: Form): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of STEP_FIELDS[step] ?? []) {
    if (form[key] !== undefined) out[key] = form[key];
  }
  return out;
}
