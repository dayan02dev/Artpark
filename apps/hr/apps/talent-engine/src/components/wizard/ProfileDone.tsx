/**
 * ProfileDone — the go-live success screen (v8 ProfileDone). The candidate's profile is now live; they
 * can Browse their FIT-matched roles or view MyApplications.
 *
 * Point 3: when the candidate arrived from a specific role (clicked "Create your profile" on a job),
 * the primary action takes them straight back to THAT role to apply, so they don't lose the job they
 * came for. Without a `fromRole`, it falls back to the generic "Browse open roles".
 */
import { I_ArrowR, I_Check } from '../icons';

export function ProfileDone({
  fromRole,
  onReturnToRole,
  onBrowse,
  onApplications,
}: {
  fromRole?: string | null;
  onReturnToRole?: (() => void) | undefined;
  onBrowse: () => void;
  onApplications: () => void;
}): JSX.Element {
  const returning = Boolean(fromRole && onReturnToRole);
  return (
    <div className="max-w-[760px] mx-auto px-8 py-16 text-center">
      <div
        className="w-16 h-16 rounded-full mx-auto mb-6 flex items-center justify-center"
        style={{ background: 'rgba(47,111,98,0.11)', color: 'var(--art-green)' }}
      >
        <I_Check size={30} stroke={2.6} />
      </div>
      <h1 className="font-display text-[32px] mb-3" style={{ color: 'var(--art-black)' }}>
        Your profile is live.
      </h1>
      <p className="text-[15px] mb-8 leading-[1.7]" style={{ color: 'var(--text-muted)' }}>
        {returning
          ? 'You can now apply to the role you were looking at with one click — we’ll share your profile with the hiring team.'
          : 'Founders and recruiters across the ARTPARK ecosystem can now find you. Browse open roles and apply with one click.'}
      </p>
      <div className="flex items-center justify-center gap-3">
        {returning ? (
          <>
            <button type="button" onClick={onReturnToRole} className="btn btn-primary">
              Continue to apply <I_ArrowR size={15} />
            </button>
            <button type="button" onClick={onBrowse} className="btn btn-ghost">
              Browse open roles
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onBrowse} className="btn btn-primary">
              Browse open roles
            </button>
            <button type="button" onClick={onApplications} className="btn btn-ghost">
              My applications
            </button>
          </>
        )}
      </div>
    </div>
  );
}
