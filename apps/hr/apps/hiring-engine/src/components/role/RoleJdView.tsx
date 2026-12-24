/**
 * RoleJdView — the ONE readable "real posting" renderer for a role's full JD. Extracted from the
 * finance review screen (FIN.4) so the finance review and the HR role-detail page share the SAME
 * renderer (no third variant). Renders title, meta line, family/sub-family, summary, about, the three
 * bullet sections, and the skills chips — everything a candidate would see, laid out like a posting.
 *
 * Pure presentation: it takes a `Role` and reads `role.jd` + the role's structured fields; it never
 * fetches or mutates. `showTitleBlock` lets a host that already renders its own header (e.g. a page
 * with a status/actions bar) suppress the title/meta so the JD body isn't duplicated.
 */
import type { CustomQuestionType, Role } from '@artpark/shared-types';
import { StatusBadge, I_MapPin } from '../../ui/index.js';
import { workModeLabel, jobTypeLabel, experienceLabel } from '../../ui/labels.js';

export function RoleJdView({
  role,
  showTitleBlock = true,
}: {
  role: Role;
  showTitleBlock?: boolean;
}): JSX.Element {
  const jd = role.jd ?? {};
  const hasBody =
    Boolean(jd.summary) ||
    Boolean(jd.about) ||
    Boolean(jd.doing?.length) ||
    Boolean(jd.looking?.length) ||
    Boolean(jd.nice?.length);
  return (
    <div>
      {showTitleBlock && (
        <>
          <div className="flex items-center gap-2 mb-3">
            <StatusBadge status={role.status} />
            {role.team && (
              <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
                {role.team}
              </span>
            )}
          </div>
          <h2
            className="font-display text-[26px] leading-tight mb-2"
            style={{ color: 'var(--art-black)' }}
          >
            {role.title}
          </h2>
          <div
            className="text-[13px] flex items-center gap-1.5 flex-wrap mb-1"
            style={{ color: 'var(--text-muted)' }}
          >
            <span className="inline-flex items-center gap-1">
              <I_MapPin size={13} /> {role.location ?? 'Bangalore'}
            </span>
            <span aria-hidden>·</span>
            <span>{workModeLabel(role.workMode)}</span>
            <span aria-hidden>·</span>
            <span>{jobTypeLabel(role.jobType)}</span>
            <span aria-hidden>·</span>
            <span>{experienceLabel(role.experience)}</span>
          </div>
          <div
            className="text-[11.5px] font-bold tracking-wider mb-4"
            style={{ color: 'var(--art-blue)' }}
          >
            {role.jobFamily.toUpperCase()}
            {role.subFamily ? ` · ${role.subFamily.toUpperCase()}` : ''}
          </div>
        </>
      )}

      {jd.summary && (
        <p className="text-[14px] leading-[1.65] mb-5" style={{ color: 'var(--text)' }}>
          {jd.summary}
        </p>
      )}
      {jd.about && <JdBlock title="About the role" body={jd.about} />}
      {jd.doing?.length ? <JdBullets title="What you'll do" items={jd.doing} /> : null}
      {jd.looking?.length ? <JdBullets title="What we're looking for" items={jd.looking} /> : null}
      {jd.nice?.length ? <JdBullets title="Nice to have" items={jd.nice} /> : null}

      {!hasBody && (
        <p className="text-[13px] italic" style={{ color: 'var(--text-soft)' }}>
          No job description details yet.
        </p>
      )}

      {(role.requiredSkills?.length || role.niceToHaveSkills?.length) && (
        <div className="mt-5 pt-5 border-t" style={{ borderColor: 'var(--border-soft)' }}>
          <div
            className="text-[11px] font-bold tracking-wider mb-2"
            style={{ color: 'var(--text-muted)' }}
          >
            SKILLS
          </div>
          <div className="flex flex-wrap gap-2">
            {(role.requiredSkills ?? []).map((s) => (
              <span
                key={s}
                className="px-2.5 py-1 rounded-full text-[12px] font-semibold"
                style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
              >
                {s}
              </span>
            ))}
            {(role.niceToHaveSkills ?? []).map((s) => (
              <span
                key={s}
                className="px-2.5 py-1 rounded-full text-[12px]"
                style={{ background: 'var(--bg-soft)', color: 'var(--text-muted)' }}
              >
                {s}
              </span>
            ))}
          </div>
        </div>
      )}
      {role.customQuestions && role.customQuestions.length > 0 && (
        <div className="mt-5">
          <div
            className="text-[11px] font-bold tracking-wider mb-2"
            style={{ color: 'var(--text-muted)' }}
          >
            APPLICATION QUESTIONS
          </div>
          <ol
            className="space-y-1.5 text-[13.5px] list-decimal pl-5"
            style={{ color: 'var(--text)' }}
          >
            {role.customQuestions.map((q) => (
              <li key={q.id} className="leading-[1.55]">
                {q.label}
                <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
                  {' '}
                  · {QUESTION_TYPE_LABEL[q.type]}
                  {q.options?.length ? ` (${q.options.join(' / ')})` : ''}
                  {q.required ? ' · must answer' : ' · optional'}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

const QUESTION_TYPE_LABEL: Record<CustomQuestionType, string> = {
  short_text: 'short answer',
  long_text: 'paragraph',
  yes_no: 'yes / no',
  single_choice: 'pick one',
  multi_select: 'pick any',
};

function JdBlock({ title, body }: { title: string; body: string }) {
  return (
    <div className="mb-5">
      <div
        className="text-[11px] font-bold tracking-wider mb-1.5"
        style={{ color: 'var(--text-muted)' }}
      >
        {title.toUpperCase()}
      </div>
      <p
        className="text-[13.5px] leading-[1.65] whitespace-pre-line"
        style={{ color: 'var(--text)' }}
      >
        {body}
      </p>
    </div>
  );
}

function JdBullets({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mb-5">
      <div
        className="text-[11px] font-bold tracking-wider mb-2"
        style={{ color: 'var(--text-muted)' }}
      >
        {title.toUpperCase()}
      </div>
      <ul className="space-y-1.5 text-[13.5px]" style={{ color: 'var(--text)' }}>
        {items.map((it, i) => (
          <li key={i} className="flex gap-2.5 leading-[1.55]">
            <span
              className="mt-2 w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: 'var(--art-blue)' }}
            />
            <span>{it}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
