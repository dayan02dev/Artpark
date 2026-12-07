/**
 * DevOutbox (3.B.1) — a DEV-ONLY viewer for the mock-mailer outbox, so every automated email fired by
 * the funnel (application confirm / shortlisted / rejection) is visible during a demo without a real
 * inbox. The v8 "FounderInbox" is actually an HR candidate-inbox, not an email viewer, so this is a
 * purpose-built email-card list in the ARTPARK OS style.
 *
 * The route is only mounted in dev (see App.tsx: `import.meta.env.DEV`); the server ALSO 404s
 * `/ops/outbox` in production and REDACTS OTP bodies, so this is safe as a defence-in-depth surface —
 * it can never leak secrets or exist in a production build.
 */
import { useOutbox } from '../lib/devOutboxQueries';
import type { OutboxMessage } from '@artpark/shared-types';

/** kind → { label, tone tokens } for the email-type badge. */
const KIND_META: Record<string, { label: string; bg: string; border: string; text: string }> = {
  otp: {
    label: 'Sign-in code',
    bg: 'var(--tone-slate-bg, #f6f6f8)',
    border: 'var(--tone-slate-border, #e3e3e8)',
    text: 'var(--tone-slate-text, #4a4a52)',
  },
  application_confirm: {
    label: 'Application received',
    bg: 'var(--tone-blue-bg, #efecfb)',
    border: 'var(--tone-blue-border, #cdc4f1)',
    text: 'var(--deep-blue, #1f0a8a)',
  },
  shortlisted: {
    label: 'Shortlisted',
    bg: 'var(--tone-green-bg, #eef5f1)',
    border: 'var(--tone-green-border, #bcd7cd)',
    text: 'var(--art-green)',
  },
  rejection: {
    label: 'Rejection',
    bg: 'var(--tone-red-bg, #fff0f0)',
    border: 'var(--tone-red-border, #f8c2c4)',
    text: 'var(--tone-red-text, #d23b40)',
  },
  hired: {
    label: 'Hired',
    bg: 'var(--tone-green-bg, #eef5f1)',
    border: 'var(--tone-green-border, #bcd7cd)',
    text: 'var(--art-green)',
  },
  // Role-workflow STAFF notifications. `role_submitted`/`role_returned` are legacy (the approver flow
  // was removed in 1.18.0); `role_approved` is what an HM→HR submit now fires ("ready to publish").
  role_submitted: {
    label: 'Role submitted',
    bg: 'var(--tone-amber-bg, #fff8e6)',
    border: 'var(--tone-amber-border, #f6d98a)',
    text: 'var(--tone-amber-text, #9a6206)',
  },
  role_approved: {
    label: 'Role ready to publish (HR)',
    bg: 'var(--tone-green-bg, #eef5f1)',
    border: 'var(--tone-green-border, #bcd7cd)',
    text: 'var(--art-green)',
  },
  role_returned: {
    label: 'Changes requested (HR)',
    bg: 'var(--tone-red-bg, #fff0f0)',
    border: 'var(--tone-red-border, #f8c2c4)',
    text: 'var(--tone-red-text, #d23b40)',
  },
};

export function DevOutbox(): JSX.Element {
  const outboxQ = useOutbox();
  const messages = outboxQ.data ?? [];

  return (
    <div className="max-w-[860px] mx-auto px-8 py-14">
      <div
        className="text-[13px] font-semibold tracking-[0.2em] mb-3"
        style={{ color: 'var(--art-blue)' }}
      >
        DEV · OUTBOX
      </div>
      <h1 className="font-display text-[36px] mb-2" style={{ color: 'var(--art-black)' }}>
        Automated emails.
      </h1>
      <p className="text-[13px] mb-8" style={{ color: 'var(--text-muted)' }}>
        Every email the platform “sent” (mock mailer). Dev-only — this view does not exist in a
        production build, and sign-in code bodies are redacted server-side.
      </p>

      {outboxQ.isLoading ? (
        <Panel>Loading the outbox…</Panel>
      ) : outboxQ.isError ? (
        <Panel>Couldn’t load the outbox. It’s only available when the API runs in dev mode.</Panel>
      ) : messages.length === 0 ? (
        <Panel>No emails yet. Apply to a role or make an HR decision to see them here.</Panel>
      ) : (
        <div className="space-y-3">
          {messages.map((m) => (
            <MessageCard key={m.id} message={m} />
          ))}
        </div>
      )}
    </div>
  );
}

function MessageCard({ message }: { message: OutboxMessage }): JSX.Element {
  const meta = KIND_META[message.kind] ?? {
    label: message.kind,
    bg: 'var(--tone-slate-bg, #f6f6f8)',
    border: 'var(--tone-slate-border, #e3e3e8)',
    text: 'var(--tone-slate-text, #4a4a52)',
  };
  return (
    <article className="bg-white border rounded-xl p-5" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <div className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
            {message.subject}
          </div>
          <div className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
            To: {message.to}
          </div>
        </div>
        <span
          className="px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
          style={{ background: meta.bg, border: `1px solid ${meta.border}`, color: meta.text }}
        >
          {meta.label}
        </span>
      </div>
      {message.body ? (
        <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text)' }}>
          {message.body}
        </p>
      ) : (
        <p className="text-[12.5px] italic" style={{ color: 'var(--text-soft)' }}>
          (body redacted)
        </p>
      )}
      <div className="text-[11px] mt-3" style={{ color: 'var(--text-soft)' }}>
        {new Date(message.createdAt).toLocaleString('en-GB')}
      </div>
    </article>
  );
}

function Panel({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div
      className="bg-white border rounded-xl p-10 text-center text-[13px]"
      style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
    >
      {children}
    </div>
  );
}
