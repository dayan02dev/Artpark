/* Careers-site footer. The v8 marketing link columns (Careers / Ecosystem / Contact) were inert — they
   went nowhere — so they're removed. The footer is now just the centered ARTPARK brand block + the
   copyright bar. */
export function Footer(): JSX.Element {
  return (
    <footer className="mt-32 border-t" style={{ borderColor: 'var(--border)' }}>
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-12">
        <div className="flex flex-col items-center text-center">
          <div
            className="font-display font-semibold text-[16px]"
            style={{ color: 'var(--art-blue)' }}
          >
            ARTPARK
          </div>
          <div className="text-[12px] mt-1" style={{ color: 'var(--text-muted)' }}>
            AI &amp; Robotics Technology Park @ IISc Bangalore
          </div>
        </div>
        <div
          className="mt-10 pt-6 border-t text-[12px] flex flex-col sm:flex-row items-center justify-between gap-2 text-center"
          style={{ borderColor: 'var(--border-soft)', color: 'var(--text-soft)' }}
        >
          <div>© 2026 ARTPARK. All rights reserved.</div>
          <div>AI &amp; Robotics Technology Park, IISc Bangalore</div>
        </div>
      </div>
    </footer>
  );
}
