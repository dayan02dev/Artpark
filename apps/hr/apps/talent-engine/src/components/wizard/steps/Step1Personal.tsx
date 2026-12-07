/**
 * Step 1 — Personal info. Ported from v8 (first/last name, email, LinkedIn, phone, ARTPARK
 * affiliation). Autosaves via PATCH /candidates/me/steps/1 on Continue.
 *
 * NOTE (CS2.3): the "job search status" question was removed. `searchStatus` stays an OPTIONAL
 * contract field (seed/import may set it; the HR pool still filters/displays it where present) but is
 * no longer collected here. FIT: a missing searchStatus applies NO status nudge (0) — the scorer's
 * `statusNudge` already returns 0 for anything but `exploring`, so PRESENT values are unchanged and
 * `scoring_version` does not bump.
 */
import { StepHeader, StepFooter } from '../shell';
import { Field, TextInput, LabelledRadioGroup } from '../fields';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';

const AFFILIATION = [
  { value: 'none', label: 'No prior affiliation' },
  { value: 'startup', label: 'Current or former employee at an ARTPARK-incubated startup' },
  { value: 'tir', label: 'Current or former TIR (Technology Innovator in Residence)' },
  { value: 'artpark', label: 'Current or former ARTPARK staff' },
  { value: 'project', label: 'Current or former Innovation Project team member' },
] as const;

export function Step1Personal({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(1);
  const s = (k: string): string => (form[k] as string | undefined) ?? '';
  const set = (k: string, v: string): void => onChange({ ...form, [k]: v });

  return (
    <>
      <StepHeader
        step={1}
        title="Tell us who you are."
        sub="Basics first. Six minutes, six steps — then founders and recruiters start finding you."
      />
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="First name" required htmlFor="s1-first">
            <TextInput
              id="s1-first"
              value={s('firstName')}
              onChange={(v) => set('firstName', v)}
              placeholder="Priya"
              required
            />
          </Field>
          <Field label="Last name" required htmlFor="s1-last">
            <TextInput
              id="s1-last"
              value={s('lastName')}
              onChange={(v) => set('lastName', v)}
              placeholder="Sharma"
              required
            />
          </Field>
        </div>
        <Field label="Email" required htmlFor="s1-email">
          <TextInput
            id="s1-email"
            type="email"
            value={s('email')}
            onChange={(v) => set('email', v)}
            placeholder="you@example.com"
            required
          />
        </Field>
        <Field label="LinkedIn profile URL" hint="recommended" htmlFor="s1-linkedin">
          <TextInput
            id="s1-linkedin"
            value={s('linkedin')}
            onChange={(v) => set('linkedin', v)}
            placeholder="https://linkedin.com/in/..."
          />
        </Field>
        <Field label="Phone number" htmlFor="s1-phone">
          <TextInput
            id="s1-phone"
            value={s('phone')}
            onChange={(v) => set('phone', v)}
            placeholder="Phone number"
          />
        </Field>
        <LabelledRadioGroup
          label="Have you worked with the ARTPARK ecosystem before?"
          required
          value={s('affiliation') as (typeof AFFILIATION)[number]['value'] | ''}
          onChange={(v) => set('affiliation', v)}
          options={AFFILIATION}
        />
      </div>
      <StepFooter
        onBack={onBack}
        saving={saving}
        error={error}
        onNext={() =>
          save(
            {
              firstName: s('firstName'),
              lastName: s('lastName'),
              email: s('email'),
              ...(s('linkedin') ? { linkedin: s('linkedin') } : {}),
              ...(s('phone') ? { phone: s('phone') } : {}),
              ...(s('affiliation') ? { affiliation: s('affiliation') } : {}),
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
