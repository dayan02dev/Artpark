/**
 * ConsentGate — the wizard entry. A candidate signs in (the first sign-in mints a shell), then lands here
 * to capture DPDP consent + their name before the 6 steps. This is the `POST /candidates` draft-start
 * (consent MUST be true, per the contract). Copy mirrors the v8 "Create your profile" intent.
 */
import { useState } from 'react';
import { I_ArrowR, I_Check } from '../icons';
import { Field, TextInput } from './fields';

export function ConsentGate({
  onConsent,
  saving,
  error,
}: {
  onConsent: (identity: { firstName?: string; lastName?: string }) => void;
  saving: boolean;
  error: string | null;
}): JSX.Element {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [consent, setConsent] = useState(false);

  return (
    <div className="max-w-[560px] mx-auto px-8 py-16">
      <div
        className="text-[12px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--art-blue)' }}
      >
        CREATE YOUR PROFILE
      </div>
      <h1
        className="font-display text-[32px] leading-[1.15] mb-3"
        style={{ color: 'var(--art-black)' }}
      >
        Let&apos;s build your profile.
      </h1>
      <p className="text-[15px] mb-8" style={{ color: 'var(--text-muted)' }}>
        Six short steps. When you&apos;re done, founders and recruiters across the ARTPARK ecosystem
        can find you — your profile is never publicly listed.
      </p>

      {error && (
        <div
          className="mb-5 px-4 py-3 text-[13px] rounded-md"
          role="alert"
          style={{
            background: 'var(--tone-red-bg, #fff0f0)',
            border: '1px solid var(--tone-red-border, #f8c2c4)',
            color: 'var(--red-text, #d23b40)',
          }}
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
        <Field label="First name" htmlFor="cg-first">
          <TextInput id="cg-first" value={firstName} onChange={setFirstName} placeholder="Priya" />
        </Field>
        <Field label="Last name" htmlFor="cg-last">
          <TextInput id="cg-last" value={lastName} onChange={setLastName} placeholder="Sharma" />
        </Field>
      </div>

      <button
        type="button"
        role="checkbox"
        aria-checked={consent}
        onClick={() => setConsent(!consent)}
        className="w-full flex items-start gap-3 px-4 py-3 rounded-md border text-left mb-6 transition"
        style={{
          borderColor: consent ? 'var(--art-blue)' : 'var(--border-strong)',
          background: consent ? 'var(--bg-tint)' : 'transparent',
        }}
      >
        <span
          aria-hidden="true"
          className="shrink-0 rounded flex items-center justify-center"
          style={{
            width: 18,
            height: 18,
            marginTop: 1,
            border: `2px solid ${consent ? 'var(--art-blue)' : 'var(--border-strong)'}`,
            background: consent ? 'var(--art-blue)' : 'transparent',
          }}
        >
          {consent && <I_Check size={12} stroke={3} className="text-white" />}
        </span>
        <span className="text-[13px]" style={{ color: 'var(--text)' }}>
          I consent to ARTPARK processing my profile data to match me with roles, per the Privacy
          Notice (DPDP). I can request deletion at any time.
        </span>
      </button>

      <button
        type="button"
        disabled={!consent || saving}
        onClick={() =>
          onConsent({
            ...(firstName.trim() ? { firstName: firstName.trim() } : {}),
            ...(lastName.trim() ? { lastName: lastName.trim() } : {}),
          })
        }
        className="btn btn-primary w-full"
      >
        {saving ? 'Starting…' : 'Start my profile'} <I_ArrowR size={16} />
      </button>
    </div>
  );
}
