/**
 * ProfileDetail (PRE.8) — the canonical, read-oriented rendering of a candidate profile, grouped by
 * the 6 wizard sections. ONE component, TWO consumers:
 *   • the talent wizard's "Preview my profile" (passes `onEditSection` → per-section Edit links that
 *     jump back to that step);
 *   • HR's read-only CandidateModal profile view (omits `onEditSection` → no Edit affordance).
 *
 * It is presentation-only: it renders exactly the fields it's given and never fetches or mutates. To
 * keep `@artpark/ui` free of a contract dependency, the shape is a LOCAL structural interface — both
 * apps' `CandidateProfile` is assignable to it. `fileHref` lets a consumer turn a stored project file
 * into a link (talent → the API URL; HR → same) without this component knowing the API base.
 */
import type { ReactNode } from 'react';

export interface ProfileExperienceItem {
  title?: string;
  company?: string;
  dates?: string;
  description?: string;
}
export interface ProfileEducationItem {
  degree?: string;
  school?: string;
  years?: string;
}
export interface ProfileFileItem {
  id: string;
  filename: string;
  url: string;
  size?: number;
}

/** The structural shape ProfileDetail renders. A `CandidateProfile` satisfies this by construction. */
export interface ProfileDetailData {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  searchStatus?: string;
  affiliation?: string;
  city?: string;
  relocate?: string;
  remote?: string;
  workModes?: string[];
  notice?: string;
  workAuth?: string;
  tracks?: string[];
  categories?: string[];
  jobTypes?: string[];
  experience?: string;
  qualification?: string;
  jobFamilies?: string[];
  subFamilies?: string[];
  skills?: string[];
  workHistory?: ProfileExperienceItem[];
  education?: ProfileEducationItem[];
  resumeSummary?: string;
  orgMatrix?: Record<string, string | undefined>;
  currentCtc?: number;
  expectedCtc?: number;
  ctcFirm?: string;
  stipendOk?: string;
  tagline?: string;
  looking?: string;
  proud?: string;
  projectLinks?: string[];
  projectFiles?: ProfileFileItem[];
}

export interface ProfileDetailProps {
  profile: ProfileDetailData;
  /** When provided, each section shows an "Edit" that calls this with the section's wizard step (1–6). */
  onEditSection?: (step: number) => void;
  /** Turn a stored project file into an href. Defaults to the file's own `url`. */
  fileHref?: (file: ProfileFileItem) => string;
  /** Whether to render sensitive compensation (talent preview: yes; HR modal handles CTC itself: opt). */
  showCompensation?: boolean;
  className?: string;
}

const NOTICE_LABEL: Record<string, string> = {
  immediate: 'Immediate (0–15 days)',
  '30': '30 days',
  '60': '60 days',
  '90': '90 days',
  unemployed: 'Not currently employed',
  student: 'Available after graduation',
};
const CTC_FIRM_LABEL: Record<string, string> = { firm: 'firm', target: 'target', flex: 'flexible' };
const ORG_LABEL: Record<string, string> = {
  nonprofit: 'Non-profit research',
  early: 'Early-stage startup',
  growth: 'Growth-stage startup',
  enterprise: 'Established company',
  academic: 'Academic / lab',
};
const ORG_PREF_LABEL: Record<string, string> = {
  pref: 'Preferred',
  ok: 'OK',
  no: 'Not interested',
};

function has(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return v.trim().length > 0;
  return v != null;
}

