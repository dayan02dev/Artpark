/**
 * Wizard form primitives — ported from the v8 talent prototype's Field / TextInput / RadioGroup /
 * CheckboxGroup helpers (ARTPARK_Talent_Engine_Demo_v8.html lines 1349–1421). ARTPARK OS styling:
 * border-strong inputs with the ARTBlue focus ring, 2px radius, coral required-star, purple-tint
 * highlight on a selected option. These are presentation only — the wizard owns the data + autosave.
 */
import { useId, type ReactNode } from 'react';
import { I_Info } from '../icons';

/**
 * A labelled field wrapper: label + optional required star + hint + helper text. `htmlFor` associates
 * the `<label>` with a native input; for grouped controls (RadioGroup/CheckboxGroup, which have no
 * single input) pass `groupLabelledBy` instead — `Field` gives the label a stable id and the group
 * consumes it via `aria-labelledby`, so the group has a real accessible name (a11y 3.B.2). The
 * required star is `aria-hidden` and the field's requiredness is conveyed on the control (`aria-required`).
 */
export function Field({
  label,
  required,
  hint,
  helper,
  htmlFor,
  labelId,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  helper?: string;
  htmlFor?: string;
  /** When set, the rendered label carries this id (for a group's `aria-labelledby`). */
  labelId?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <label
          htmlFor={htmlFor}
          id={labelId}
          className="text-[13px] font-semibold"
          style={{ color: 'var(--text)' }}
        >
          {label}
          {required && (
            <span aria-hidden="true" style={{ color: 'var(--art-coral)' }}>
              {' '}
              *
            </span>
          )}
        </label>
        {hint && (
          <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
            {hint}
          </span>
        )}
      </div>
      {children}
      {helper && (
        <div
          className="mt-2 text-[12px] flex items-start gap-1.5"
          style={{ color: 'var(--text-muted)' }}
        >
          <I_Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{helper}</span>
        </div>
      )}
    </div>
  );
}

const INPUT_CLASS = 'w-full px-3.5 py-2.5 text-[14px] border rounded-md transition';
const INPUT_STYLE = { borderColor: 'var(--border-strong)' } as const;

/** A single-line text/email input. */
export function TextInput(props: {
  id?: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  'aria-label'?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}): JSX.Element {
  return (
    <input
      id={props.id}
      type={props.type ?? 'text'}
      value={props.value}
      maxLength={props.maxLength}
      required={props.required}
      aria-required={props.required}
      aria-label={props['aria-label']}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={props.onKeyDown}
      placeholder={props.placeholder}
      className={INPUT_CLASS}
      style={INPUT_STYLE}
    />
  );
}

/** A multi-line textarea. */
export function TextArea(props: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
  required?: boolean;
  'aria-label'?: string;
}): JSX.Element {
  return (
    <textarea
      id={props.id}
      value={props.value}
      rows={props.rows ?? 3}
      required={props.required}
      aria-required={props.required}
      aria-label={props['aria-label']}
      onChange={(e) => props.onChange(e.target.value)}
      placeholder={props.placeholder}
      className={INPUT_CLASS}
      style={INPUT_STYLE}
    />
  );
}

