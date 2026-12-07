import type { ToneName } from '../tokens.js';
import { Badge } from '../components/Badge.js';
import { Button, type ButtonVariant } from '../components/Button.js';
import { Eyebrow } from '../components/Eyebrow.js';
import { SelectField, TextAreaField, TextInput } from '../components/FormField.js';

/**
 * ARTPARK OS design-system showcase — the acceptance surface for Task 1.B.1.
 * Renders every primitive/variant/tone/token so it can be compared side-by-side with the
 * v8 prototype. Not shipped in the package build (excluded via tsconfig.build).
 *
 * To view it, an app (or a scratch Vite entry) can import and render <Showcase />
 * after importing '@artpark/ui/styles.css'.
 */

const BUTTON_VARIANTS: ButtonVariant[] = [
  'primary',
  'dark',
  'ghost',
  'destructive',
  'green',
  'violet',
];

const TONES: ToneName[] = ['slate', 'amber', 'purple', 'green', 'blue', 'red'];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-12">
      <Eyebrow className="mb-3">{title}</Eyebrow>
      {children}
    </section>
  );
}

export function Showcase() {
  return (
    <div className="max-w-[1000px] mx-auto px-8 py-12">
      <Eyebrow>ARTPARK OS</Eyebrow>
      <h1 className="font-display text-[40px] leading-[1.1] mb-2">Design system</h1>
      <p className="text-[color:var(--text-muted)] mb-12">
        Ported verbatim from the v8 talent prototype. Every primitive below should render
        identically to the reference.
      </p>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-3 mb-4">
          {BUTTON_VARIANTS.map((v) => (
            <Button key={v} variant={v}>
              {v}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 mb-4">
          {BUTTON_VARIANTS.map((v) => (
            <Button key={v} variant={v} size="sm">
              {v} sm
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button disabled>disabled</Button>
          <Button variant="ghost" disabled>
            disabled ghost
          </Button>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-3 mb-4">
          {TONES.map((t) => (
            <Badge key={t} tone={t}>
              {t}
            </Badge>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          {TONES.map((t) => (
            <Badge key={t} tone={t} dot>
              {t} · dot
            </Badge>
          ))}
        </div>
      </Section>

      <Section title="Typography">
        <h2 className="font-display text-[32px] leading-[1.15] mb-1">
          Display bold — Trebuchet MS 700
        </h2>
        <h2 className="font-display-light text-[32px] leading-[1.15] mb-3">
          Display light — Trebuchet MS 400
        </h2>
        <p className="mb-1">Body — Open Sans 400, 16px, line-height 1.55.</p>
        <p className="font-semibold">Body semibold — Open Sans 600.</p>
      </Section>

      <Section title="Form fields">
        <div className="grid grid-cols-2 gap-4 max-w-[640px]">
          <TextInput label="Full name" placeholder="Ada Lovelace" />
          <TextInput label="Email" type="email" placeholder="ada@example.com" />
          <SelectField label="Work mode">
            <option value="on_site">On-site</option>
            <option value="hybrid">Hybrid</option>
            <option value="remote_india">Remote (India)</option>
          </SelectField>
          <TextInput label="Notice period" placeholder="Immediate" />
          <div className="col-span-2">
            <TextAreaField label="About you" rows={3} placeholder="A few sentences…" />
          </div>
        </div>
      </Section>

      <Section title="Modal shadow">
        <div className="shadow-modal bg-white border p-6 max-w-[420px]">
          <p className="font-display text-[18px] mb-1">Elevated surface</p>
          <p className="text-[13px] text-[color:var(--text-muted)]">
            The only box-shadow in the system: 0 20px 60px rgba(36,36,36,0.15).
          </p>
        </div>
      </Section>
    </div>
  );
}
