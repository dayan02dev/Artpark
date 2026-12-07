/**
 * Step 5 — Career preferences. Current + expected CTC and stipend acceptance. `expectedCtc` feeds the
 * FIT salary dimension. Autosaves via steps/5.
 *
 * Removed pre-Phase-4/CS2 (all stay OPTIONAL contract fields — seed/import may set them — but no longer
 * collected here, never go-live requirements): `compPhilosophy` (PRE.2), `ctcFirm` (CS2.5), and the
 * org-type matrix (`orgMatrix`, CS2.4). orgMatrix was the cultureFit heuristic's only input — a
 * wizard profile without it now gets a documented NEUTRAL cultureFit (55); seeded candidates keep their
 * computed values so HR demo rankings stay varied.
 */
import { StepHeader, StepFooter } from '../shell';
import { Field, TextInput } from '../fields';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';

// The "Stipend acceptance" question was removed from the wizard (product decision, 2026-08). The
// `stipendOk` contract field is retained server-side for existing candidates but no longer collected.

export function Step5Career({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(5);
  const num = (k: string): string => {
    const v = form[k];
    return typeof v === 'number' ? String(v) : '';
  };
  const set = (k: string, v: unknown): void => onChange({ ...form, [k]: v });

  return (
    <>
      <StepHeader
        step={5}
        title="Career preferences"
        sub="A couple of compensation basics so we route roles at the right level."
      />
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field
            label="Current CTC"
            hint="INR / year — optional"
            htmlFor="s5-cur"
            helper="Founders won't see this until you choose to share it during interviews."
          >
            <TextInput
              id="s5-cur"
              value={num('currentCtc')}
              onChange={(v) => set('currentCtc', v ? Number(v) : undefined)}
              placeholder="e.g. 18"
            />
          </Field>
          <Field label="Expected CTC (LPA)" hint="INR / year" required htmlFor="s5-exp">
            <TextInput
              id="s5-exp"
              value={num('expectedCtc')}
              onChange={(v) => set('expectedCtc', v ? Number(v) : undefined)}
              placeholder="e.g. 30"
            />
          </Field>
        </div>
      </div>

      <StepFooter
        onBack={onBack}
        saving={saving}
        error={error}
        onNext={() => {
          const expectedCtc = form['expectedCtc'];
          const currentCtc = form['currentCtc'];
          save(
            {
              ...(typeof currentCtc === 'number' ? { currentCtc } : {}),
              ...(typeof expectedCtc === 'number' ? { expectedCtc } : {}),
            },
            form,
            onChange,
            onNext,
          );
        }}
      />
    </>
  );
}