/** A native select. */
export function SelectField<T extends string>(props: {
  id?: string;
  value: T | '';
  onChange: (v: T) => void;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
  required?: boolean;
}): JSX.Element {
  return (
    <select
      id={props.id}
      value={props.value}
      required={props.required}
      aria-required={props.required}
      onChange={(e) => props.onChange(e.target.value as T)}
      className={INPUT_CLASS}
      style={INPUT_STYLE}
    >
      <option value="" disabled>
        {props.placeholder ?? 'Select…'}
      </option>
      {props.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The v8 radio/checkbox indicator: a bordered CIRCLE, ARTBlue-filled when selected. Both the radio
 * (single-select) and checkbox (multi-select) groups use this same circular indicator (PRE.7 — the
 * checkbox group used to render a rounded square; the ARIA role, not the shape, conveys multi-select).
 */
function Indicator({ checked }: { checked: boolean }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="shrink-0 flex items-center justify-center rounded-full"
      style={{
        width: 18,
        height: 18,
        border: `2px solid ${checked ? 'var(--art-blue)' : 'var(--border-strong)'}`,
        background: checked ? 'var(--art-blue)' : 'transparent',
      }}
    >
      {checked && (
        <span className="rounded-full" style={{ width: 7, height: 7, background: '#fff' }} />
      )}
    </span>
  );
}

/**
 * A single-select radio group of clickable option cards. Exposes `role="radiogroup"` + `role="radio"`
 * with `aria-checked`, so a screen reader announces the selected option and its group name (pass
 * `labelledBy` from the wrapping `Field`'s `labelId`). Roving tabindex: only the checked option (or the
 * first, when none is set) is tabbable; Arrow keys move + select within the group (WAI-ARIA radio pattern).
 */
export function RadioGroup<T extends string>(props: {
  value: T | '';
  onChange: (v: T) => void;
  options: readonly { value: T; label: string }[];
  labelledBy?: string;
  required?: boolean;
}): JSX.Element {
  const selectedIndex = props.options.findIndex((o) => o.value === props.value);
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next = index;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (index + 1) % props.options.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      next = (index - 1 + props.options.length) % props.options.length;
    else return;
    e.preventDefault();
    const opt = props.options[next];
    if (opt) props.onChange(opt.value);
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={props.labelledBy}
      aria-required={props.required}
      className="space-y-2"
    >
      {props.options.map((o, i) => {
        const checked = props.value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={i === tabbableIndex ? 0 : -1}
            onKeyDown={(e) => onKeyDown(e, i)}
            onClick={() => props.onChange(o.value)}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-md border text-left text-[14px] transition"
            style={{
              borderColor: checked ? 'var(--art-blue)' : 'var(--border-strong)',
              background: checked ? 'var(--bg-tint)' : 'transparent',
              color: 'var(--text)',
            }}
          >
            <Indicator checked={checked} />
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A multi-select checkbox group of clickable option cards. Exposes `role="group"` + `role="checkbox"`
 * with `aria-checked` (multi-select → each option is independently tabbable, no roving needed). Pass
 * `labelledBy` from the wrapping `Field`'s `labelId` for a group accessible name.
 */
export function CheckboxGroup<T extends string>(props: {
  values: readonly T[];
  onToggle: (v: T) => void;
  options: readonly { value: T; label: string }[];
  labelledBy?: string;
}): JSX.Element {
  return (
    <div role="group" aria-labelledby={props.labelledBy} className="space-y-2">
      {props.options.map((o) => {
        const checked = props.values.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            role="checkbox"
            aria-checked={checked}
            onClick={() => props.onToggle(o.value)}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-md border text-left text-[14px] transition"
            style={{
              borderColor: checked ? 'var(--art-blue)' : 'var(--border-strong)',
              background: checked ? 'var(--bg-tint)' : 'transparent',
              color: 'var(--text)',
            }}
          >
            {/* PRE.7: circular indicator matching the radio look — the control STAYS multi-select
                (role="checkbox" + aria-checked above); only the indicator shape changed to a circle. */}
            <Indicator checked={checked} />
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A labelled radio/checkbox group in one component — pairs `Field` (visible label) with the group so
 * the group's `aria-labelledby` is wired up automatically. Prefer this over hand-wiring `labelId`.
 */
export function LabelledRadioGroup<T extends string>(props: {
  label: string;
  required?: boolean;
  hint?: string;
  helper?: string;
  value: T | '';
  onChange: (v: T) => void;
  options: readonly { value: T; label: string }[];
}): JSX.Element {
  const labelId = useId();
  return (
    <Field
      label={props.label}
      {...(props.required !== undefined ? { required: props.required } : {})}
      {...(props.hint !== undefined ? { hint: props.hint } : {})}
      {...(props.helper !== undefined ? { helper: props.helper } : {})}
      labelId={labelId}
    >
      <RadioGroup
        value={props.value}
        onChange={props.onChange}
        options={props.options}
        labelledBy={labelId}
        {...(props.required !== undefined ? { required: props.required } : {})}
      />
    </Field>
  );
}

export function LabelledCheckboxGroup<T extends string>(props: {
  label: string;
  required?: boolean;
  hint?: string;
  helper?: string;
  values: readonly T[];
  onToggle: (v: T) => void;
  options: readonly { value: T; label: string }[];
}): JSX.Element {
  const labelId = useId();
  return (
    <Field
      label={props.label}
      {...(props.required !== undefined ? { required: props.required } : {})}
      {...(props.hint !== undefined ? { hint: props.hint } : {})}
      {...(props.helper !== undefined ? { helper: props.helper } : {})}
      labelId={labelId}
    >
      <CheckboxGroup
        values={props.values}
        onToggle={props.onToggle}
        options={props.options}
        labelledBy={labelId}
      />
    </Field>
  );
}
