import { useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { Landing } from './pages/Landing';
import { SignIn } from './pages/SignIn';
import { Browse } from './pages/Browse';
import { JobDetail } from './pages/JobDetail';
import { ProfileWizard } from './pages/ProfileWizard';
import { MyApplications } from './pages/MyApplications';
import { DevOutbox } from './pages/DevOutbox';

/**
 * The Talent Engine shell: Header + routed page + Footer. Public reads (Landing, Browse, JobDetail) +
 * SignIn (real candidate OTP) + the 6-step ProfileWizard (`/profile`, 2.B.1/2.B.2) + apply-with-profile
 * on JobDetail and MyApplications (`/applications`, 2.B.4).
 *
 * `/outbox` is a DEV-ONLY email viewer (3.B.1) — the route is mounted only when `import.meta.env.DEV`
 * (never in a production build); the server also 404s `/ops/outbox` in production as defence-in-depth.
 */
export function App(): JSX.Element {
  const mainRef = useRef<HTMLElement>(null);
  const location = useLocation();

  // Move focus to <main> on route change (a11y M3) so keyboard/SR users land on the new page content
  // instead of re-tabbing the header. Skip the very first render (focusing on load is disorienting).
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [location.pathname]);

  // The landing and sign-in are website pages with the website's own header and footer (SiteChrome).
  const siteChrome = location.pathname === '/' || location.pathname === '/signin';

  return (
    <div className="min-h-full flex flex-col" style={{ background: 'var(--art-white)' }}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {!siteChrome && <Header />}
      <main id="main" ref={mainRef} tabIndex={-1} className="flex-1 outline-none">
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/roles" element={<Browse />} />
          <Route path="/roles/:roleId" element={<JobDetail />} />
          <Route path="/profile" element={<ProfileWizard />} />
          <Route path="/applications" element={<MyApplications />} />
          {import.meta.env.DEV && <Route path="/outbox" element={<DevOutbox />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {!siteChrome && <Footer />}
    </div>
  );
}