export function ProfileDetail({
  profile: p,
  onEditSection,
  fileHref = (f) => f.url,
  showCompensation = true,
  className,
}: ProfileDetailProps) {
  const name = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || 'Unnamed candidate';
  const orgEntries = Object.entries(p.orgMatrix ?? {}).filter(([, v]) => has(v));

  return (
    <div className={className}>
      {/* 1 — Personal */}
      <Section step={1} title="Personal" onEdit={onEditSection}>
        <KV label="Name" value={name} />
        <KV label="Email" value={p.email} />
        <KV label="Phone" value={p.phone} />
        {has(p.linkedin) && (
          <KV
            label="LinkedIn"
            value={
              <a
                href={p.linkedin}
                target="_blank"
                rel="noreferrer"
                style={{ color: 'var(--art-blue)' }}
              >
                {p.linkedin}
              </a>
            }
          />
        )}
        {/* Tagline is shown in each consumer's header (talent preview hero + HR modal header), so it's
            intentionally omitted here to avoid a duplicate. */}
        {has(p.searchStatus) && <KV label="Status" value={p.searchStatus} />}
      </Section>

      {/* 2 — Location & work */}
      <Section step={2} title="Location & work" onEdit={onEditSection}>
        <KV label="City" value={p.city} />
        {has(p.relocate) && <KV label="Relocate" value={p.relocate} />}
        {has(p.workModes) && <KV label="Work modes" value={p.workModes?.join(', ')} />}
        {has(p.notice) && (
          <KV label="Notice" value={NOTICE_LABEL[p.notice as string] ?? p.notice} />
        )}
      </Section>

      {/* 3 — Role preferences */}
      <Section step={3} title="Role preferences" onEdit={onEditSection}>
        {has(p.categories) && <Chips label="Areas of interest" items={p.categories!} />}
        {has(p.tracks) && <Chips label="Tracks" items={p.tracks!} />}
        {has(p.jobTypes) && <Chips label="Job types" items={p.jobTypes!} />}
        {has(p.experience) && <KV label="Experience" value={p.experience} />}
        {has(p.qualification) && <KV label="Qualification" value={p.qualification} />}
        {has(p.jobFamilies) && <Chips label="Job families (derived)" items={p.jobFamilies!} />}
      </Section>

      {/* 4 — Experience */}
      <Section step={4} title="Experience & skills" onEdit={onEditSection}>
        {has(p.resumeSummary) && <KV label="Summary" value={p.resumeSummary} />}
        {has(p.workHistory) &&
          p.workHistory!.map((e, i) => (
            <Entry
              key={i}
              heading={[e.title, e.company].filter(Boolean).join(' · ') || 'Role'}
              meta={e.dates}
              body={e.description}
            />
          ))}
        {has(p.education) &&
          p.education!.map((e, i) => (
            <Entry
              key={i}
              heading={e.degree || 'Education'}
              meta={[e.school, e.years].filter(Boolean).join(' · ')}
            />
          ))}
        {has(p.skills) && <Chips label="Skills" items={p.skills!} />}
        {!has(p.workHistory) && !has(p.education) && !has(p.skills) && !has(p.resumeSummary) && (
          <Empty text="No experience added." />
        )}
      </Section>

      {/* 5 — Career preferences */}
      <Section step={5} title="Career preferences" onEdit={onEditSection}>
        {orgEntries.length > 0 && (
          <div style={{ marginBottom: 8 }}>
            <FieldLabel>Organisation preferences</FieldLabel>
            {orgEntries.map(([k, v]) => (
              <div key={k} style={{ fontSize: 13, color: 'var(--text)' }}>
                {ORG_LABEL[k] ?? k}: {ORG_PREF_LABEL[v as string] ?? v}
              </div>
            ))}
          </div>
        )}
        {showCompensation && (has(p.expectedCtc) || has(p.currentCtc)) && (
          <KV
            label="Compensation"
            value={
              <>
                {has(p.expectedCtc) && (
                  <span>
                    Expected {p.expectedCtc} LPA
                    {has(p.ctcFirm) ? ` (${CTC_FIRM_LABEL[p.ctcFirm as string] ?? p.ctcFirm})` : ''}
                  </span>
                )}
                {has(p.currentCtc) && <span> · Current {p.currentCtc} LPA</span>}
              </>
            }
          />
        )}
        {has(p.stipendOk) && <KV label="Stipend roles" value={p.stipendOk} />}
      </Section>

      {/* 6 — About you */}
      <Section step={6} title="About you" onEdit={onEditSection}>
        {has(p.looking) && <KV label="Looking for" value={p.looking} />}
        {has(p.proud) && <KV label="Proud of" value={p.proud} />}
        {(has(p.projectLinks) || has(p.projectFiles)) && (
          <div>
            <FieldLabel>Projects</FieldLabel>
            {p.projectLinks?.map((l, i) => (
              <div key={`l${i}`} style={{ fontSize: 13 }}>
                <a href={l} target="_blank" rel="noreferrer" style={{ color: 'var(--art-blue)' }}>
                  {l}
                </a>
              </div>
            ))}
            {p.projectFiles?.map((f) => (
              <div key={f.id} style={{ fontSize: 13 }}>
                <a
                  href={fileHref(f)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--art-blue)' }}
                >
                  {f.filename}
                </a>
              </div>
            ))}
          </div>
        )}
        {!has(p.looking) && !has(p.proud) && !has(p.projectLinks) && !has(p.projectFiles) && (
          <Empty text="Nothing added yet." />
        )}
      </Section>
    </div>
  );
}

// ── section primitives (inline styles keep @artpark/ui self-contained; colors are the CSS vars) ──

function Section({
  step,
  title,
  onEdit,
  children,
}: {
  step: number;
  title: string;
  onEdit?: ((step: number) => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section
      style={{ borderTop: '1px solid var(--border-soft, #eee)', padding: '14px 0' }}
      aria-label={title}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.18em',
            color: 'var(--text-muted)',
            textTransform: 'uppercase',
          }}
        >
          {title}
        </div>
        {onEdit && (
          <button
            type="button"
            onClick={() => onEdit(step)}
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--art-blue)' }}
            aria-label={`Edit ${title}`}
          >
            Edit
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function KV({ label, value }: { label: string; value?: ReactNode }) {
  if (!value && value !== 0) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return (
    <div style={{ marginBottom: 6 }}>
      <FieldLabel>{label}</FieldLabel>
      <div
        style={{ fontSize: 13.5, color: 'var(--text)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}
      >
        {value}
      </div>
    </div>
  );
}

function Chips({ label, items }: { label: string; items: string[] }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <FieldLabel>{label}</FieldLabel>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {items.map((c) => (
          <span
            key={c}
            style={{
              padding: '3px 8px',
              borderRadius: 2,
              fontSize: 12.5,
              background: 'var(--bg-tint)',
              color: 'var(--art-blue)',
            }}
          >
            {c}
          </span>
        ))}
      </div>
    </div>
  );
}

function Entry({
  heading,
  meta,
  body,
}: {
  heading: string;
  meta?: string | undefined;
  body?: string | undefined;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>{heading}</div>
      {meta && <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{meta}</div>}
      {body && (
        <div style={{ fontSize: 12.5, color: 'var(--text-soft)', marginTop: 2 }}>{body}</div>
      )}
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        fontSize: 10.5,
        fontWeight: 700,
        letterSpacing: '0.12em',
        color: 'var(--text-soft)',
        textTransform: 'uppercase',
        marginBottom: 2,
      }}
    >
      {children}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div style={{ fontSize: 12.5, color: 'var(--text-soft)' }}>{text}</div>;
}
