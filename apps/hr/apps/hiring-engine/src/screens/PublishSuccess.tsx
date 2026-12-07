/**
 * PublishSuccess — ported from the v8 hiring `PublishSuccess`, v1 scope. Lists the ARTPARK website
 * as the live channel (v1 publishes website-only). v8's "sent to Marketing for LinkedIn & X" block
 * is omitted (Marketing is a v1.1 persona). A "Preview public page" action opens the public modal.
 */
import type { Role } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { careersUrl, CAREERS_BASE_URL } from '../lib/apiClient.js';
import { I_Check, I_Globe, I_Sparkles, I_Eye } from '../ui/index.js';

interface PublishSuccessProps {
  role: Role;
  onNav: (view: View) => void;
  onPreview: (role: Role) => void;
}

export function PublishSuccess({ role, onNav, onPreview }: PublishSuccessProps) {
  // The live role is served on the careers site keyed by role id (server returns `/roles/<id>`).
  const publicUrl = careersUrl(`/roles/${role.id}`);
  // The careers host without the scheme, for the compact label (e.g. "www.artparkcareers.in").
  const careersHost = CAREERS_BASE_URL.replace(/^https?:\/\//i, '');

  return (
    <Layout
      view="post"
      onNav={onNav}
      title="Published"
      breadcrumb={<span>Post a Role / Published</span>}
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[760px] mx-auto">
        <div
          className="bg-white border rounded-2xl p-10 text-center mb-6"
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className="w-16 h-16 rounded-full mx-auto mb-5 flex items-center justify-center"
            style={{ background: 'var(--art-green)20', color: 'var(--art-green)' }}
          >
            <I_Check size={28} stroke={3} />
          </div>
          <h1 className="font-display text-[28px] mb-2" style={{ color: 'var(--art-black)' }}>
            Your role is live.
          </h1>
          <p className="text-[14px] mb-1" style={{ color: 'var(--text-muted)' }}>
            <strong style={{ color: 'var(--text)' }}>{role.title}</strong> is now posted on the
            ARTPARK careers site.
          </p>
          <p className="text-[13px] mb-6" style={{ color: 'var(--text-muted)' }}>
            Open it below to confirm it&apos;s live — it opens in a new tab, so your portal stays
            right here.
          </p>

          {/* Primary CTA: see the just-posted role live on the careers page (new tab). */}
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary inline-flex"
          >
            <I_Globe size={15} /> View your role on the careers page
          </a>
        </div>

        {/* Channel list — website only in v1 */}
        <div
          className="bg-white border rounded-xl p-6 mb-6"
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className="text-[11px] font-bold tracking-[0.2em] mb-4"
            style={{ color: 'var(--text-muted)' }}
          >
            WHERE YOUR ROLE IS LIVE
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center gap-3 p-2.5 rounded-md hover:bg-gray-50">
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: 'var(--art-blue)15', color: 'var(--art-blue)' }}
              >
                <I_Globe size={14} stroke={1.8} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold" style={{ color: 'var(--text)' }}>
                  {careersHost}
                </div>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11.5px] truncate block hover:underline"
                  style={{ color: 'var(--art-blue)' }}
                  title="Open the live role on the careers site"
                >
                  {publicUrl}
                </a>
              </div>
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11.5px] font-semibold flex items-center gap-1 px-2.5 py-1 rounded border hover:bg-white shrink-0"
                style={{ borderColor: 'var(--border)', color: 'var(--art-blue)' }}
              >
                <I_Globe size={11} /> View live role
              </a>
              <button
                onClick={() => onPreview(role)}
                className="text-[11.5px] font-semibold flex items-center gap-1 px-2.5 py-1 rounded border hover:bg-white shrink-0"
                style={{ borderColor: 'var(--border)', color: 'var(--art-blue)' }}
              >
                <I_Eye size={11} /> Preview
              </button>
            </div>
          </div>
        </div>

        {/* Next steps */}
        <div
          className="bg-indigo-50 border rounded-xl p-6 mb-6"
          style={{ borderColor: 'var(--art-blue)30' }}
        >
          <div className="flex items-start gap-3">
            <I_Sparkles
              size={18}
              className="mt-0.5 shrink-0"
              style={{ color: 'var(--art-blue)' }}
            />
            <div>
              <div className="font-semibold text-[14px] mb-1" style={{ color: 'var(--text)' }}>
                What happens next
              </div>
              <ul className="text-[12.5px] space-y-1" style={{ color: 'var(--text-muted)' }}>
                <li>· Within the hour: matching candidate suggestions from the talent pool.</li>
                <li>
                  · Within 24 hours: first applications start arriving from the public posting.
                </li>
                <li>· Every Friday: weekly digest of new matches.</li>
              </ul>
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <button onClick={() => onNav('roles')} className="btn btn-primary flex-1">
            Back to my posted roles
          </button>
          <button onClick={() => onNav('dashboard')} className="btn btn-ghost">
            My dashboard
          </button>
          <button onClick={() => onNav('post')} className="btn btn-ghost">
            Post another
          </button>
        </div>
      </div>
    </Layout>
  );
}
