import { Link } from 'react-router-dom';
import type { PublicRole } from '@artpark/shared-types';
import { I_Briefcase, I_MapPin } from '../components/icons';
import { usePublicRoles } from '../lib/rolesQueries';
import { companyOf, companyShortOf, jobTypeLabel, postedAgo, tagsOf } from '../lib/roleView';

/* The ARTPARK website redesign's Careers landing (artpark-pages/careers/index.html): hero with the
   open-roles stat, three featured roles, "Why ARTPARK", and the blue call to action. The reference's
   hardcoded figures come from the real /public/roles list here — the stat is its `total`, the
   featured cards are its first three roles — and its routes map to this app's: /careers/browse →
   /roles, /careers/job → /roles/:roleId, /apply (sign-up) → /signin. */

const HERO_IMG = '/prog-soldering.jpg';

// Reference layout: 1180px of content inside 24px gutters, pill buttons, Trebuchet display heads.
const WRAP = 'max-w-[1228px] mx-auto px-6';
const PILL = 'rounded-full gap-2.5 leading-[1.55]';
const H2 = 'font-display text-[clamp(32px,4vw,48px)] leading-[1.06] text-balance';

const WHY = [
  {
    title: 'One profile, matched to you.',
    body: 'Build your profile once. The ARTPARK team can discover you. Notice period, role family, organisation preference — we ask the right questions for India.',
  },
  {
    title: 'Founders and recruiters come to you.',
    body: 'Set your status to open and let the work find you. Roles get matched to your stated preferences, not surfaced by gameable algorithms.',
  },
  {
    title: 'Curated, not crowdsourced.',
    body: 'Every project is funded, scoped, and led by senior researchers at ARTPARK @ IISc Bangalore. No spray-and-pray listings.',
  },
];

