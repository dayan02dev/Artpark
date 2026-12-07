import { useNavigate } from 'react-router-dom';
import { I_ArrowR } from '../components/icons';
import { JobCard } from '../components/JobCard';
import { usePublicRoles } from '../lib/rolesQueries';

/* Ported from the v8 prototype Landing (ARTPARK_Talent_Engine_Demo_v8.html, lines 672–832). Hero,
   "Why ARTPARK", and the bottom CTA are verbatim. v1 scope is the ARTPARK track only (no portfolio
   startups — deferred), so the v8 "two tracks" grid is dropped and "Featured this week" is fed by
   the real /public/roles list instead of the v8 JOBS seed. */
export function Landing(): JSX.Element {
  const navigate = useNavigate();
  const { data } = usePublicRoles();
  const featured = (data?.items ?? []).slice(0, 3);

  return (
    <div>
      {/* HERO */}
      <section className="hero-bg border-b" style={{ borderColor: 'var(--border-soft)' }}>
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-20 pb-16 sm:pb-24">
          <div
            className="text-[13px] font-semibold tracking-[0.2em] mb-6"
            style={{ color: 'var(--art-blue)' }}
          >
            CAREERS · ARTPARK @ IISc
          </div>
          <h1
            className="font-display-light text-[40px] sm:text-[56px] lg:text-[72px] leading-[1.08] max-w-[920px] tracking-tight"
            style={{ color: 'var(--art-black)' }}
          >
            Build at the heart of India&apos;s{' '}
            <span style={{ color: 'var(--art-blue)' }} className="font-display">
              AI &amp; Robotics Ecosystem.
            </span>
          </h1>
          <p
            className="mt-8 text-[18px] max-w-[680px] leading-[1.6]"
            style={{ color: 'var(--text-muted)' }}
          >
            Find a role at ARTPARK. One profile. Founders and Recruiters come to you.
          </p>
          <div className="mt-8 lg:mt-10 flex flex-wrap items-center gap-3 sm:gap-4">
            <button onClick={() => navigate('/roles')} className="btn btn-primary">
              Browse open roles <I_ArrowR size={16} />
            </button>
            <button onClick={() => navigate('/signin')} className="btn btn-ghost">
              Create your profile
            </button>
          </div>
        </div>
      </section>

      {/* FEATURED ROLES */}
      {featured.length > 0 && (
        <section
          className="py-24 border-b"
          style={{ borderColor: 'var(--border-soft)', background: 'var(--bg-soft)' }}
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-10 lg:mb-12">
              <div>
                <div
                  className="text-[13px] font-semibold tracking-[0.2em] mb-3"
                  style={{ color: 'var(--art-blue)' }}
                >
                  FEATURED THIS WEEK
                </div>
                <h2 className="font-display text-[40px]" style={{ color: 'var(--art-black)' }}>
                  Roles worth a closer look.
                </h2>
              </div>
              <button
                onClick={() => navigate('/roles')}
                className="text-[14px] font-semibold flex items-center gap-1 hover:gap-2 transition-all"
                style={{ color: 'var(--art-blue)' }}
              >
                See all open roles <I_ArrowR size={14} />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
              {featured.map((role) => (
                <JobCard key={role.id} role={role} onClick={() => navigate(`/roles/${role.id}`)} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* WHY ARTPARK */}
      <section className="py-24 border-b" style={{ borderColor: 'var(--border-soft)' }}>
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
          <div
            className="text-[13px] font-semibold tracking-[0.2em] mb-3"
            style={{ color: 'var(--art-blue)' }}
          >
            WHY ARTPARK
          </div>
          <h2
            className="font-display text-[40px] mb-14 max-w-[600px]"
            style={{ color: 'var(--art-black)' }}
          >
            A different kind of <span style={{ color: 'var(--art-blue)' }}>careers page.</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 lg:gap-10">
            <div>
              <div className="font-display text-[20px] mb-4" style={{ color: 'var(--art-black)' }}>
                One profile, matched to you.
              </div>
              <p className="text-[14px] leading-[1.65]" style={{ color: 'var(--text-muted)' }}>
                Build your profile once. The ARTPARK team can discover you. Notice period, role
                family, organisation preference — we ask the right questions for India.
              </p>
            </div>
            <div>
              <div className="font-display text-[20px] mb-4" style={{ color: 'var(--art-black)' }}>
                Founders and Recruiters come to you.
              </div>
              <p className="text-[14px] leading-[1.65]" style={{ color: 'var(--text-muted)' }}>
                Set your status to open and let the work find you. Roles get matched to your stated
                preferences, not surfaced by gameable algorithms.
              </p>
            </div>
            <div>
              <div className="font-display text-[20px] mb-4" style={{ color: 'var(--art-black)' }}>
                Curated, not crowdsourced.
              </div>
              <p className="text-[14px] leading-[1.65]" style={{ color: 'var(--text-muted)' }}>
                Every project is funded, scoped, and led by senior researchers at ARTPARK @ IISc
                Bangalore. No spray-and-pray listings.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* BOTTOM CTA */}
      <section className="py-24" style={{ background: 'var(--art-blue)' }}>
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="font-display-light text-[48px] text-white mb-6">
            Ready to find your role?
          </h2>
          <p
            className="text-[17px] mb-10 max-w-[560px] mx-auto"
            style={{ color: 'rgba(255,255,255,0.85)' }}
          >
            Six minutes to build your profile. A lifetime of warm intros from India&apos;s deep-tech
            founders and researchers.
          </p>
          <button
            onClick={() => navigate('/signin')}
            className="btn hover:opacity-90"
            style={{ background: '#fff', color: 'var(--art-blue)' }}
          >
            Create your profile →
          </button>
        </div>
      </section>
    </div>
  );
}
