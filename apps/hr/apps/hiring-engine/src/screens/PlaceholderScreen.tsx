/**
 * PlaceholderScreen — a navigable stand-in for HR screens that are later Session C tasks
 * (Jobs Posted list, Applications Received, Candidate Pool, Pipeline, Role Detail). Keeps the shell
 * fully clickable without faking functionality. Flagged in the copy so it never reads as "done".
 */
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';

const TITLES: Partial<Record<View, string>> = {
  roles: 'Jobs Posted',
  'role-detail': 'Role detail',
  applications: 'Applications Received',
  candidates: 'Candidate Pool',
  pipeline: 'Pipeline',
};

export function PlaceholderScreen({ view, onNav }: { view: View; onNav: (v: View) => void }) {
  const title = TITLES[view] ?? 'Coming soon';
  return (
    <Layout view={view} onNav={onNav} title={title} breadcrumb="Dashboard">
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px]">
        <div
          className="bg-white border rounded-xl p-10 text-center"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="font-display text-[18px] mb-1" style={{ color: 'var(--art-black)' }}>
            {title}
          </div>
          <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            This screen ships in a later Session C task. The shell, navigation, and permissions are
            already in place.
          </p>
        </div>
      </div>
    </Layout>
  );
}
