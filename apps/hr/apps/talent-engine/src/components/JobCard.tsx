import type { PublicRole, FitBreakdown } from '@artpark/shared-types';
import { I_Briefcase, I_MapPin } from './icons';
import { companyOf, companyShortOf, jobTypeLabel, postedAgo, tagsOf } from '../lib/roleView';

/* Ported from the v8 prototype JobCard (ARTPARK_Talent_Engine_Demo_v8.html, lines 837–878). The v8
   `job` object's presentational fields (company, companyShort, tags, posted) are derived from the
   contract PublicRole via roleView.ts — see the note there. All roles in v1 are ARTPARK-team, so the
   track badge is fixed to "ARTPARK".

   The `fit` breakdown (passed on the signed-in matched Browse) is NOT rendered to candidates: the FIT
   score, "Matched" chip, and "why this matches you" reasons are an internal HR/TIR signal and are
   hidden candidate-side. The prop is kept so the data still flows and this can be re-enabled later. */
export function JobCard({
  role,
  onClick,
  fit: _fit,
}: {
  role: PublicRole;
  onClick: () => void;
  fit?: FitBreakdown | undefined;
}): JSX.Element {
  const tags = tagsOf(role);
  const posted = postedAgo(role);
  return (
    <div
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className="cursor-pointer bg-white border rounded-xl p-6 transition hover:shadow-md hover:-translate-y-0.5"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center font-display font-semibold text-[13px]"
            style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
          >
            {companyShortOf(role)}
          </div>
          <div>
            {role.tirEntity ? (
              <>
                {/* The employer leads, highlighted. */}
                <div className="text-[13px] font-bold" style={{ color: 'var(--art-blue)' }}>
                  {role.tirEntity}
                </div>
                {/* ARTPARK's own internal roles read "Internal hiring"; a TIR company reads
                    "Hiring via ARTPARK" (ARTPARK is the platform). */}
                <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-soft)' }}>
                  {role.tirEntity === 'ARTPARK' ? 'Internal hiring' : 'Hiring via ARTPARK'}
                </div>
              </>
            ) : (
              <>
                <div className="text-[13px] font-semibold" style={{ color: 'var(--text)' }}>
                  {companyOf(role)}
                </div>
                <span className="badge badge-purple mt-0.5" style={{ fontSize: '10px' }}>
                  ARTPARK
                </span>
              </>
            )}
          </div>
        </div>
        {/* FIT score + "Matched" chip intentionally NOT shown to candidates — the score is an internal
            HR/TIR signal. (The `fit` prop still flows; we simply don't render it candidate-side.) */}
      </div>
      <div className="mb-2">
        <div
          className="font-display text-[18px] leading-tight"
          style={{ color: 'var(--art-black)' }}
        >
          {role.title}
        </div>
      </div>
      <p
        className="text-[13px] leading-[1.55] mb-4 line-clamp-2"
        style={{ color: 'var(--text-muted)' }}
      >
        {role.jd?.summary ?? ''}
      </p>
      {/* "Why this matches you" reasons intentionally NOT shown to candidates (score-derived). */}
      <div
        className="flex items-center gap-4 text-[12px] mb-4"
        style={{ color: 'var(--text-muted)' }}
      >
        <span className="flex items-center gap-1">
          <I_MapPin size={13} />
          {role.location?.split(' ')[0] ?? 'Bangalore'}
        </span>
        <span className="flex items-center gap-1">
          <I_Briefcase size={13} />
          {jobTypeLabel(role)}
        </span>
      </div>
      <div
        className="flex items-center justify-between pt-3 border-t"
        style={{ borderColor: 'var(--border-soft)' }}
      >
        <div className="flex gap-1.5 flex-wrap min-w-0">
          {tags.slice(0, 3).map((t, i) => (
            <span
              key={i}
              className="badge badge-purple max-w-full"
              style={{
                fontSize: '11px',
                padding: '2px 9px',
                whiteSpace: 'normal',
                wordBreak: 'break-word',
              }}
            >
              {t}
            </span>
          ))}
        </div>
        {posted && (
          <span className="text-[11px] shrink-0" style={{ color: 'var(--text-soft)' }}>
            {posted}
          </span>
        )}
      </div>
    </div>
  );
}
