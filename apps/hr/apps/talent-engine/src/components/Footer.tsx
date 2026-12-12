import { Link } from 'react-router-dom';
import { HIRING_URL } from '../lib/apiClient';

/* Careers-site footer — canonical ARTPARK chrome: the ARTPARK·IISc lockup, grouped links to the
   live portals, and a muted copyright bar. Flat surfaces, 1px borders (per the design guidelines).
   Every link points at a verified-live host (careers routes, artpark.in, apply.artpark.in, HR). */

const WEBSITE_URL = 'https://artpark.in';
const APPLY_URL = 'https://apply.artpark.in';
const LOGO_SRC = `${import.meta.env.BASE_URL}artpark-iisc-logo.webp`;
const YEAR = new Date().getFullYear();

export function Footer(): JSX.Element {
  return (
    <footer
      className="mt-28 border-t"
      style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
    >
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-[1.5fr_1fr_1fr] gap-10 md:gap-8">
          {/* Brand lockup */}
          <div>
            <img src={LOGO_SRC} alt="ARTPARK @ IISc" style={{ height: '40px', width: 'auto' }} />
            <p
              className="mt-4 text-[14px] max-w-[340px] leading-[1.6]"
              style={{ color: 'var(--text-muted)' }}
            >
              AI &amp; Robotics Technology Park at IISc Bangalore — building India&apos;s deep-tech
              ecosystem, from lab-proven research to step-change products.
            </p>
          </div>

          {/* Careers */}
          <div>
            <div className="eyebrow mb-4">Careers</div>
            <ul className="space-y-2.5 text-[14px]">
              <li>
                <Link to="/roles" className="foot-link">
                  Browse open roles
                </Link>
              </li>
              <li>
                <Link to="/signin" className="foot-link">
                  Create your profile
                </Link>
              </li>
              <li>
                <Link to="/applications" className="foot-link">
                  My applications
                </Link>
              </li>
            </ul>
          </div>

          {/* ARTPARK portals */}
          <div>
            <div className="eyebrow mb-4">ARTPARK</div>
            <ul className="space-y-2.5 text-[14px]">
              <li>
                <a href={WEBSITE_URL} className="foot-link">
                  ARTPARK website
                </a>
              </li>
              <li>
                <a href={APPLY_URL} className="foot-link">
                  Apply to programs
                </a>
              </li>
              <li>
                <a href={HIRING_URL} className="foot-link">
                  Hiring Login
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div
          className="mt-12 pt-6 border-t text-[12px] flex flex-col sm:flex-row items-center justify-between gap-2 text-center"
          style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
        >
          <div>© {YEAR} ARTPARK · AI &amp; Robotics Technology Park, IISc Bangalore</div>
          <div>Bengaluru, India</div>
        </div>
      </div>
    </footer>
  );
}