export function Landing(): JSX.Element {
  const { data } = usePublicRoles();
  const featured = (data?.items ?? []).slice(0, 3);
  const openRoles = data?.total ?? 0;

  return (
    // The reference's body line-height (Tailwind's preflight resets the app's body to 1.5).
    <div className="leading-[1.55]">
      {/* HERO */}
      <section className="py-[clamp(56px,8vw,96px)]">
        <div
          className={`${WRAP} grid grid-cols-1 items-center gap-[clamp(28px,5vw,72px)] min-[901px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]`}
        >
          <div>
            <div className="eyebrow-rule">Careers · ARTPARK @ IISc</div>
            <h1
              className="mt-5 font-display text-[clamp(44px,6.4vw,80px)] leading-[1.03] text-balance"
              style={{ color: 'var(--art-black)' }}
            >
              Build at the heart of India&apos;s{' '}
              <span style={{ color: 'var(--art-blue)' }}>AI &amp; Robotics</span> ecosystem.
            </h1>
            <p
              className="mt-6 max-w-[680px] text-[18px] leading-[1.7]"
              style={{ color: 'var(--text-muted)' }}
            >
              Build one profile at ARTPARK @ IISc. Founders and recruiters across India&apos;s
              deep-tech ecosystem come to you — not the other way around.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link to="/signin" className={`btn btn-primary ${PILL}`}>
                Create your profile <span aria-hidden="true">→</span>
              </Link>
              <Link to="/roles" className={`btn btn-ghost ${PILL}`}>
                Browse open roles <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
          <figure className="relative">
            <img
              src={HERO_IMG}
              alt="Painting of an engineer soldering a circuit board at an ARTPARK lab bench"
              className="block w-full object-cover aspect-[16/10] min-[901px]:aspect-[4/5]"
              style={{ objectPosition: '35% 50%' }}
            />
            {openRoles > 0 && (
              <figcaption
                className="absolute bottom-7 left-4 min-[901px]:-left-7 max-w-[298px] border bg-white px-[18px] py-4 shadow-[0_18px_40px_-28px_rgba(0,0,0,0.5)]"
                style={{ borderColor: 'var(--border)' }}
              >
                <b
                  className="block font-display text-[34px] leading-none"
                  style={{ color: 'var(--art-blue)' }}
                >
                  {openRoles}
                </b>{' '}
                <span className="text-[13.5px]" style={{ color: 'var(--text-muted)' }}>
                  open {openRoles === 1 ? 'role' : 'roles'} across ARTPARK and its startups
                </span>
              </figcaption>
            )}
          </figure>
        </div>
      </section>

      {/* FEATURED ROLES */}
      {featured.length > 0 && (
        <section
          className="border-y py-[clamp(56px,7vw,88px)]"
          style={{ background: 'var(--bg-soft)', borderColor: 'var(--border)' }}
        >
          <div className={WRAP}>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div>
                <div className="eyebrow-rule">Featured this week</div>
                <h2 className={`mt-4 ${H2}`} style={{ color: 'var(--art-black)' }}>
                  Roles worth a <span style={{ color: 'var(--art-blue)' }}>closer look.</span>
                </h2>
              </div>
              <Link to="/roles" className="link-blue font-bold">
                See all open roles →
              </Link>
            </div>
            <div className="mt-9 grid grid-cols-1 gap-5 min-[981px]:grid-cols-3">
              {featured.map((role) => (
                <FeaturedRole key={role.id} role={role} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* WHY ARTPARK */}
      <section className="py-[clamp(56px,7vw,96px)]">
        <div className={WRAP}>
          <div className="eyebrow-rule">Why ARTPARK</div>
          <h2 className={`mt-4 ${H2}`} style={{ color: 'var(--art-black)' }}>
            A different kind of <span style={{ color: 'var(--art-blue)' }}>careers page.</span>
          </h2>
          <div
            className="mt-10 grid grid-cols-1 border-t-2 min-[901px]:grid-cols-3"
            style={{ borderColor: 'var(--art-black)' }}
          >
            {WHY.map(({ title, body }) => (
              <div key={title} className="pr-7 pt-[26px]">
                <h3
                  className="mb-2.5 font-display text-[22px] leading-[1.25] text-balance"
                  style={{ color: 'var(--art-black)' }}
                >
                  {title}
                </h3>
                <p className="text-[16px] leading-[1.7]" style={{ color: 'var(--text-muted)' }}>
                  {body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* BOTTOM CTA */}
      <section
        className="py-[clamp(64px,8vw,104px)] text-center text-white"
        style={{ background: 'var(--art-blue)' }}
      >
        <div className={WRAP}>
          <h2 className={H2}>
            Ready to find <span style={{ color: 'var(--art-light)' }}>your role?</span>
          </h2>
          <p
            className="mx-auto mt-[18px] max-w-[560px] text-[18px] leading-[1.7]"
            style={{ color: 'rgba(255, 255, 255, 0.88)' }}
          >
            Six minutes to build your profile. A lifetime of warm intros from India&apos;s deep-tech
            founders and researchers.
          </p>
          <Link
            to="/signin"
            className={`btn link-blue mt-[30px] ${PILL}`}
            style={{ background: 'var(--art-light)' }}
          >
            Create your profile <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
    </div>
  );
}

/* A featured role (reference `.cr-card`): the whole card links to the role. The employer line follows
   JobCard — a TIR role names its entity ("Internal hiring" when that is ARTPARK itself, else "Hiring
   via ARTPARK"); a team role names the team under ARTPARK. */
function FeaturedRole({ role }: { role: PublicRole }): JSX.Element {
  const summary = role.jd?.summary;
  const tags = tagsOf(role);
  return (
    <Link
      to={`/roles/${role.id}`}
      className="role-card flex flex-col gap-3 bg-white p-6"
      style={{ color: 'var(--art-black)' }}
    >
      <div className="flex items-center gap-3 text-[12.5px]" style={{ color: 'var(--text-soft)' }}>
        <span
          className="grid h-11 w-11 flex-none place-items-center rounded-sm font-display tracking-normal"
          style={{ background: 'var(--art-light)' }}
          aria-hidden="true"
        >
          {companyShortOf(role)}
        </span>
        <span>
          <b className="block text-[14px]">{role.tirEntity ?? companyOf(role)}</b>
          {role.tirEntity
            ? role.tirEntity === 'ARTPARK'
              ? 'Internal hiring'
              : 'Hiring via ARTPARK'
            : 'ARTPARK'}
        </span>
      </div>
      <h3 className="mt-1 font-display text-[21px] leading-[1.2] text-balance">{role.title}</h3>
      {summary && (
        <p className="text-[15px] leading-[1.6]" style={{ color: 'var(--text-muted)' }}>
          {summary}
        </p>
      )}
      <div
        className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-[13.5px]"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          <I_MapPin size={14} stroke={2} className="mr-1 inline align-[-2px]" />
          {role.location?.split(' ')[0] ?? 'Bangalore'}
        </span>
        <span>
          <I_Briefcase size={14} stroke={2} className="mr-1 inline align-[-2px]" />
          {jobTypeLabel(role)}
        </span>
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag, i) => (
            <span
              key={i}
              className="rounded-full border px-2.5 py-[3px] text-[12px] font-semibold"
              style={{
                background: 'var(--bg-soft)',
                borderColor: 'var(--border)',
                color: 'var(--text-muted)',
              }}
            >
              {tag}
            </span>
          ))}
        </div>
      )}
      <div
        className="mt-auto flex items-center justify-between gap-2.5 border-t pt-3.5 text-[12.5px]"
        style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
      >
        <span>{postedAgo(role)}</span>
        <span className="text-[14px] font-bold" style={{ color: 'var(--art-blue)' }}>
          View role →
        </span>
      </div>
    </Link>
  );
}
