/**
 * Step 3 — Role preferences. Ported from v8 (tracks, areas/categories, job types, experience,
 * qualification). `categories` are the external area labels the go-live derivation maps to WTW job
 * families. Job types use the contract codes (v8's "co-founder" has no contract JobType in v1, so it
 * is omitted). Autosaves via steps/3.
 */
import { StepHeader, StepFooter } from '../shell';
import { Field, LabelledCheckboxGroup, SelectField } from '../fields';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';

const TRACKS = [
  { value: 'artpark', label: 'Work at ARTPARK — roles on the ARTPARK team' },
  { value: 'startup', label: 'Work at a Startup — portfolio company roles' },
] as const;

// External area labels (NOT the internal WTW families) — mapped at go-live via deriveJobFamilies.
const CATEGORIES = [
  { value: 'Engineering', label: 'Engineering' },
  { value: 'Research', label: 'Research' },
  { value: 'Product & Design', label: 'Product & Design' },
  { value: 'Operations & Business', label: 'Operations & Business' },
  { value: 'Leadership', label: 'Leadership' },
] as const;

// 'contract' and 'fellowship' remain valid contract enum values (kept for existing candidates/roles);
// they are intentionally no longer offered in the wizard UI (product decision, 2026-08).
const JOB_TYPES = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'internship', label: 'Internship' },
] as const;

const EXPERIENCE = [
  { value: 'student', label: 'Student' },
  { value: '0-1', label: '0–1 year' },
  { value: '2-3', label: '2–3 years' },
  { value: '4-6', label: '4–6 years' },
  { value: '7-10', label: '7–10 years' },
  { value: '10+', label: '10+ years' },
] as const;

const QUALIFICATION = [
  { value: 'ug', label: 'BTech / BE / BSc' },
  { value: 'pg', label: 'MTech / MS / MSc' },
  { value: 'phd', label: 'PhD' },
  { value: 'mba', label: 'MBA' },
  { value: 'other', label: 'Other' },
] as const;

export function Step3Roles({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(3);
  const arr = (k: string): string[] => (Array.isArray(form[k]) ? (form[k] as string[]) : []);
  const s = (k: string): string => (form[k] as string | undefined) ?? '';
  const set = (k: string, v: unknown): void => onChange({ ...form, [k]: v });
  const toggle = (k: string, v: string): void => {
    const cur = arr(k);
    set(k, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  };

  return (
    <>
      <StepHeader
        step={3}
        title="What kind of work draws you in?"
        sub="A few quick preferences so we can route the right roles to you. You can change these later."
      />
      <div className="space-y-5">
        <LabelledCheckboxGroup
          label="Which tracks interest you?"
          required
          helper="Multi-select — pick all that fit."
          values={arr('tracks') as (typeof TRACKS)[number]['value'][]}
          onToggle={(v) => toggle('tracks', v)}
          options={TRACKS}
        />
        <LabelledCheckboxGroup
          label="Which areas interest you?"
          required
          helper="Pick all that fit. This helps us match you to the right roles."
          values={arr('categories') as (typeof CATEGORIES)[number]['value'][]}
          onToggle={(v) => toggle('categories', v)}
          options={CATEGORIES}
        />
        <LabelledCheckboxGroup
          label="Job type"
          required
          values={arr('jobTypes') as (typeof JOB_TYPES)[number]['value'][]}
          onToggle={(v) => toggle('jobTypes', v)}
          options={JOB_TYPES}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Years of relevant experience" required htmlFor="s3-exp">
            <SelectField
              id="s3-exp"
              value={s('experience') as (typeof EXPERIENCE)[number]['value'] | ''}
              onChange={(v) => set('experience', v)}
              options={EXPERIENCE}
              required
            />
          </Field>
          <Field label="Highest qualification" required htmlFor="s3-qual">
            <SelectField
              id="s3-qual"
              value={s('qualification') as (typeof QUALIFICATION)[number]['value'] | ''}
              onChange={(v) => set('qualification', v)}
              options={QUALIFICATION}
              required
            />
          </Field>
        </div>
      </div>
      <StepFooter
        onBack={onBack}
        saving={saving}
        error={error}
        onNext={() =>
          save(
            {
              tracks: arr('tracks'),
              categories: arr('categories'),
              jobTypes: arr('jobTypes'),
              ...(s('experience') ? { experience: s('experience') } : {}),
              ...(s('qualification') ? { qualification: s('qualification') } : {}),
            },
            form,
            onChange,
            onNext,
          )
        }
      />
    </>
  );
}
