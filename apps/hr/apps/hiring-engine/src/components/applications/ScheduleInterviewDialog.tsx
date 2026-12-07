/**
 * ScheduleInterviewDialog (contract 1.16.0) — the "Schedule interview" action for a SHORTLISTED
 * candidate. Shows the org Calendly link (from Settings) with Copy + Open controls, an optional note,
 * and a button that marks the application as invited to interview (moves it shortlisted → interviewing;
 * the scorecard is already unlocked). v1 does NOT email the candidate — HR shares the link themselves
 * for now (copy it, or open it to confirm). If no link is configured yet, it points HR to Settings.
 */
import { useState } from 'react';
import { I_X, I_External } from '../../ui/index.js';
import { useInterviewSettings, useInviteToInterview } from '../../hooks/useInterview.js';

interface ScheduleInterviewDialogProps {
  applicationId: string;
  roleId: string | null;
  candidateName: string;
  /** Already at the interview stage — the dialog then reads as "invite sent", link still shareable. */
  alreadyInvited: boolean;
  onClose: () => void;
  /** Navigate to Settings so HR can paste a link when none is set. */
  onGoToSettings?: () => void;
}

export function ScheduleInterviewDialog({
  applicationId,
  roleId,
  candidateName,
  alreadyInvited,
  onClose,
  onGoToSettings,
}: ScheduleInterviewDialogProps) {
  const settingsQ = useInterviewSettings();
  const invite = useInviteToInterview(roleId);
  const [copied, setCopied] = useState(false);
  const [invited, setInvited] = useState(alreadyInvited);

  const url = settingsQ.data?.schedulingUrl?.trim() ?? '';
  const message = settingsQ.data?.message?.trim() ?? '';
  const hasLink = url !== '';

  const copy = () => {
    if (!hasLink) return;
    void navigator.clipboard?.writeText(url).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => {
        /* clipboard blocked — the link is visible to copy manually */
      },
    );
  };

  const markInvited = () => {
    invite.mutate({ applicationId }, { onSuccess: () => setInvited(true) });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: 'rgba(36, 36, 36, 0.6)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Schedule interview"
    >
      <div
        className="bg-white rounded-2xl shadow-modal max-w-[520px] w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="border-b px-6 py-4 flex items-center justify-between"
          style={{ borderColor: 'var(--border)' }}
        >
          <h2 className="font-display text-[17px] font-semibold" style={{ color: 'var(--text)' }}>
            Schedule interview
          </h2>
          <button onClick={onClose} aria-label="Close" className="opacity-60 hover:opacity-100">
            <I_X size={18} />
          </button>
        </div>

        <div className="px-6 py-5">
          <p className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
            Share your scheduling link with{' '}
            <span className="font-semibold" style={{ color: 'var(--text)' }}>
              {candidateName}
            </span>{' '}
            so they can book an interview slot.
          </p>

          {settingsQ.isLoading ? (
            <p className="text-[13px]" style={{ color: 'var(--text-soft)' }}>
              Loading your scheduling link…
            </p>
          ) : !hasLink ? (
            <div
              className="rounded-md border p-4 text-[13px]"
              style={{
                borderColor: 'var(--border)',
                background: 'var(--bg-soft)',
                color: 'var(--text-muted)',
              }}
            >
              No scheduling link set yet. Add your Calendly link in{' '}
              <button
                type="button"
                onClick={onGoToSettings}
                className="font-semibold underline"
                style={{ color: 'var(--art-blue)' }}
              >
                Settings → Interview scheduling
              </button>
              , then come back here.
            </div>
          ) : (
            <>
              {/* the link + copy/open */}
              <div
                className="flex items-center gap-2 rounded-md border p-2.5 mb-3"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-soft)' }}
              >
                <span
                  className="flex-1 text-[12.5px] truncate"
                  style={{ color: 'var(--text)' }}
                  title={url}
                >
                  {url}
                </span>
                <button
                  type="button"
                  onClick={copy}
                  className="px-2.5 py-1 rounded text-[12px] font-semibold text-white shrink-0"
                  style={{ background: 'var(--art-blue)' }}
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded text-[12px] font-semibold shrink-0 flex items-center gap-1 border"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--art-blue)' }}
                >
                  <I_External size={12} /> Open
                </a>
              </div>
              {message && (
                <p className="text-[12px] mb-3" style={{ color: 'var(--text-soft)' }}>
                  Suggested note: “{message}”
                </p>
              )}
            </>
          )}

          {invite.isError && (
            <div className="text-[12.5px] mt-2" style={{ color: 'var(--art-coral)' }}>
              Couldn’t update the stage — try again.
            </div>
          )}
        </div>

        <div
          className="border-t px-6 py-4 flex items-center justify-end gap-2"
          style={{ borderColor: 'var(--border)' }}
        >
          <button onClick={onClose} className="btn btn-ghost btn-sm">
            Close
          </button>
          {invited ? (
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--art-blue)' }}>
              ✓ Moved to Interview
            </span>
          ) : (
            <button
              onClick={markInvited}
              disabled={invite.isPending}
              className="btn btn-primary btn-sm"
            >
              {invite.isPending ? 'Updating…' : 'Mark as invited to interview'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
