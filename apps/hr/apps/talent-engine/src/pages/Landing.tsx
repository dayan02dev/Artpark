import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { PublicRole } from '@artpark/shared-types';
import { usePublicRoles } from '../lib/rolesQueries';
import { companyOf, companyShortOf, jobTypeLabel, postedAgo, tagsOf } from '../lib/roleView';
import siteCss from './landing/site.css?inline';
import siteHeader from './landing/site-header.html?raw';
import siteFooter from './landing/site-footer.html?raw';

/* The Careers landing is the ARTPARK website redesign's page (artpark-pages/careers/index.html)
   reproduced as is: the website header, the Careers sub-navigation, the four sections and the website
   footer, styled by the website's own site.css (scoped to `.ap-site`, so other routes keep the app
   styles). App.tsx leaves out the app's own header and footer on this route.

   Only the data is live: the open-roles figure is /public/roles' `total` and the featured cards are its
   first three roles. Reference routes map to this app's: /careers/browse → /roles, /careers/job →
   /roles/:roleId, /apply (create your profile) → /signin, /careers/my-applications → /applications.
   Website links in the header and footer go to www.artpark.in. */

const HERO_IMG = '/prog-soldering.jpg';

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
  const headerRef = useRef<HTMLDivElement>(null);
  useSiteHeader(headerRef);

  return (
    <div
      className="ap-site"
      style={{ fontFamily: 'var(--font-body)', color: 'var(--ink)', background: 'var(--paper)' }}
    >
      <style>{siteCss}</style>
      <div ref={headerRef} dangerouslySetInnerHTML={{ __html: siteHeader }} />
      <nav className="cr-sub" aria-label="Careers">
        <div className="cr-sub-in">
          <Link to="/" className="lab" style={{ padding: '13px 0', border: 0 }}>
            Careers
          </Link>
          <Link to="/roles">Browse open roles</Link>
          <Link to="/signin">Create your profile</Link>
          <Link to="/applications">My applications</Link>
        </div>
      </nav>

      <section style={{ padding: 'clamp(56px,8vw,96px) 0' }}>
        <div className="cr-wrap cl-hero">
          <div>
            <div className="eyebrow-rule">Careers · ARTPARK @ IISc</div>
            <h1 className="cr-h1">
              Build at the heart of India's <span className="tt">AI &amp; Robotics</span> ecosystem.
            </h1>
            <p className="cr-lead">
              Build one profile at ARTPARK @ IISc. Founders and recruiters across India's deep-tech
              ecosystem come to you — not the other way around.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 36 }}>
              <Link className="btn btn-primary" to="/signin">
                Create your profile <span className="arrow">→</span>
              </Link>
              <Link className="btn btn-ghost" to="/roles">
                Browse open roles <span className="arrow">→</span>
              </Link>
            </div>
          </div>
          <figure>
            <img
              src={HERO_IMG}
              alt="Painting of an engineer soldering a circuit board at an ARTPARK lab bench"
              style={{ objectPosition: '35% 50%' }}
            />
            <figcaption>
              <b>{openRoles}</b>
              <span>open roles across ARTPARK and its startups</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section
        style={{
          background: 'var(--paper-soft)',
          padding: 'clamp(56px,7vw,88px) 0',
          borderBlock: '1px solid var(--line)',
        }}
      >
        <div className="cr-wrap">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: '12px 24px',
            }}
          >
            <div>
              <div className="eyebrow-rule">Featured this week</div>
              <h2 className="cr-h2">
                Roles worth a <span style={{ color: 'var(--artblue)' }}>closer look.</span>
              </h2>
            </div>
            <Link to="/roles" style={{ fontWeight: 700, textDecoration: 'none' }}>
              See all open roles →
            </Link>
          </div>
          <div className="cl-roles">
            {featured.map((role) => (
              <FeaturedRole key={role.id} role={role} />
            ))}
          </div>
        </div>
      </section>

      <section style={{ padding: 'clamp(56px,7vw,96px) 0' }}>
        <div className="cr-wrap">
          <div className="eyebrow-rule">Why ARTPARK</div>
          <h2 className="cr-h2">
            A different kind of <span style={{ color: 'var(--artblue)' }}>careers page.</span>
          </h2>
          <div className="cl-why">
            {WHY.map((w) => (
              <div key={w.title}>
                <h3>{w.title}</h3>
                <p>{w.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        style={{
          background: 'var(--artblue)',
          color: '#fff',
          padding: 'clamp(64px,8vw,104px) 0',
          textAlign: 'center',
        }}
      >
        <div className="cr-wrap">
          <h2 className="cr-h2" style={{ color: '#fff', margin: 0 }}>
            Ready to find <span style={{ color: 'var(--artlight)' }}>your role?</span>
          </h2>
          <p
            style={{
              margin: '18px auto 0',
              maxWidth: 560,
              fontSize: 18,
              lineHeight: 1.7,
              color: 'rgba(255,255,255,.88)',
            }}
          >
            Six minutes to build your profile. A lifetime of warm intros from India's deep-tech founders
            and researchers.
          </p>
          <Link
            className="btn"
            to="/signin"
            style={{ marginTop: 30, background: 'var(--artlight)', color: 'var(--artblue)' }}
          >
            Create your profile <span className="arrow">→</span>
          </Link>
        </div>
      </section>

      <div dangerouslySetInnerHTML={{ __html: siteFooter }} />
    </div>
  );
}

/* The website header's behaviour (artpark-pages/js/site.js): dropdowns open on hover or click and close
   on an outside click or Escape; below 960px the menu button opens the stacked navigation. */
function useSiteHeader(ref: React.RefObject<HTMLDivElement>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const mobile = () => window.matchMedia('(max-width: 960px)').matches;
    const menus = Array.from(root.querySelectorAll<HTMLElement>('.nav-menu'));
    const toggle = root.querySelector<HTMLButtonElement>('.nav-toggle');
    const nav = root.querySelector<HTMLElement>('#site-nav');
    const off: Array<() => void> = [];
    const on = (el: EventTarget, type: string, fn: EventListener) => {
      el.addEventListener(type, fn);
      off.push(() => el.removeEventListener(type, fn));
    };

    const setMenu = (menu: HTMLElement, open: boolean) => {
      const btn = menu.querySelector('button')!;
      menu.querySelector<HTMLElement>('.nav-dropdown')!.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.style.color = open ? 'var(--artblue)' : (btn.getAttribute('data-ink') ?? '');
      const marker = menu.querySelector('[data-marker]');
      if (marker) marker.textContent = open ? '−' : '+';
    };
    const closeAll = (except?: HTMLElement) => menus.forEach((m) => m !== except && setMenu(m, false));
    const closeMobile = () => {
      if (!toggle || !nav) return;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open menu');
      nav.classList.remove('is-open');
    };

    for (const menu of menus) {
      const btn = menu.querySelector('button')!;
      let hoverOpened = false;
      on(menu, 'mouseenter', () => {
        if (mobile()) return;
        closeAll(menu);
        setMenu(menu, true);
        hoverOpened = true;
      });
      on(menu, 'mouseleave', () => {
        if (mobile()) return;
        setMenu(menu, false);
        hoverOpened = false;
      });
      on(btn, 'click', (e) => {
        e.stopPropagation();
        // A click right after a hover-open keeps the menu open; keyboard and touch still toggle.
        if (hoverOpened) {
          hoverOpened = false;
          return;
        }
        const open = btn.getAttribute('aria-expanded') !== 'true';
        closeAll(menu);
        setMenu(menu, open);
      });
    }
    on(document, 'click', (e) => {
      if (!(e.target as Element).closest?.('.nav-menu')) closeAll();
    });
    on(document, 'keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') {
        closeAll();
        closeMobile();
      }
    });
    if (toggle && nav) {
      on(toggle, 'click', (e) => {
        e.stopPropagation();
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
        nav.classList.toggle('is-open', open);
      });
      on(window, 'resize', () => !mobile() && closeMobile());
    }
    return () => off.forEach((f) => f());
  }, [ref]);
}

