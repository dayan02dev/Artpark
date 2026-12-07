/**
 * PublishRoleModal (TIR workflow point 1 — was SubmitForApprovalModal) — the TIR's final step before a
 * role goes live. Collects the compensation band (AUTHORITATIVE — the number the TIR enters is final)
 * + optional notes. The AI-suggested band (if the JD was generated) pre-fills the inputs. The TIR
 * publishes directly to the ARTPARK careers portal; there is no Submit-to-HR gate. Canonical
 * `.shadow-modal`; Escape to close; the band is required to publish.
 */
import { useEffect, useState } from 'react';
import type { Role, SalaryBand } from '@artpark/shared-types';
import { I_X, I_Send } from '../ui/index.js';

interface SubmitForApprovalModalProps {
  role: Role;
  /** An AI-suggested band (from JD generation), used only to pre-fill — never authoritative. */
  suggestedBand?: { min: number; max: number } | null;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (proposedBand: SalaryBand, notes: string) => void;
}

export function SubmitForApprovalModal({
  role,
  suggestedBand,
  pending,
  error,
  onCancel,
  onSubmit,
}: SubmitForApprovalModalProps) {
  // Seed from the role's existing band, then the AI suggestion, else blank.
  const seed = role.salaryBand ?? suggestedBand ?? null;
  const [min, setMin] = useState<string>(seed ? String(seed.min) : '');
  const [max, setMax] = useState<string>(seed ? String(seed.max) : '');
  const [notes, setNotes] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const submit = () => {
    setLocalError(null);
    const nMin = Number(min);
    const nMax = Number(max);
    if (min === '' || max === '' || Number.isNaN(nMin) || Number.isNaN(nMax)) {
      setLocalError('Enter the compensation band (min and max, in LPA) before publishing.');
      return;
    }
    if (nMax < nMin) {
      setLocalError('The band maximum must be at least the minimum.');
      return;
    }
    onSubmit({ min: nMin, max: nMax, label: `INR ${nMin}–${nMax} LPA` }, notes.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(36, 36, 36, 0.6)' }}
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label="Publish role"
    >
      <div
        className="bg-white rounded-2xl shadow-modal max-w-[520px] w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="border-b px-6 py-4 flex items-center justify-between"
          style={{ borderColor: 'var(--border-soft)' }}
        >
          <h2 className="font-display text-[17px] font-semibold" style={{ color: 'var(--text)' }}>
            Publish this role
          </h2>
          <button onClick={onCancel} aria-label="Close" className="opacity-60 hover:opacity-100">
            <I_X size={18} />
          </button>
        </div>

        <div className="px-6 py-5">
          <p className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
            <span className="font-semibold" style={{ color: 'var(--text)' }}>
              {role.title}
            </span>{' '}
            will go live on the ARTPARK careers portal. Set the compensation band (the number you
            enter is final) and add any notes for your record — there’s no separate approval step.
          </p>

          <label className="text-[12px] font-semibold" style={{ color: 'var(--text-muted)' }}>
            Proposed band (LPA) <span style={{ color: 'var(--art-coral)' }}>*</span>
          </label>
          <div className="flex items-center gap-2 mt-1.5 mb-1">
            <input
              type="number"
              value={min}
              onChange={(e) => setMin(e.target.value)}
              aria-label="Proposed band minimum (LPA)"
              placeholder="min"
              className="w-28 px-3 py-2 text-[13px] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <span style={{ color: 'var(--text-soft)' }}>–</span>
            <input
              type="number"
              value={max}
              onChange={(e) => setMax(e.target.value)}
              aria-label="Proposed band maximum (LPA)"
              placeholder="max"
              className="w-28 px-3 py-2 text-[13px] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
              LPA
            </span>
          </div>
          {suggestedBand && !role.salaryBand && (
            <div className="text-[11.5px] mb-3" style={{ color: 'var(--text-soft)' }}>
              💡 Pre-filled from the AI suggestion (INR {suggestedBand.min}–{suggestedBand.max} LPA)
              — adjust it to the final number for this role.
            </div>
          )}

          <label
            className="text-[12px] font-semibold block mt-3"
            style={{ color: 'var(--text-muted)' }}
          >
            Notes (optional)
          </label>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Budgeted under the robotics grant; senior hire, market-competitive."
            aria-label="Notes"
            className="w-full mt-1.5 px-3 py-2 text-[13px] border rounded-md"
            style={{ borderColor: 'var(--border-strong)' }}
          />

          {(localError || error) && (
            <div
              role="alert"
              className="mt-3 text-[12.5px] px-3 py-2 rounded-md"
              style={{
                background: 'var(--tone-red-bg)',
                color: 'var(--tone-red-text)',
                border: '1px solid var(--tone-red-border)',
              }}
            >
              {localError ?? error}
            </div>
          )}
        </div>

        <div
          className="border-t px-6 py-4 flex items-center justify-end gap-2"
          style={{ borderColor: 'var(--border-soft)' }}
        >
          <button onClick={onCancel} disabled={pending} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button onClick={submit} disabled={pending} className="btn btn-primary btn-sm">
            <I_Send size={14} /> {pending ? 'Publishing…' : 'Publish role'}
          </button>
        </div>
      </div>
    </div>
  );
}
