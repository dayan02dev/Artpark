import { useId } from 'react';
import type {
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from '../cn.js';

/**
 * Form primitives for ARTPARK OS. The border/radius/focus-ring treatment lives in the
 * global v8 CSS (`input, select, textarea` rules in `styles.css`), so these wrappers only
 * add consistent label markup + Tailwind box classes; they inherit the canonical field look.
 */

const FIELD_CLASS = 'w-full border px-3 py-2 text-[14px] bg-white';

export interface FieldLabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  children?: ReactNode;
}

export function FieldLabel({ className, children, ...rest }: FieldLabelProps) {
  return (
    <label
      className={cn(
        'block text-[13px] font-semibold mb-1.5 text-[color:var(--art-black)]',
        className,
      )}
      {...rest}
    >
      {children}
    </label>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Optional label rendered above the input; wires up `htmlFor`/`id` for a11y. */
  label?: ReactNode;
}

export function TextInput({ label, className, id, ...rest }: TextInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div>
      {label != null && <FieldLabel htmlFor={inputId}>{label}</FieldLabel>}
      <input id={inputId} className={cn(FIELD_CLASS, className)} {...rest} />
    </div>
  );
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  children?: ReactNode;
}

export function SelectField({ label, className, id, children, ...rest }: SelectFieldProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  return (
    <div>
      {label != null && <FieldLabel htmlFor={selectId}>{label}</FieldLabel>}
      <select id={selectId} className={cn(FIELD_CLASS, className)} {...rest}>
        {children}
      </select>
    </div>
  );
}

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
}

export function TextAreaField({ label, className, id, ...rest }: TextAreaFieldProps) {
  const generatedId = useId();
  const areaId = id ?? generatedId;
  return (
    <div>
      {label != null && <FieldLabel htmlFor={areaId}>{label}</FieldLabel>}
      <textarea id={areaId} className={cn(FIELD_CLASS, className)} {...rest} />
    </div>
  );
}
