/**
 * ProfilePreview — the final review before go-live. PRE.8: renders the COMPLETE profile (every captured
 * field grouped by the 6 sections) via the shared `ProfileDetail` from `@artpark/ui`, with a per-section
 * "Edit" that jumps back to that step (free navigation, PRE.5). "Make my profile live" calls the REAL
 * go-live; a 422 (incomplete) surfaces its missing-fields message. The SAME `ProfileDetail` powers HR's
 * read-only CandidateModal profile view, so the candidate previews exactly what HR sees.
 */
import { ProfileDetail } from '@artpark/ui';
import { I_ArrowR } from '../icons';
import { useGoLive } from '../../lib/candidateQueries';
import type { WizardForm } from '../../pages/ProfileWizard';

export function ProfilePreview({
  form,
  onEdit,
  onLive,
}: {
  form: WizardForm;
  onEdit: (step?: number) => void;
  onLive: () => void;
}): JSX.Element {
  const goLive = useGoLive();
  const first = form.firstName ?? '';
  const last = form.lastName ?? '';
  const name = `${first} ${last}`.trim() || 'Your name';
  const initials = `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase() || '—';

  return (
    <div>
      <div
        className="text-[12px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--art-blue)' }}
      >
        READY TO GO LIVE?
      </div>
      <h1
        className="font-display text-[32px] leading-[1.15] mb-3"
        style={{ color: 'var(--art-black)' }}
      >
        Looks good?
      </h1>
      <p className="text-[15px] mb-8" style={{ color: 'var(--text-muted)' }}>
        This is exactly what founders, recruiters, and the ARTPARK Talent team will see.
      </p>

      <div className="bg-white rounded-xl border p-6 mb-6" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-start gap-4 mb-2">
          <div
            className="w-20 h-20 rounded-full flex items-center justify-center text-white font-display font-semibold text-[24px] shrink-0"
            style={{ background: 'var(--art-blue)' }}
          >
            {initials}
          </div>
          <div>
            <div className="font-display text-[26px]" style={{ color: 'var(--art-black)' }}>
              {name}
            </div>
            {/* Tagline is no longer collected in the wizard; still shown for candidates who have one. */}
            {form.tagline ? (
              <div className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
                {form.tagline}
              </div>
            ) : null}
          </div>
        </div>

        {/* The complete, section-grouped profile — shared with HR's read-only view. */}
        <ProfileDetail profile={form} onEditSection={(step) => onEdit(step)} />
      </div>

      {goLive.isError && (
        <div
          className="mb-4 px-4 py-3 text-[13px] rounded-md"
          role="alert"
          style={{
            background: 'var(--tone-red-bg, #fff0f0)',
            border: '1px solid var(--tone-red-border, #f8c2c4)',
            color: 'var(--red-text, #d23b40)',
          }}
        >
          {goLive.error.message}
        </div>
      )}

      <div
        className="flex items-center justify-between pt-4 border-t"
        style={{ borderColor: 'var(--border-soft)' }}
      >
        <button
          type="button"
          onClick={() => onEdit()}
          className="text-[14px] font-semibold"
          style={{ color: 'var(--text-muted)' }}
        >
          ← Edit profile
        </button>
        <button
          type="button"
          disabled={goLive.isPending}
          onClick={() => goLive.mutate(undefined, { onSuccess: onLive })}
          className="btn btn-primary"
        >
          {goLive.isPending ? 'Publishing…' : 'Make my profile live'} <I_ArrowR size={15} />
        </button>
      </div>
    </div>
  );
}
