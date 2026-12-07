/**
 * SettingsPage (3.C.2) — HR settings. Ported in spirit from the v8 SettingsPage (account info),
 * extended with the v1 addition: a READ-ONLY view of the frozen FIT scoring config from
 * `GET /fit/config`. This is a transparency surface — it shows the weights HR's ranking is built on;
 * it NEVER lets HR edit them (the config is frozen per version) and the UI never recomputes a score
 * from it (invariant #3). Releasing a new config version is an ops task, not a UI action.
 */
import { useEffect, useState } from 'react';
import type { View } from '../navigation.js';
import { Layout } from '../components/layout/Layout.js';
import { useFitConfig } from '../hooks/useRoles.js';
import { useInterviewSettings, useUpdateInterviewSettings } from '../hooks/useInterview.js';
import { useAuth } from '../auth/authContext.js';
import { dimensionLabel } from '../ui/fit.js';
import type { FitDimension } from '@artpark/shared-types';

interface SettingsPageProps {
  onNav: (view: View) => void;
}

export function SettingsPage({ onNav }: SettingsPageProps) {
  const { user } = useAuth();
  const configQ = useFitConfig();
  const config = configQ.data;

  return (
    <Layout view="settings" onNav={onNav} title="Settings" breadcrumb="Dashboard / Settings">
      <div className="p-4 sm:p-6 lg:p-8 max-w-[820px] space-y-8">
        {/* Account (read-only) */}
        <Section title="Your account">
          <Row label="Name" value={user?.name ?? '—'} />
          <Row label="Role" value={user?.role ?? '—'} />
          <Row label="Organisation" value="ARTPARK @ IISc" />
        </Section>

        {/* Interview scheduling (editable) */}
        <InterviewSchedulingSection />

        {/* FIT config (read-only) */}
        <Section
          title="FIT scoring config"
          subtitle="The frozen weights every candidate is ranked by. Read-only — releasing a new version is an ops task."
        >
          {configQ.isError ? (
            <p className="text-[13px]" style={{ color: 'var(--art-coral)' }}>
              Couldn’t load the FIT config.
            </p>
          ) : configQ.isLoading || !config ? (
            <p className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
              Loading config…
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-6 mb-4 text-[13px]">
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Version: </span>
                  <span className="font-semibold" style={{ color: 'var(--text)' }}>
                    {config.version}
                  </span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Matched threshold: </span>
                  <span className="font-semibold" style={{ color: 'var(--art-green)' }}>
                    {config.matchedThreshold}/100
                  </span>
                </div>
              </div>

              <div
                className="border rounded-lg overflow-x-auto"
                style={{ borderColor: 'var(--border)' }}
              >
                {/* min-width keeps the columns readable; the container scrolls horizontally on
                    phones so the long "Notes" text is never clipped. */}
                <table className="w-full min-w-[640px] text-[13px]">
                  <thead>
                    <tr style={{ background: 'var(--bg-soft)' }}>
                      <Th>Dimension</Th>
                      <Th className="text-right w-[90px]">Max pts</Th>
                      <Th>Notes</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {config.dimensions.map((d) => (
                      <tr
                        key={d.dimension}
                        className="border-t"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <td className="px-3 py-2 font-medium" style={{ color: 'var(--text)' }}>
                          {dimensionLabel(d.dimension as FitDimension['dimension'])}
                        </td>
                        <td
                          className="px-3 py-2 text-right font-semibold"
                          style={{ color: 'var(--art-blue)' }}
                        >
                          {d.max}
                        </td>
                        <td className="px-3 py-2" style={{ color: 'var(--text-muted)' }}>
                          {d.notes ?? ''}
                        </td>
                      </tr>
                    ))}
                    <tr
                      className="border-t"
                      style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-soft)' }}
                    >
                      <td className="px-3 py-2 font-bold" style={{ color: 'var(--text)' }}>
                        Total
                      </td>
                      <td
                        className="px-3 py-2 text-right font-bold"
                        style={{ color: 'var(--text)' }}
                      >
                        {config.dimensions.reduce((s, d) => s + d.max, 0)}
                      </td>
                      <td className="px-3 py-2" />
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Section>
      </div>
    </Layout>
  );
}

/**
 * The Calendly / interview-scheduling settings — the one editable section. HR pastes the scheduling
 * link (and an optional default note) HR shares with shortlisted candidates when inviting to interview.
 */
function InterviewSchedulingSection() {
  const settingsQ = useInterviewSettings();
  const save = useUpdateInterviewSettings();
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);

  // Seed the inputs once the settings load (and whenever they change from the server).
  useEffect(() => {
    if (settingsQ.data) {
      setUrl(settingsQ.data.schedulingUrl);
      setMessage(settingsQ.data.message);
    }
  }, [settingsQ.data]);

  const onSave = () => {
    setSaved(false);
    save.mutate(
      { schedulingUrl: url.trim(), message: message.trim() },
      { onSuccess: () => setSaved(true) },
    );
  };

  return (
    <Section
      title="Interview scheduling"
      subtitle="Your Calendly (or other) scheduling link. HR shares it with shortlisted candidates from the “Schedule interview” action — pasting it here makes it available there."
    >
      {settingsQ.isLoading ? (
        <p className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
          Loading…
        </p>
      ) : (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="calendly-url"
              className="text-[12px] font-semibold block mb-1"
              style={{ color: 'var(--text-muted)' }}
            >
              Scheduling link
            </label>
            <input
              id="calendly-url"
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setSaved(false);
              }}
              placeholder="https://calendly.com/your-name/30min"
              className="w-full px-3 py-2 text-[13px] border rounded-md"
              style={{ borderColor: 'var(--border-strong)' }}
            />
          </div>
          <div>
            <label
              htmlFor="calendly-msg"
              className="text-[12px] font-semibold block mb-1"
              style={{ color: 'var(--text-muted)' }}
            >
              Default note (optional)
            </label>
            <textarea
              id="calendly-msg"
              rows={2}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setSaved(false);
              }}
              placeholder="e.g. Pick any 30-minute slot that works for you."
              className="w-full px-3 py-2 text-[13px] border rounded-md resize-y"
              style={{ borderColor: 'var(--border-strong)' }}
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onSave}
              disabled={save.isPending}
              className="btn btn-primary btn-sm"
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            {saved && !save.isPending && (
              <span className="text-[12.5px]" style={{ color: 'var(--art-green)' }}>
                Saved.
              </span>
            )}
            {save.isError && (
              <span className="text-[12.5px]" style={{ color: 'var(--art-coral)' }}>
                Couldn’t save — check the link is a valid URL.
              </span>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white border rounded-xl p-6" style={{ borderColor: 'var(--border)' }}>
      <h2 className="font-display text-[17px] mb-1" style={{ color: 'var(--art-black)' }}>
        {title}
      </h2>
      {subtitle && (
        <p className="text-[12.5px] mb-4" style={{ color: 'var(--text-muted)' }}>
          {subtitle}
        </p>
      )}
      {!subtitle && <div className="mb-3" />}
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center py-1.5 text-[13.5px]">
      <div className="w-[160px] shrink-0" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div style={{ color: 'var(--text)' }}>{value}</div>
    </div>
  );
}

function Th({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      className={`px-3 py-2 text-left text-[11px] font-bold tracking-wider ${className}`}
      style={{ color: 'var(--text-muted)' }}
    >
      {children}
    </th>
  );
}
