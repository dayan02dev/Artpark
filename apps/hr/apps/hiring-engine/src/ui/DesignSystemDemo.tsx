/**
 * DesignSystemDemo — a small `#_ui` page showing the @artpark/ui primitives as consumed by the
 * Hiring Engine, plus the Hiring-Engine-local gaps (StatusBadge, the toggle switch). Useful for a
 * quick visual smoke check; the canonical design-system showcase lives in @artpark/ui.
 */
import { Button, Badge, Eyebrow } from '@artpark/ui';
import type { ToneName } from '@artpark/ui';
import { StatusBadge } from './StatusBadge.js';
import { I_Sparkles, I_Plus } from './Icon.js';

const TONES: ToneName[] = ['slate', 'amber', 'purple', 'green', 'blue', 'red'];

export function DesignSystemDemo() {
  return (
    <div className="min-h-screen p-10" style={{ background: 'var(--bg-app)' }}>
      <div className="max-w-[900px] mx-auto space-y-10">
        <div>
          <Eyebrow className="mb-1">ARTPARK OS · Hiring Engine (@artpark/ui)</Eyebrow>
          <h1 className="font-display text-[28px]" style={{ color: 'var(--art-black)' }}>
            Design system
          </h1>
        </div>

        <section>
          <Eyebrow className="mb-3">Buttons</Eyebrow>
          <div className="flex flex-wrap gap-3 items-center">
            <Button variant="primary">Primary</Button>
            <Button variant="dark">Dark</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Destructive</Button>
            <Button variant="green">Green</Button>
            <Button variant="violet">Violet</Button>
            <Button variant="primary" size="sm">
              <I_Plus size={13} /> Small
            </Button>
            <Button variant="primary" disabled>
              Disabled
            </Button>
          </div>
        </section>

        <section>
          <Eyebrow className="mb-3">Badges — 6 tones + StatusBadge</Eyebrow>
          <div className="flex flex-wrap gap-2 items-center">
            {TONES.map((tone) => (
              <Badge key={tone} tone={tone}>
                {tone}
              </Badge>
            ))}
            <Badge tone="green" dot>
              with dot
            </Badge>
            <StatusBadge status="live" />
            <StatusBadge status="paused" />
            <StatusBadge status="draft" />
          </div>
        </section>

        <section>
          <Eyebrow className="mb-3">Toggle (Hiring-Engine gap)</Eyebrow>
          <div className="flex items-center gap-4">
            <div className="toggle" aria-hidden="true" />
            <div className="toggle on" aria-hidden="true" />
          </div>
        </section>

        <section>
          <Eyebrow className="mb-3">Modal surface</Eyebrow>
          <div className="bg-white rounded-2xl shadow-modal p-6 max-w-[420px]">
            <div className="flex items-center gap-2 mb-1">
              <I_Sparkles size={16} style={{ color: 'var(--art-blue)' }} />
              <span className="font-display text-[16px]" style={{ color: 'var(--art-black)' }}>
                Modal card
              </span>
            </div>
            <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              The one sanctioned shadow — from @artpark/ui.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
