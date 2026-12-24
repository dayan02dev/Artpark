import { useNavigate, useParams } from 'react-router-dom';
import { I_ArrowR, I_ChevL, I_MapPin } from '../components/icons';
import { ApplyPanel } from '../components/ApplyPanel';
import { usePublicRole } from '../lib/rolesQueries';
import {
  companyOf,
  companyShortOf,
  experienceLabel,
  jobTypeLabel,
  workModeLabel,
  categoryOf,
} from '../lib/roleView';

/* Ported from the v8 prototype JobDetail (ARTPARK_Talent_Engine_Demo_v8.html, lines 1055–1178).
   The layout, breadcrumb, JD sections, and sticky apply card are ported from v8; data comes from
   GET /public/roles/{id}. The apply card is the ApplyPanel (2.B.4 → CS3.5): a live-profile candidate
   applies with their profile (authenticated POST /applications → real FIT); a candidate without a
   live profile is routed to build one; a signed-out visitor is sent to sign in and returned here. */

export function JobDetail(): JSX.Element {
  const navigate = useNavigate();
  const { roleId } = useParams<{ roleId: string }>();
  const { data: role, isLoading, isError } = usePublicRole(roleId);

  if (isLoading) {
    return (
      <div
        className="max-w-[1280px] mx-auto px-8 py-24 text-center text-[14px]"
        style={{ color: 'var(--text-muted)' }}
      >
        Loading role…
      </div>
    );
  }

  if (isError || !role) {
    return (
      <div className="max-w-[720px] mx-auto px-8 py-24 text-center">
        <div className="font-display text-[24px] mb-3" style={{ color: 'var(--art-black)' }}>
          This role isn&apos;t open.
        </div>
        <p className="text-[14px] mb-6" style={{ color: 'var(--text-muted)' }}>
          It may have been filled or paused. Browse the roles that are still open.
        </p>
        <button onClick={() => navigate('/roles')} className="btn btn-primary">
          Back to open roles <I_ArrowR size={15} />
        </button>
      </div>
    );
  }

  const jd = role.jd;
  const about =
    jd?.about ??
    (jd?.summary
      ? `${jd.summary} The hiring team is finalising the full job description — apply anyway, and we'll route your profile.`
      : '');
  const doing = jd?.doing ?? [];
  const looking = jd?.looking ?? [];
  const nice = jd?.nice ?? [];

  return (
    <div>
      {/* Breadcrumb */}
      <div
        className="border-b"
        style={{ borderColor: 'var(--border-soft)', background: 'var(--bg-soft)' }}
      >
        <div
          className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 text-[13px] flex items-center gap-2"
          style={{ color: 'var(--text-muted)' }}
        >
          <button
            onClick={() => navigate('/roles')}
            className="hover:underline flex items-center gap-1"
          >
            <I_ChevL size={14} /> Back to open roles
          </button>
        </div>
      </div>

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12">
        {/* Left column - role content */}
        <div className="lg:col-span-2 min-w-0">
          <div className="flex items-center gap-4 mb-6">
            <div
              className="w-14 h-14 rounded-xl flex items-center justify-center font-display font-semibold text-[18px]"
              style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
            >
              {companyShortOf(role)}
            </div>
            <div>
              {role.tirEntity ? (
                <>
                  {/* The employer leads, highlighted. */}
                  <div className="text-[16px] font-bold" style={{ color: 'var(--art-blue)' }}>
                    {role.tirEntity}
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-soft)' }}>
                    {role.tirEntity === 'ARTPARK' ? 'Internal hiring' : 'Hiring via ARTPARK'}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                    {companyOf(role)}
                  </div>
                  <div
                    className="text-[11px] font-bold tracking-wider mt-1"
                    style={{ color: 'var(--art-blue)' }}
                  >
                    ARTPARK
                  </div>
                </>
              )}
            </div>
          </div>

          <h1
            className="font-display text-[28px] sm:text-[36px] leading-[1.15] mb-5"
            style={{ color: 'var(--art-black)' }}
          >
            {role.title}
          </h1>

          <div
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] mb-3 pb-6 border-b"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border-soft)' }}
          >
            <span className="flex items-center gap-1.5">
              <I_MapPin size={14} />
              {role.location ?? 'Bangalore'}
            </span>
            <span>·</span>
            <span>{workModeLabel(role)}</span>
            <span>·</span>
            <span>{jobTypeLabel(role)}</span>
            <span>·</span>
            <span>{experienceLabel(role)}</span>
          </div>

          <div
            className="text-[11px] font-bold tracking-wider mt-4 mb-1"
            style={{ color: 'var(--text-muted)' }}
          >
            CATEGORY
          </div>
          <div className="text-[13px] mb-8" style={{ color: 'var(--text)' }}>
            {categoryOf(role)}
          </div>

          {about && (
            <section className="mb-10">
              <h2 className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
                About the role
              </h2>
              <p className="text-[15px] leading-[1.7]" style={{ color: 'var(--text)' }}>
                {about}
              </p>
            </section>
          )}

          {doing.length > 0 && <BulletSection title="What you'll do" items={doing} />}
          {looking.length > 0 && <BulletSection title="What we're looking for" items={looking} />}
          {nice.length > 0 && <BulletSection title="Nice to have" items={nice} />}

          {/* About the TIR COMPANY (the employer) — shown above "About ARTPARK" so the candidate knows
              who they're applying to. Only present for a TIR role that carries an overview. */}
          {role.tirEntity && role.tirEntity !== 'ARTPARK' && role.tirOverview && (
            <section className="mb-8">
              <h2 className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
                About {role.tirEntity}
              </h2>
              <p className="text-[15px] leading-[1.7]" style={{ color: 'var(--text)' }}>
                {role.tirOverview}
              </p>
            </section>
          )}

          <section>
            <h2 className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
              About ARTPARK
            </h2>
            <p className="text-[15px] leading-[1.7]" style={{ color: 'var(--text)' }}>
              {role.tirEntity && role.tirEntity !== 'ARTPARK' ? (
                <>
                  {role.tirEntity} is hiring through ARTPARK — AI &amp; Robotics Technology Park @
                  IISc — a non-profit foundation under a public-private partnership between the
                  Indian Institute of Science and AI Foundry, with funding from the Department of
                  Science and Technology, Government of India. ARTPARK provides the platform and
                  talent ecosystem that helps its Technology Innovators in Residence (TIRs) build
                  and hire.
                </>
              ) : (
                <>
                  ARTPARK — AI &amp; Robotics Technology Park @ IISc — is a non-profit foundation
                  set up under a public-private partnership between the Indian Institute of Science
                  and AI Foundry, with funding from the Department of Science and Technology,
                  Government of India. Our mandate is to catalyse a thriving deep-tech innovation
                  ecosystem in AI and robotics, with a strong focus on societal impact.
                </>
              )}
            </p>
          </section>

          {/* Engagement terms — a fixed disclaimer under every TIR posting (a role owned by a TIR
              entity). NOT shown for ARTPARK's own internal roles (those are ARTPARK roles, not a TIR
              consulting engagement). Makes the consulting-with-a-TIR nature explicit. */}
          {role.tirEntity && role.tirEntity !== 'ARTPARK' && (
            <section className="mt-8">
              <div
                className="rounded-md border p-4 text-[13px] leading-[1.6]"
                style={{
                  borderColor: 'var(--border)',
                  background: 'var(--bg-soft, #f6f6f8)',
                  color: 'var(--text-muted)',
                }}
              >
                <span className="font-semibold" style={{ color: 'var(--text)' }}>
                  Engagement terms:
                </span>{' '}
                This is a consulting contract role with an ARTPARK TIR entity, not a full-time role
                at ARTPARK. It may transition to full-time employment with the TIR entity in the
                future, subject to business needs and mutual agreement.
              </div>
            </section>
          )}
        </div>

        {/* Right column - sticky apply card */}
        <div className="lg:col-span-1">
          <div className="lg:sticky lg:top-8">
            <div
              className="bg-white border rounded-xl p-6"
              style={{ borderColor: 'var(--border)' }}
            >
              <ApplyPanel
                roleId={role.id}
                roleTitle={role.title}
                isDemo={role.isDemo ?? false}
                questions={role.customQuestions ?? []}
              />

              <div
                className="border-t mt-6 pt-6 space-y-4 text-[13px]"
                style={{ borderColor: 'var(--border-soft)' }}
              >
                <DetailRow label="LOCATION" value={role.location ?? 'Bangalore'} />
                <DetailRow label="WORK MODE" value={workModeLabel(role)} />
                <DetailRow label="TYPE" value={jobTypeLabel(role)} />
                <DetailRow label="CATEGORY" value={categoryOf(role)} />
                {role.team && <DetailRow label="TEAM" value={role.team} />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BulletSection({ title, items }: { title: string; items: string[] }): JSX.Element {
  return (
    <section className="mb-10">
      <h2 className="font-display text-[20px] mb-3" style={{ color: 'var(--art-black)' }}>
        {title}
      </h2>
      <ul className="space-y-2.5 text-[15px] leading-[1.6]" style={{ color: 'var(--text)' }}>
        {items.map((d, i) => (
          <li key={i} className="flex gap-3">
            <span
              className="mt-2.5 w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: 'var(--art-blue)' }}
            ></span>
            <span>{d}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <div
        className="text-[11px] font-bold tracking-wider mb-1"
        style={{ color: 'var(--text-muted)' }}
      >
        {label}
      </div>
      <div style={{ color: 'var(--text)' }}>{value}</div>
    </div>
  );
}
