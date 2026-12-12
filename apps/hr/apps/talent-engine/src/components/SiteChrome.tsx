import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HIRING_URL } from '../lib/apiClient';
import siteCss from './site/site.css?inline';
import siteHeader from './site/site-header.html?raw';
import siteFooter from './site/site-footer.html?raw';

/* The ARTPARK website redesign's page frame (artpark-pages): its header, its footer and its own
   site.css, scoped to `.ap-site` so routes without this frame keep the app styles. Pages that are the
   website's design (Landing, SignIn) render inside it; App.tsx leaves out the app header and footer on
   those routes. Website links in the header and footer go to www.artpark.in. */
export function SiteChrome({ children }: { children: ReactNode }): JSX.Element {
  const headerRef = useRef<HTMLDivElement>(null);
  useSiteHeader(headerRef);
  return (
    <div
      className="ap-site"
      style={{ fontFamily: 'var(--font-body)', color: 'var(--ink)', background: 'var(--paper)' }}
    >
      <style>{siteCss}</style>
      <div ref={headerRef} dangerouslySetInnerHTML={{ __html: siteHeader }} />
      {children}
      <div dangerouslySetInnerHTML={{ __html: siteFooter }} />
    </div>
  );
}

/* The design's Careers sub-navigation (.cr-sub) under the website header; `active` underlines its page.
   "Hiring Login" at the end opens the hiring portal. */
export function CareersNav({ active }: { active?: 'browse' | 'applications' }): JSX.Element {
  return (
    <nav className="cr-sub" aria-label="Careers">
      <div className="cr-sub-in">
        <Link to="/" className="lab" style={{ padding: '13px 0', border: 0 }}>
          Careers
        </Link>
        <Link to="/roles" className={active === 'browse' ? 'on' : ''}>
          Browse open roles
        </Link>
        <Link to="/signin">Create your profile</Link>
        <Link to="/applications" className={active === 'applications' ? 'on' : ''}>
          My applications
        </Link>
        {/* Hiring managers (TIR founders, ARTPARK teams) post roles in the hiring portal. */}
        <a href={HIRING_URL} style={{ marginLeft: 'auto' }}>
          Hiring Login
        </a>
      </div>
    </nav>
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
