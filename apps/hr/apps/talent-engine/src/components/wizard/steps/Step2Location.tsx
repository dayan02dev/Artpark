/**
 * Step 2 — Location & work. Ported from v8 (city, relocate, remote preference, notice).
 * The v8 `remote` preference is also mapped to the contract `workModes[]` (which the FIT work-mode
 * dimension reads) on save, so the profile snapshot scores correctly. Autosaves via steps/2.
 *
 * NOTE: the "Work authorisation in India" question was removed pre-Phase-4 (PRE.1). `workAuth` stays
 * an optional contract field (seed/import may still populate it) but is no longer collected here and
 * is not a go-live requirement, nor a FIT input.
 */
import type { WorkMode, RemotePreference } from '@artpark/shared-types';
import { StepHeader, StepFooter } from '../shell';
import { Field, TextInput, LabelledRadioGroup } from '../fields';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';

// The 'bangalore' enum value is kept in the contract/type for existing candidates who already chose
// it; it is intentionally NOT offered in the wizard UI anymore (product decision, 2026-08).
const RELOCATE = [
  { value: 'no', label: 'Not willing to relocate' },
  { value: 'india', label: 'Open to relocating anywhere in India' },
] as const;

const REMOTE = [
  { value: 'onsite', label: 'On-site only' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'remote', label: 'Remote only' },
  { value: 'flex', label: 'Flexible / no preference' },
] as const;

const NOTICE = [
  { value: 'immediate', label: 'Immediate (0–15 days)' },
  { value: '30', label: '30 days' },
  { value: '60', label: '60 days' },
  { value: '90', label: '90 days' },
  { value: 'unemployed', label: 'Currently not employed' },
  { value: 'student', label: 'Student — available after graduation' },
] as const;

/** Map the v8 single remote-preference to the contract's accepted work modes (for FIT scoring). */
function remoteToWorkModes(remote: RemotePreference | ''): WorkMode[] {
  switch (remote) {
    case 'onsite':
      return ['on_site'];
    case 'hybrid':
      return ['hybrid'];
    case 'remote':
      return ['remote_india'];
    case 'flex':
      return ['on_site', 'hybrid', 'remote_india'];
    default:
      return [];
  }
}

export function Step2Location({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(2);
  const s = (k: string): string => (form[k] as string | undefined) ?? '';
  const set = (k: string, v: string): void => onChange({ ...form, [k]: v });

  return (
    <>
      <StepHeader
        step={2}
        title="Where, and how, do you want to work?"
        sub="We filter roles by these answers — you'll only see relevant matches."
      />
      <div className="space-y-5">
        <Field label="Current city" required htmlFor="s2-city">
          <TextInput
            id="s2-city"
            value={s('city')}
            onChange={(v) => set('city', v)}
            placeholder="e.g. Bangalore, India"
            required
          />
        </Field>
        <LabelledRadioGroup
          label="Willing to relocate?"
          required
          value={s('relocate') as (typeof RELOCATE)[number]['value'] | ''}
          onChange={(v) => set('relocate', v)}
          options={RELOCATE}
        />
        <LabelledRadioGroup
          label="Remote work preference"
          required
          value={s('remote') as (typeof REMOTE)[number]['value'] | ''}
          onChange={(v) => set('remote', v)}
          options={REMOTE}
        />
        <LabelledRadioGroup
          label="Notice period"
          required
          helper="Most Indian deep-tech roles need 30–60 days notice. Founders use this to plan offers."
          value={s('notice') as (typeof NOTICE)[number]['value'] | ''}
          onChange={(v) => set('notice', v)}
          options={NOTICE}
        />
      </div>
      <StepFooter
        onBack={onBack}
        saving={saving}
        error={error}
        onNext={() =>
          save(
            {
              ...(s('city') ? { city: s('city') } : {}),
              ...(s('relocate') ? { relocate: s('relocate') } : {}),
              ...(s('remote') ? { remote: s('remote') } : {}),
              workModes: remoteToWorkModes(s('remote') as RemotePreference | ''),
              ...(s('notice') ? { notice: s('notice') } : {}),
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
