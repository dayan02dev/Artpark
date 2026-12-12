import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { I_ChevD } from './icons';
import { useAuth } from '../auth/AuthContext';
import { HIRING_URL } from '../lib/apiClient';

/* Ported from the v8 prototype Header (ARTPARK_Talent_Engine_Demo_v8.html, lines 537–622). The v8
   nav is presentational — only "Careers" (→ Browse), "Create your profile" (→ Sign in), the logo,
   and "My applications" are live. This app is the careers site (www.artpark.in/careers), so the
   corporate marketing links (About, Startups, Programs, Facilities, Partnerships, News, Stories, Contact)
   that live on artpark.in are NOT shown here — the header is the logo + the Careers dropdown only.
   "Careers" is a real disclosure button (aria-haspopup/expanded/controls, Escape + focusout to close,
   role=menu items). onNav('view', …) is replaced with react-router navigation. */

const CAREERS = 'Careers';

// Careers-only header for the standalone careers site. (The corporate nav lives on artpark.in.)
const NAV_ITEMS = ['Careers'];

const LOGO_SRC = `${import.meta.env.BASE_URL}artpark-iisc-logo.webp`;

export function Header(): JSX.Element {
  const [careersOpen, setCareersOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { isSignedIn } = useAuth();

  useEffect(() => {
    if (!careersOpen) return;
    const closeIfOutside = (target: Node | null): void => {
      if (dropdownRef.current && target && !dropdownRef.current.contains(target)) {
        setCareersOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent): void => closeIfOutside(e.target as Node);
    const onFocusIn = (e: FocusEvent): void => closeIfOutside(e.target as Node);
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setCareersOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [careersOpen]);

  const careersActive =
    location.pathname === '/' ||
    location.pathname.startsWith('/roles') ||
    location.pathname.startsWith('/signin') ||
    location.pathname.startsWith('/applications');

  return (
    <header className="bg-white border-b" style={{ borderColor: 'var(--border-soft)' }}>
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center gap-4 sm:gap-8">
        <Link to="/" className="shrink-0 flex items-center" aria-label="ARTPARK @ IISc — home">
          <img src={LOGO_SRC} alt="ARTPARK @ IISc" style={{ height: '42px', width: 'auto' }} />
        </Link>
        <nav
          className="flex items-center gap-7 ml-auto text-[14px]"
          style={{ color: 'var(--art-blue)' }}
        >
          {NAV_ITEMS.map((item) => {
            if (item !== CAREERS) {
              // Inert marketing links (v8 parity): non-interactive, NOT in the tab order.
              return (
                <span key={item} className="opacity-90 select-none" aria-hidden="true">
                  {item}
                </span>
              );
            }
            const isActive = careersActive;
            return (
              <div key={item} className="relative" ref={dropdownRef}>
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={careersOpen}
                  aria-controls="careers-menu"
                  onClick={() => setCareersOpen((o) => !o)}
                  className={`hover:opacity-70 transition flex items-center gap-1 ${
                    isActive ? 'nav-active font-semibold' : ''
                  }`}
                  style={{ color: 'var(--art-blue)' }}
                >
                  {item}
                  <I_ChevD
                    size={14}
                    aria-hidden="true"
                    className={`transition-transform ${careersOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {careersOpen && (
                  <div
                    id="careers-menu"
                    role="menu"
                    aria-label="Careers"
                    className="absolute right-0 top-full mt-3 bg-white shadow-modal border z-50 min-w-[320px] overflow-hidden"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCareersOpen(false);
                        navigate('/roles');
                      }}
                      className="block w-full text-left px-5 py-3.5 hover:bg-gray-50 transition border-b"
                      style={{ borderColor: 'var(--border-soft)' }}
                    >
                      <div
                        className="font-semibold text-[14px]"
                        style={{ color: 'var(--art-black)' }}
                      >
                        Work at ARTPARK
                      </div>
                      <div className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Roles on the ARTPARK team
                      </div>
                    </button>
                    <div className="px-5 py-3 bg-gray-50">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setCareersOpen(false);
                          navigate('/signin');
                        }}
                        className="font-semibold text-[13px]"
                        style={{ color: 'var(--art-blue)' }}
                      >
                        Create your profile →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {isSignedIn && (
            <Link
              to="/applications"
              className="hidden sm:flex hover:opacity-70 transition items-center gap-1.5 cursor-pointer font-semibold"
              style={{ color: 'var(--art-blue)' }}
            >
              My applications
            </Link>
          )}
          {/* TIR / HR entry to the hiring portal (a separate app). De-emphasised (staff, not candidates). */}
          <a
            href={HIRING_URL}
            className="hidden sm:inline hover:opacity-70 transition font-semibold text-[13px]"
            style={{ color: 'var(--text-muted)' }}
          >
            Hiring Login
          </a>
          {!isSignedIn && (
            <button
              type="button"
              onClick={() => navigate('/signin')}
              className="btn btn-primary btn-sm"
            >
              Create your profile →
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
