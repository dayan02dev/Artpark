/**
 * PostRole form primitives — FormSection, FieldRow, BulletEditor — ported verbatim from the v8
 * hiring prototype. Candidates for promotion to `packages/ui` alongside the rest of the local DS.
 */
import type { ReactNode } from 'react';
import { I_Trash, I_Plus } from '../../ui/index.js';

export function FormSection({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="bg-white border rounded-xl p-6" style={{ borderColor: 'var(--border)' }}>
      <div className="mb-5">
        <h3 className="font-display text-[16px]" style={{ color: 'var(--art-black)' }}>
          {title}
        </h3>
        {subtitle && (
          <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {subtitle}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export function FieldRow({
  label,
  required,
  htmlFor,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  htmlFor?: string;
  /** Inline validation message shown under the field (and announced to AT). */
  error?: string | undefined;
  children: ReactNode;
}) {
  const errorId = htmlFor ? `${htmlFor}-error` : undefined;
  return (
    <div>
      <label
        className="text-[12.5px] font-semibold block mb-1.5"
        style={{ color: 'var(--text)' }}
        htmlFor={htmlFor}
      >
        {label}
        {required && <span style={{ color: 'var(--art-coral)' }}> *</span>}
      </label>
      {children}
      {error && (
        <p
          id={errorId}
          role="alert"
          className="text-[12px] mt-1.5"
          style={{ color: 'var(--tone-red-text, #d23b40)' }}
        >
          {error}
        </p>
      )}
    </div>
  );
}

export function BulletEditor({
  items,
  onChange,
  onAdd,
  onRemove,
  placeholder,
  ariaLabel,
}: {
  items: string[];
  onChange: (index: number, value: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  placeholder?: string;
  ariaLabel?: string;
}) {
  return (
    <div className="space-y-2">
      {items.map((item, i) => (
        <div key={i} className="flex items-start gap-2">
          <span
            className="mt-3 w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: 'var(--art-blue)' }}
          />
          <input
            value={item}
            aria-label={ariaLabel ? `${ariaLabel} ${i + 1}` : placeholder}
            onChange={(e) => onChange(i, e.target.value)}
            placeholder={placeholder}
            className="flex-1 px-3 py-2 text-[14px] border rounded-md focus:outline-none focus:border-gray-400"
            style={{ borderColor: 'var(--border)' }}
          />
          <button
            type="button"
            onClick={() => onRemove(i)}
            className="p-2 text-[12px] hover:bg-gray-100 rounded"
            style={{ color: 'var(--text-soft)' }}
            title="Remove"
            aria-label="Remove bullet"
          >
            <I_Trash size={13} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={onAdd}
        className="text-[12.5px] font-semibold flex items-center gap-1.5 mt-2"
        style={{ color: 'var(--art-blue)' }}
      >
        <I_Plus size={12} /> Add bullet
      </button>
    </div>
  );
}
