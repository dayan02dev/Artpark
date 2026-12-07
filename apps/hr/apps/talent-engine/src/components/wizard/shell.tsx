/**
 * Wizard shell chrome — ProfileNav (the 6-step progress rail), StepHeader (eyebrow/title/sub), and
 * StepFooter (Back / primary CTA). Ported from the v8 talent prototype (lines 1275–1347). The step
 * labels and copy are verbatim v8.
 */
import { I_Check, I_ChevL, I_ArrowR } from '../icons';

export const WIZARD_STEPS: readonly { n: number; label: string }[] = [
  { n: 1, label: 'Personal info' },
  { n: 2, label: 'Location & work' },
  { n: 3, label: 'Role preferences' },
  { n: 4, label: 'Experience' },
  { n: 5, label: 'Career preferences' },
  { n: 6, label: 'About you' },
];

/**
 * The left rail showing the 6 steps. FREE NAVIGATION (PRE.5): each step is a real button — clicking
 * jumps straight to it (the parent autosaves the current step first). Ticks reflect TRUTHFUL per-step
 * completeness (`completeness[n]`), not cursor position, so a filled step keeps its tick even after the
 * candidate moves past it and an unfilled one never shows a false tick. `onJump` is optional so the
 * preview (which passes no handler) renders the same rail read-only.
 */
export function ProfileNav({
  current,
  completeness,
  onJump,
}: {
  current: number;
  completeness?: Record<number, boolean>;
  onJump?: (step: number) => void;
}): JSX.Element {
  return (
    <aside className="w-full lg:w-[240px] shrink-0">
      <nav
        className="bg-white rounded-xl border p-3 lg:p-5 lg:sticky lg:top-8"
        style={{ borderColor: 'var(--border)' }}
        aria-label="Profile sections"
      >
        <div
          className="hidden lg:block text-[11px] font-bold tracking-[0.2em] mb-3"
          style={{ color: 'var(--text-muted)' }}
        >
          YOUR PROFILE
        </div>
        {/* Horizontal scrollable strip on mobile; vertical list on desktop (lg+). */}
        <div className="flex lg:block gap-1 overflow-x-auto lg:overflow-visible lg:space-y-1 no-scrollbar">
          {WIZARD_STEPS.map((s) => {
            const isCurrent = s.n === current;
            const isDone = completeness ? completeness[s.n] === true : s.n < current;
            const clickable = !!onJump && !isCurrent;
            return (
              <button
                key={s.n}
                type="button"
                onClick={clickable ? () => onJump(s.n) : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                disabled={!clickable}
                className="shrink-0 lg:w-full flex items-center gap-2 lg:gap-3 px-3 py-2.5 rounded text-[13px] text-left transition disabled:cursor-default enabled:hover:bg-[var(--bg-soft)]"
                style={{
                  background: isCurrent ? 'var(--bg-tint)' : 'transparent',
                  color: isCurrent
                    ? 'var(--art-blue)'
                    : isDone
                      ? 'var(--text)'
                      : 'var(--text-soft)',
                  fontWeight: isCurrent ? 600 : 400,
                }}
              >
                {isDone ? (
                  <span
                    className="w-5 h-5 rounded-full flex items-center justify-center text-white shrink-0"
                    style={{ background: 'var(--art-blue)' }}
                    aria-hidden
                  >
                    <I_Check size={12} stroke={3} />
                  </span>
                ) : (
                  <span
                    className="w-5 h-5 rounded-full border-2 flex items-center justify-center text-[10px] font-bold shrink-0"
                    style={{
                      borderColor: isCurrent ? 'var(--art-blue)' : 'var(--border)',
                      color: isCurrent ? 'var(--art-blue)' : 'var(--text-soft)',
                    }}
                    aria-hidden
                  >
                    {s.n}
                  </span>
                )}
                {/* On mobile show the label only for the current step (keeps the strip compact). */}
                <span className={isCurrent ? '' : 'hidden lg:inline'}>{s.label}</span>
                <span className="sr-only">{isDone ? ' — complete' : ' — incomplete'}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </aside>
  );
}

/** The step's eyebrow (STEP 0X / 06), title, and sub-copy. */
export function StepHeader({
  step,
  title,
  sub,
}: {
  step: number;
  title: string;
  sub: string;
}): JSX.Element {
  const eyebrow = `STEP ${String(step).padStart(2, '0')} / 06`;
  return (
    <div className="mb-10">
      <div
        className="text-[12px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--art-blue)' }}
      >
        {eyebrow}
      </div>
      <h1
        className="font-display text-[26px] sm:text-[32px] leading-[1.15] mb-3"
        style={{ color: 'var(--art-black)' }}
      >
        {title}
      </h1>
      <p className="text-[15px]" style={{ color: 'var(--text-muted)' }}>
        {sub}
      </p>
    </div>
  );
}

/** Back + primary CTA. `nextLabel` defaults to "Continue"; `saving` disables the CTA. */
export function StepFooter({
  onBack,
  onNext,
  nextLabel = 'Continue',
  saving,
  error,
}: {
  onBack?: (() => void) | undefined;
  onNext: () => void;
  nextLabel?: string;
  saving?: boolean | undefined;
  error?: string | null | undefined;
}): JSX.Element {
  return (
    <div className="mt-12 pt-8 border-t" style={{ borderColor: 'var(--border-soft)' }}>
      {error && (
        <div
          className="mb-4 px-4 py-3 text-[13px] rounded-md"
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
      <div className="flex items-center justify-between">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="text-[14px] font-semibold flex items-center gap-1"
            style={{ color: 'var(--text-muted)' }}
          >
            <I_ChevL size={14} /> Back
          </button>
        ) : (
          <span />
        )}
        <button type="button" onClick={onNext} disabled={saving} className="btn btn-primary">
          {saving ? 'Saving…' : nextLabel} <I_ArrowR size={15} />
        </button>
      </div>
    </div>
  );
}
