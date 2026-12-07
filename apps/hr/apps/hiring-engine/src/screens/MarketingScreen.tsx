/**
 * MarketingScreen (contract 1.17.0) — the syndication hub. Two modes:
 *   • no role selected → a list of LIVE roles to promote (pick one).
 *   • a role selected  → the per-channel panel (LinkedIn / Naukri / Indeed): AI-generated copy HR can
 *     edit, Copy + Open link, and a "Mark as posted" toggle.
 *
 * Posting is MANUAL in v1 — HR copies the generated copy into each platform; nothing is auto-posted.
 * The public link is prefixed with the site origin for a real shareable URL.
 */
import { useState } from 'react';
import type { View } from '../navigation.js';
import type { MarketingChannel, MarketingPost } from '@artpark/shared-types';
import { Layout } from '../components/layout/Layout.js';
import { useRoles } from '../hooks/useRoles.js';
import {
  useRoleMarketing,
  useGenerateMarketingCopy,
  useSaveMarketingPost,
} from '../hooks/useMarketing.js';
import { careersUrl } from '../lib/apiClient.js';
import { I_Megaphone, I_External, I_Send, I_Sparkles, I_ArrowR } from '../ui/index.js';

interface MarketingScreenProps {
  onNav: (view: View) => void;
  /** When set, open straight to this role's channels (from a role's "Market this role" button). */
  roleId?: string | null;
  /** Clear the selected role (back to the picker). */
  onSelectRole?: (roleId: string | null) => void;
}

const CHANNEL_META: Record<MarketingChannel, { label: string; color: string; hint: string }> = {
  linkedin: { label: 'LinkedIn', color: '#0A66C2', hint: 'Company-page post' },
  naukri: { label: 'Naukri', color: '#4A90D9', hint: 'Job posting body' },
  indeed: { label: 'Indeed', color: '#2557A7', hint: 'Job description' },
};

/** Turn the API's relative public path into an absolute shareable URL on the careers site. */
function absoluteUrl(path: string): string {
  return careersUrl(path);
}

export function MarketingScreen({ onNav, roleId, onSelectRole }: MarketingScreenProps) {
  return (
    <Layout view="marketing" onNav={onNav} title="Marketing" breadcrumb="Dashboard / Marketing">
      <div className="p-4 sm:p-6 lg:p-8 max-w-[900px]">
        {roleId ? (
          <RoleMarketingPanel roleId={roleId} onBack={() => onSelectRole?.(null)} />
        ) : (
          <LiveRolePicker onPick={(id) => onSelectRole?.(id)} />
        )}
      </div>
    </Layout>
  );
}

