/**
 * PublishRole — ported from the v8 hiring `PublishRole`, v1 scope.
 *
 * v1 publishes to the ARTPARK website ONLY. Per the task spec, the social channels (LinkedIn/X) are
 * rendered as a DISABLED channel row carrying a "v1.1" badge, in the position v8 shows the social
 * block; the external job boards are likewise shown disabled/v1.1. (v8's HR view routes social
 * through the Marketing persona, which is deferred to v1.1 — so v1 shows the honest "coming in v1.1"
 * treatment instead.) Publish posts `{ website: true }`; the contract rejects any social channel
 * with 422, matching this UI.
 */
import { Fragment, useState } from 'react';
import type { Role } from '@artpark/shared-types';
import type { View } from '../navigation.js';
import { usePublishRole } from '../hooks/useRoles.js';
import { Layout } from '../components/layout/Layout.js';
import { ChannelRow } from '../components/publish/ChannelRow.js';
import {
  I_Edit,
  I_Send,
  I_Globe,
  I_Linkedin,
  I_Twitter,
  I_Mail,
  I_Briefcase,
  workModeLabel,
  jobTypeLabel,
} from '../ui/index.js';
import { CAREERS_HOST } from '../lib/apiClient.js';

interface PublishRoleProps {
  role: Role;
  onNav: (view: View) => void;
  onPublished: (role: Role) => void;
}

export function PublishRole({ role, onNav, onPublished }: PublishRoleProps) {
  const publish = usePublishRole();
  const [error, setError] = useState<string | null>(null);

  const handlePublish = () => {
    setError(null);
    publish.mutate(
      { roleId: role.id, body: { website: true } },
      {
        onSuccess: (result) => onPublished(result.role),
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <Layout
      view="post"
      onNav={onNav}
      title="Publish & syndicate"
      breadcrumb={
        <span>
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              onNav('post');
            }}
            className="hover:underline"
          >
            Post a Role
          </a>{' '}
          / Publish
        </span>
      }
    >
      <div className="p-4 sm:p-6 lg:p-8 max-w-[1080px]">
        {/* Summary card */}
        <div
          className="bg-white border rounded-xl p-6 mb-6"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-start gap-4">
            <div
              className="w-12 h-12 rounded-lg flex items-center justify-center font-display font-semibold text-[14px] shrink-0"
              style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
            >
              AP
            </div>
            <div className="flex-1">
              <div
                className="text-[11px] font-bold tracking-wider mb-1"
                style={{ color: 'var(--art-blue)' }}
              >
                YOUR NEW ROLE
              </div>
              <h2 className="font-display text-[20px] mb-1" style={{ color: 'var(--art-black)' }}>
                {role.title || 'Untitled role'}
              </h2>
              <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                {role.team && `${role.team} · `}
                {role.location} · {workModeLabel(role.workMode)} · {jobTypeLabel(role.jobType)}
              </div>
              {role.jobFamily && (
                <div
                  className="text-[11px] font-bold tracking-wider mt-2"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {role.jobFamily}
                </div>
              )}
            </div>
            <button
              onClick={() => onNav('post')}
              className="text-[12.5px] font-semibold flex items-center gap-1"
              style={{ color: 'var(--art-blue)' }}
            >
              <I_Edit size={12} /> Edit
            </button>
          </div>
        </div>

        {/* Syndication section */}
        <div
          className="bg-white border rounded-xl p-6 mb-6"
          style={{ borderColor: 'var(--border)' }}
        >
          <h3 className="font-display text-[18px] mb-1" style={{ color: 'var(--art-black)' }}>
            Where to publish
          </h3>
          <p className="text-[13px] mb-5" style={{ color: 'var(--text-muted)' }}>
            In v1 we publish to the ARTPARK website. Social &amp; job-board syndication arrives in
            v1.1.
          </p>

          <div className="space-y-2">
            {/* ARTPARK Website — locked on */}
            <ChannelRow
              icon={I_Globe}
              iconColor="var(--art-blue)"
              title="ARTPARK Careers site"
              subtitle={`${CAREERS_HOST} — primary destination, always on`}
              hint="Goes live immediately"
              enabled
              locked
            />

            {/* Social — v1.1 disabled (in the position v8 shows the social block) */}
            <ChannelRow
              icon={I_Linkedin}
              iconColor="#0A66C2"
              title="LinkedIn company page"
              subtitle="Post to ARTPARK's LinkedIn company page"
              hint="Coming in v1.1"
              enabled={false}
              v11
            />
            <ChannelRow
              icon={I_Twitter}
              iconColor="#000000"
              title="X / Twitter"
              subtitle="Tweet from @ARTPARK_IISc with an auto-generated role summary"
              hint="Coming in v1.1"
              enabled={false}
              v11
            />
            <ChannelRow
              icon={I_Mail}
              iconColor="var(--art-violet)"
              title="ARTPARK newsletter"
              subtitle="Include open roles in an ARTPARK ecosystem email digest"
              hint="Coming in v1.1"
              enabled={false}
              v11
            />

            <div className="pt-3 pb-1 mt-3 border-t" style={{ borderColor: 'var(--border-soft)' }}>
              <div
                className="text-[10.5px] font-bold tracking-[0.2em] mb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                EXTERNAL JOB BOARDS — v1.1
              </div>
            </div>

            <ChannelRow
              icon={I_Briefcase}
              iconColor="#4A90E2"
              title="Naukri / Wellfound / Hasjob"
              subtitle="Pre-fill external job-board postings for higher-volume roles"
              hint="Coming in v1.1"
              enabled={false}
              v11
            />
          </div>
        </div>

        {error && (
          <div
            className="mb-6 p-4 rounded-lg border text-[13px]"
            style={{
              borderColor: 'var(--tone-red-border)',
              background: 'var(--tone-red-bg)',
              color: 'var(--tone-red-text)',
            }}
          >
            {error}
          </div>
        )}

        {/* Footer action bar */}
        <div
          className="flex items-center justify-between p-5 rounded-xl border"
          style={{ background: 'var(--bg-tint)', borderColor: 'var(--art-blue)30' }}
        >
          <div>
            <div className="font-display text-[16px] mb-0.5" style={{ color: 'var(--art-black)' }}>
              Publishing to the ARTPARK website
            </div>
            <div className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              You can edit, pause, or close this role any time from Jobs Posted. Social &amp; job
              boards arrive in v1.1.
            </div>
          </div>
          <div className="flex gap-3">
            <button onClick={() => onNav('post')} className="btn btn-ghost">
              ← Back
            </button>
            <button
              onClick={handlePublish}
              disabled={publish.isPending}
              className={`btn btn-primary ${publish.isPending ? 'publishing' : ''}`}
            >
              {publish.isPending ? (
                <Fragment>
                  <span className="inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Publishing...
                </Fragment>
              ) : (
                <Fragment>
                  <I_Send size={14} /> Publish to website
                </Fragment>
              )}
            </button>
          </div>
        </div>
      </div>
    </Layout>
  );
}