/* A featured role (reference `.cr-card`): the whole card links to the role. A TIR role names its
   entity ("Internal hiring" when that is ARTPARK itself, else "Hiring via ARTPARK"); a team role names
   the team under ARTPARK. */
function FeaturedRole({ role }: { role: PublicRole }): JSX.Element {
  const summary = role.jd?.summary;
  const tags = tagsOf(role);
  return (
    <Link className="cr-card" to={`/roles/${role.id}`}>
      <div className="cr-org">
        <span className="cr-av">{companyShortOf(role)}</span>
        <span>
          <b>{role.tirEntity ?? companyOf(role)}</b>
          <span>
            {role.tirEntity
              ? role.tirEntity === 'ARTPARK'
                ? 'Internal hiring'
                : 'Hiring via ARTPARK'
              : 'ARTPARK'}
          </span>
        </span>
      </div>
      <h3>{role.title}</h3>
      {summary && <p>{summary}</p>}
      <div className="cr-meta">
        <span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ verticalAlign: -2, marginRight: 4 }}>
            <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
            <circle cx="12" cy="10" r="2.5" />
          </svg>
          {role.location?.split(' ')[0] ?? 'Bangalore'}
        </span>
        <span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ verticalAlign: -2, marginRight: 4 }}>
            <rect x="3" y="7" width="18" height="13" rx="1" />
            <path d="M8 7V4h8v3" />
          </svg>
          {jobTypeLabel(role)}
        </span>
      </div>
      {tags.length > 0 && (
        <div className="cr-tags">
          {tags.map((tag, i) => (
            <span key={i} className="cr-tag">
              {tag}
            </span>
          ))}
        </div>
      )}
      <div className="cr-foot">
        <span>{postedAgo(role)}</span>
        <span className="go">View role →</span>
      </div>
    </Link>
  );
}