/** The list of live roles HR can promote. */
function LiveRolePicker({ onPick }: { onPick: (roleId: string) => void }) {
  const rolesQ = useRoles('live');
  const roles = rolesQ.data ?? [];

  return (
    <>
      <div className="flex items-center gap-2 mb-1">
        <I_Megaphone size={20} style={{ color: 'var(--art-blue)' }} />
        <h2 className="font-display text-[20px]" style={{ color: 'var(--art-black)' }}>
          Promote a role
        </h2>
      </div>
      <p className="text-[13px] mb-5" style={{ color: 'var(--text-muted)' }}>
        Pick a live role to generate posts for LinkedIn, Naukri, and Indeed.
      </p>

      {rolesQ.isLoading ? (
        <p className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
          Loading live roles…
        </p>
      ) : roles.length === 0 ? (
        <div
          className="rounded-lg border p-6 text-center text-[13px]"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--bg-soft)',
            color: 'var(--text-muted)',
          }}
        >
          No live roles yet. Publish a role to the website first, then promote it here.
        </div>
      ) : (
        <div className="space-y-2">
          {roles.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onPick(r.id)}
              className="w-full flex items-center gap-3 bg-white border rounded-lg px-4 py-3 text-left hover:border-[color:var(--art-blue)] transition"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-[14px]" style={{ color: 'var(--text)' }}>
                  {r.title}
                </div>
                <div className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
                  {[r.team, r.location].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span
                className="flex items-center gap-1 text-[12.5px] font-semibold"
                style={{ color: 'var(--art-blue)' }}
              >
                Promote <I_ArrowR size={14} />
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** The per-role panel: one card per channel. */
function RoleMarketingPanel({ roleId, onBack }: { roleId: string; onBack: () => void }) {
  const marketingQ = useRoleMarketing(roleId);
  const data = marketingQ.data;

  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="text-[12.5px] font-semibold mb-3"
        style={{ color: 'var(--art-blue)' }}
      >
        ← All roles
      </button>

      {marketingQ.isLoading ? (
        <p className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
          Loading…
        </p>
      ) : marketingQ.isError || !data ? (
        <p className="text-[13px]" style={{ color: 'var(--art-coral)' }}>
          Couldn’t load marketing for this role. It must be live (published) first.
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-1">
            <I_Megaphone size={20} style={{ color: 'var(--art-blue)' }} />
            <h2 className="font-display text-[20px]" style={{ color: 'var(--art-black)' }}>
              {data.roleTitle}
            </h2>
          </div>
          <p className="text-[13px] mb-5" style={{ color: 'var(--text-muted)' }}>
            Generate a post per platform, copy it, paste it on the platform, then mark it posted.
            (No auto-posting yet — that’s coming with the real ARTPARK channel integrations.)
          </p>

          <div className="space-y-4">
            {data.posts.map((post) => (
              <ChannelCard
                key={post.channel}
                roleId={roleId}
                post={post}
                publicUrl={absoluteUrl(data.publicUrl)}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** One channel card: editable copy + generate/copy/open/mark-posted. */
function ChannelCard({
  roleId,
  post,
  publicUrl,
}: {
  roleId: string;
  post: MarketingPost;
  publicUrl: string;
}) {
  const meta = CHANNEL_META[post.channel];
  const generate = useGenerateMarketingCopy(roleId);
  const save = useSaveMarketingPost(roleId);
  const [copy, setCopy] = useState(post.copy);
  const [copied, setCopied] = useState(false);

  const onGenerate = () => {
    generate.mutate({ channel: post.channel }, { onSuccess: (res) => setCopy(res.copy) });
  };

  const onCopyToClipboard = () => {
    void navigator.clipboard?.writeText(copy).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  };

  const togglePosted = () => {
    save.mutate({ channel: post.channel, copy, posted: !post.posted });
  };

  return (
    <div className="bg-white border rounded-xl p-5" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px]" style={{ color: meta.color }}>
            {meta.label}
          </span>
          <span className="text-[11.5px]" style={{ color: 'var(--text-soft)' }}>
            {meta.hint}
          </span>
        </div>
        {post.posted ? (
          <span
            className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
            style={{ background: 'var(--tone-green-bg)', color: 'var(--tone-green-text)' }}
          >
            ✓ Posted{post.postedByName ? ` · ${post.postedByName}` : ''}
          </span>
        ) : (
          <span className="text-[11px]" style={{ color: 'var(--text-soft)' }}>
            Not posted
          </span>
        )}
      </div>

      <textarea
        value={copy}
        onChange={(e) => setCopy(e.target.value)}
        rows={6}
        placeholder="Generate a post, or write your own…"
        className="w-full px-3 py-2 text-[13px] border rounded-md resize-y mb-3"
        style={{ borderColor: 'var(--border-strong)', color: 'var(--text)' }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onGenerate}
          disabled={generate.isPending}
          className="btn btn-ghost btn-sm"
        >
          <I_Sparkles size={13} /> {generate.isPending ? 'Generating…' : 'Generate with AI'}
        </button>
        <button
          type="button"
          onClick={onCopyToClipboard}
          disabled={!copy.trim()}
          className="btn btn-ghost btn-sm disabled:opacity-50"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
        <a href={publicUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
          <I_External size={13} /> Open link
        </a>
        <div className="flex-1" />
        <button
          type="button"
          onClick={togglePosted}
          disabled={save.isPending}
          className={`btn btn-sm ${post.posted ? 'btn-ghost' : 'btn-primary'}`}
        >
          <I_Send size={13} /> {post.posted ? 'Mark not posted' : 'Mark as posted'}
        </button>
      </div>
      {generate.data?.source === 'template' && (
        <p className="text-[11px] mt-2" style={{ color: 'var(--text-soft)' }}>
          (AI unavailable — used a template. You can edit freely.)
        </p>
      )}
    </div>
  );
}
