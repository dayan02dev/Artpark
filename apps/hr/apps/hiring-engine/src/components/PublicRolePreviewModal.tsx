/**
 * PublicRolePreviewModal — ported verbatim from the v8 hiring `PublicRolePreviewModal`. Shows
 * exactly how a candidate sees the role on artpark.in/careers. Uses the canonical `.shadow-modal`.
 * Enum codes are mapped to v8 display labels via the label layer.
 */
import { useEffect } from 'react';
import type { Role } from '@artpark/shared-types';
import {
  I_Globe,
  I_External,
  I_X,
  I_MapPin,
  workModeLabel,
  jobTypeLabel,
  experienceLabel,
} from '../ui/index.js';
import { CAREERS_HOST } from '../lib/apiClient.js';

interface PublicRolePreviewModalProps {
  role: Role;
  onClose: () => void;
}

export function PublicRolePreviewModal({ role, onClose }: PublicRolePreviewModalProps) {
  // Close on Escape (a11y).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(36, 36, 36, 0.6)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Public role preview"
    >
      <div
        className="bg-white rounded-2xl shadow-modal max-w-[760px] w-full max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sticky top-0 bg-white border-b px-6 py-3 flex items-center justify-between"
          style={{ borderColor: 'var(--border-soft)' }}
        >
          <div className="flex items-center gap-2">
            <I_Globe size={16} style={{ color: 'var(--art-blue)' }} />
            <h2 className="font-display text-[15px]" style={{ color: 'var(--art-black)' }}>
              Public page · {CAREERS_HOST}
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="#"
              onClick={(e) => e.preventDefault()}
              className="text-[12px] font-semibold flex items-center gap-1"
              style={{ color: 'var(--art-blue)' }}
            >
              <I_External size={12} /> Open in new tab
            </a>
            <button onClick={onClose} className="p-1 rounded hover:bg-gray-100" aria-label="Close">
              <I_X size={18} />
            </button>
          </div>
        </div>
        <div className="p-8">
          <div
            className="text-[11px] font-bold tracking-wider mb-1"
            style={{ color: 'var(--art-blue)' }}
          >
            ARTPARK @ IISc
          </div>
          <h1
            className="font-display text-[28px] leading-tight mb-3"
            style={{ color: 'var(--art-black)' }}
          >
            {role.title}
          </h1>
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] mb-3 pb-4 border-b"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border-soft)' }}
          >
            <span className="flex items-center gap-1">
              <I_MapPin size={12} /> {role.location}
            </span>
            <span>·</span>
            <span>{workModeLabel(role.workMode)}</span>
            <span>·</span>
            <span>{jobTypeLabel(role.jobType)}</span>
            <span>·</span>
            <span>{experienceLabel(role.experience)}</span>
          </div>
          <div
            className="text-[11px] font-bold tracking-wider mb-1"
            style={{ color: 'var(--text-muted)' }}
          >
            JOB FAMILY · SUB-FAMILY
          </div>
          <div className="text-[13px] mb-6" style={{ color: 'var(--text)' }}>
            {role.jobFamily} <span style={{ color: 'var(--text-muted)' }}>/</span>{' '}
            {role.subFamily ?? '—'}
          </div>

          <h3 className="font-display text-[16px] mb-2" style={{ color: 'var(--art-black)' }}>
            About the role
          </h3>
          <p className="text-[14px] leading-[1.7] mb-5" style={{ color: 'var(--text)' }}>
            {role.jd?.about ?? role.jd?.summary ?? ''}
          </p>

          <button className="btn btn-primary" disabled>
            Apply with your profile →
          </button>
          <p className="text-[11.5px] mt-3" style={{ color: 'var(--text-soft)' }}>
            This is exactly how candidates see the role on {CAREERS_HOST}.
          </p>
        </div>
      </div>
    </div>
  );
}
