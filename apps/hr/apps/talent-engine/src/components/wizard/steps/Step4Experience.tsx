/**
 * Step 4 — Experience. Ported from v8's two-path résumé flow, made REAL (PRE.3/PRE.4):
 *   • Upload path: pick a PDF/DOCX → POST /candidates/me/resume/parse → the LLM (or the mock fallback)
 *     returns structured { workHistory, education, skills, summary, links }.
 *   • LinkedIn path (PRE.4): upload a LinkedIn PDF export (same parse) OR paste profile text
 *     (POST /candidates/me/resume/parse-text). A pasted URL is stored as `linkedin` and the user is
 *     guided to the PDF/paste options.
 *
 * INVARIANT #4 (unchanged): the parse pre-fills an EDITABLE confirm screen — the candidate reviews,
 * edits, and approves each section, and NOTHING is saved until Continue (which PATCHes steps/4 with the
 * confirmed workHistory/education/skills/resumeSummary). "Skip for now" advances without a parse. If the
 * parse fails entirely, manual entry is always available (empty editable sections).
 */
import { useState } from 'react';
import type { ParsedResume, ParsedResumeResult } from '@artpark/shared-types';
import { I_Upload, I_Linkedin, I_Plus, I_X } from '../../icons';
import { StepHeader, StepFooter } from '../shell';
import { Field, TextInput, TextArea } from '../fields';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';
import { LinkedInPanel } from './LinkedInPanel';
import { ResumeUploadPanel } from './ResumeUploadPanel';

type Path = 'upload' | 'linkedin';
// The parse returns `experience`; we persist it on the profile as `workHistory` (the profile already
// has an `experience` field — the step-3 ExperienceLevel band). The row shapes are identical.
type Exp = NonNullable<ParsedResume['experience']>[number];
type Edu = NonNullable<ParsedResume['education']>[number];

/** A stored résumé file reference ({ id, filename }) — the server stores the file on parse and returns
 *  this; the profile must persist it so HR/TIR can later VIEW the résumé. */
type ResumeFileRef = NonNullable<ParsedResumeResult['resumeFile']>;

/** The editable confirm-screen state, seeded from the parse (or the already-saved profile). */
interface Draft {
  workHistory: Exp[];
  education: Edu[];
  skills: string[];
  resumeSummary: string;
  /** The stored résumé file (from the parse response); undefined when no file was uploaded. */
  resumeFile?: ResumeFileRef;
}

function draftFromForm(form: Record<string, unknown>): Draft {
  return {
    workHistory: (form['workHistory'] as Exp[] | undefined) ?? [],
    education: (form['education'] as Edu[] | undefined) ?? [],
    skills: (form['skills'] as string[] | undefined) ?? [],
    resumeSummary: (form['resumeSummary'] as string | undefined) ?? '',
    ...(form['resumeFile'] ? { resumeFile: form['resumeFile'] as ResumeFileRef } : {}),
  };
}

function draftFromParsed(parsed: ParsedResume, resumeFile?: ResumeFileRef): Draft {
  return {
    workHistory: parsed.experience ?? [],
    education: parsed.education ?? [],
    skills: parsed.skills ?? [],
    resumeSummary: parsed.summary ?? '',
    ...(resumeFile ? { resumeFile } : {}),
  };
}

/** The honest notice shown on the confirm screen when we could NOT read the résumé (no fabricated data). */
function noticeFor(reason: string | undefined): string {
  if (reason === 'no_text')
    return "We couldn't read any text from that file — if your résumé is a scan or image, try exporting a text PDF. For now, please fill in your details below.";
  return "We couldn't automatically read your résumé — please fill in your details below, or try uploading again.";
}

export function Step4Experience({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(4);
  const [path, setPath] = useState<Path | null>(form['expPath'] ?? null);
  // On the confirm screen once a parse has run (or when returning to an already-saved step).
  const [parsed, setParsed] = useState<boolean>(form['resumeUploaded'] ?? false);
  const [draft, setDraft] = useState<Draft>(draftFromForm(form));
  // When the parse didn't come from the LLM, we show an honest notice instead of the "we pulled…" copy.
  const [notice, setNotice] = useState<string | null>(null);

  const onParsed = (result: ParsedResumeResult): void => {
    if (result.source === 'llm') {
      // Keep the stored file ref so step-4 save persists it → HR/TIR can view the résumé later.
      setDraft(draftFromParsed(result.parsed, result.resumeFile));
      setNotice(null);
    } else {
      // Honest empty-state: DON'T pre-fill fabricated data — start clean with a notice + Try again.
      // But if a file WAS uploaded + stored, keep its ref so HR/TIR can still view/download the raw file.
      setDraft(
        result.resumeFile
          ? { ...draftFromForm({}), resumeFile: result.resumeFile }
          : draftFromForm({}),
      );
      setNotice(noticeFor(result.reason));
    }
    setParsed(true);
  };

  // ── path selection ──
  if (!path) {
    return (
      <>
        <StepHeader
          step={4}
          title="Where have you worked?"
          sub="Pick the easier path. We'll show you everything before saving, so you can always edit."
        />
        <div className="space-y-3">
          <PathCard
            icon={<I_Upload size={22} className="text-white" />}
            iconBg="var(--art-blue)"
            heading="Upload your resume to auto-fill"
            badge="RECOMMENDED"
            copy="PDF or DOCX. We parse your resume and prefill experience, education, and skills. You can edit everything before saving."
            highlight
            onClick={() => setPath('upload')}
          />
          <PathCard
            icon={<I_Linkedin size={22} style={{ color: 'var(--art-blue)' }} />}
            iconBg="var(--bg-soft)"
            heading="Import from LinkedIn"
            copy="Upload your LinkedIn profile as a PDF, or paste your profile text. We extract experience and education automatically."
            onClick={() => setPath('linkedin')}
          />
        </div>
        <StepFooter
          onBack={onBack}
          saving={saving}
          error={error}
          nextLabel="Skip for now"
          onNext={() => save({ resumeUploaded: false }, form, onChange, onNext)}
        />
      </>
    );
  }

  // ── input panel (upload / LinkedIn) — before the parse produces the confirm screen ──
  if (!parsed) {
    return (
      <>
        <StepHeader
          step={4}
          title={path === 'upload' ? 'Where have you worked?' : 'Import from LinkedIn'}
          sub="We'll show you everything before saving, so you can always edit."
        />
        <button
          type="button"
          onClick={() => setPath(null)}
          className="mb-6 text-[13px] font-semibold"
          style={{ color: 'var(--text-muted)' }}
        >
          ← Change input method
        </button>
        {path === 'upload' ? (
          <ResumeUploadPanel onParsed={onParsed} />
        ) : (
          <LinkedInPanel
            currentUrl={form['linkedin'] ?? ''}
            onSaveUrl={(url) => onChange({ ...form, linkedin: url })}
            onParsed={onParsed}
          />
        )}
        <StepFooter
          onBack={onBack}
          saving={saving}
          error={error}
          nextLabel="Skip for now"
          onNext={() => save({ expPath: path, resumeUploaded: false }, form, onChange, onNext)}
        />
      </>
    );
  }

  // ── parsed-data CONFIRM screen (editable; nothing saved until Continue — invariant #4) ──
  return (
    <>
      <StepHeader
        step={4}
        title={
          notice
            ? 'Add your experience.'
            : path === 'upload'
              ? 'We pulled the following from your resume.'
              : 'We pulled the following from your LinkedIn.'
        }
        sub="Check it over. Edit anything that's off. Add anything we missed."
      />
      {notice ? (
        // Honest "couldn't read it" state — NO fabricated data, with a Try again re-upload.
        <div
          className="mb-6 px-4 py-3 rounded-md text-[12.5px]"
          style={{
            background: 'var(--tone-amber-bg)',
            border: '1px solid var(--tone-amber-border)',
            color: 'var(--tone-amber-text)',
          }}
          role="status"
        >
          <div>{notice}</div>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setParsed(false);
            }}
            className="mt-2 font-semibold underline"
          >
            Try uploading again
          </button>
        </div>
      ) : (
        <div
          className="mb-6 px-4 py-3 rounded-md text-[12.5px] flex items-center gap-2"
          style={{
            background: 'var(--tone-amber-bg)',
            border: '1px solid var(--tone-amber-border)',
            color: 'var(--tone-amber-text)',
          }}
          role="status"
        >
          Nothing here is saved yet — review and edit, then Continue to confirm.
        </div>
      )}

      <Field label="One-line summary" hint="optional" htmlFor="s4-summary">
        <TextInput
          id="s4-summary"
          value={draft.resumeSummary}
          onChange={(v) => setDraft({ ...draft, resumeSummary: v })}
          placeholder="e.g. ML engineer focused on robotics perception"
        />
      </Field>

      <ExperienceEditor
        items={draft.workHistory}
        onChange={(workHistory) => setDraft({ ...draft, workHistory })}
      />
      <EducationEditor
        items={draft.education}
        onChange={(education) => setDraft({ ...draft, education })}
      />

      <Section title="SKILLS">
        <SkillEditor skills={draft.skills} onChange={(skills) => setDraft({ ...draft, skills })} />
      </Section>

      <StepFooter
        onBack={() => setPath(null)}
        saving={saving}
        error={error}
        onNext={() =>
          save(
            {
              expPath: path,
              resumeUploaded: true,
              skills: draft.skills,
              workHistory: draft.workHistory,
              education: draft.education,
              ...(draft.resumeSummary ? { resumeSummary: draft.resumeSummary } : {}),
              // Persist the stored résumé file ref so HR/TIR can VIEW the résumé later (bugfix).
              ...(draft.resumeFile ? { resumeFile: draft.resumeFile } : {}),
            },
            form,
            onChange,
            onNext,
          )
        }
      />
    </>
  );
}

// ── editable structured sections ──

function ExperienceEditor({
  items,
  onChange,
}: {
  items: Exp[];
  onChange: (v: Exp[]) => void;
}): JSX.Element {
  const set = (i: number, patch: Partial<Exp>): void =>
    onChange(items.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  const remove = (i: number): void => onChange(items.filter((_, idx) => idx !== i));
  const add = (): void =>
    onChange([...items, { title: '', company: '', dates: '', description: '' }]);

  return (
    <Section title="EXPERIENCE">
      {items.length === 0 && <EmptyHint text="No experience parsed — add your roles below." />}
      {items.map((e, i) => (
        <div
          key={i}
          className="p-4 rounded-md border mb-2 space-y-2"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
              ROLE {i + 1}
            </div>
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={`Remove experience ${i + 1}`}
              className="text-[12px] font-semibold flex items-center gap-1"
              style={{ color: 'var(--coral, #FF5A5F)' }}
            >
              <I_X size={12} /> Remove
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <TextInput
              value={e.title ?? ''}
              onChange={(v) => set(i, { title: v })}
              placeholder="Title (e.g. ML Engineer)"
              aria-label={`Experience ${i + 1} title`}
            />
            <TextInput
              value={e.company ?? ''}
              onChange={(v) => set(i, { company: v })}
              placeholder="Company"
              aria-label={`Experience ${i + 1} company`}
            />
          </div>
          <TextInput
            value={e.dates ?? ''}
            onChange={(v) => set(i, { dates: v })}
            placeholder="Dates (e.g. Jan 2023 – Present)"
            aria-label={`Experience ${i + 1} dates`}
          />
          <TextArea
            rows={2}
            value={e.description ?? ''}
            onChange={(v) => set(i, { description: v })}
            placeholder="What you did (one line)"
            aria-label={`Experience ${i + 1} description`}
          />
        </div>
      ))}
      <AddButton label="Add experience" onClick={add} />
    </Section>
  );
}

function EducationEditor({
  items,
  onChange,
}: {
  items: Edu[];
  onChange: (v: Edu[]) => void;
}): JSX.Element {
  const set = (i: number, patch: Partial<Edu>): void =>
    onChange(items.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  const remove = (i: number): void => onChange(items.filter((_, idx) => idx !== i));
  const add = (): void => onChange([...items, { degree: '', school: '', years: '' }]);

  return (
    <Section title="EDUCATION">
      {items.length === 0 && (
        <EmptyHint text="No education parsed — add your qualifications below." />
      )}
      {items.map((e, i) => (
        <div
          key={i}
          className="p-4 rounded-md border mb-2 space-y-2"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
              EDUCATION {i + 1}
            </div>
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={`Remove education ${i + 1}`}
              className="text-[12px] font-semibold flex items-center gap-1"
              style={{ color: 'var(--coral, #FF5A5F)' }}
            >
              <I_X size={12} /> Remove
            </button>
          </div>
          <TextInput
            value={e.degree ?? ''}
            onChange={(v) => set(i, { degree: v })}
            placeholder="Degree (e.g. BTech, Computer Science)"
            aria-label={`Education ${i + 1} degree`}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <TextInput
              value={e.school ?? ''}
              onChange={(v) => set(i, { school: v })}
              placeholder="School / Institution"
              aria-label={`Education ${i + 1} school`}
            />
            <TextInput
              value={e.years ?? ''}
              onChange={(v) => set(i, { years: v })}
              placeholder="Years (e.g. 2016 – 2020)"
              aria-label={`Education ${i + 1} years`}
            />
          </div>
        </div>
      ))}
      <AddButton label="Add education" onClick={add} />
    </Section>
  );
}

function PathCard({
  icon,
  iconBg,
  heading,
  badge,
  copy,
  highlight,
  onClick,
}: {
  icon: JSX.Element;
  iconBg: string;
  heading: string;
  badge?: string;
  copy: string;
  highlight?: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left p-5 rounded-xl border-2 flex items-start gap-4 transition"
      style={{
        borderColor: highlight ? 'var(--art-blue)' : 'var(--border)',
        background: highlight ? 'var(--bg-tint)' : '#fff',
      }}
    >
      <span
        className="w-11 h-11 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: iconBg }}
      >
        {icon}
      </span>
      <div>
        <div className="flex items-center gap-2 mb-1">
          <span className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>
            {heading}
          </span>
          {badge && (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-bold text-white"
              style={{ background: 'var(--art-blue)' }}
            >
              {badge}
            </span>
          )}
        </div>
        <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          {copy}
        </div>
      </div>
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="mb-6">
      <div
        className="text-[11px] font-bold tracking-[0.2em] mb-2"
        style={{ color: 'var(--text-muted)' }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}

function EmptyHint({ text }: { text: string }): JSX.Element {
  return (
    <div className="text-[12.5px] mb-2" style={{ color: 'var(--text-soft)' }}>
      {text}
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full py-2.5 rounded-md border border-dashed flex items-center justify-center gap-1.5 text-[13px] font-semibold"
      style={{ borderColor: 'var(--border-strong)', color: 'var(--art-blue)' }}
    >
      <I_Plus size={14} /> {label}
    </button>
  );
}

/** Editable skill chips. */
function SkillEditor({
  skills,
  onChange,
}: {
  skills: string[];
  onChange: (s: string[]) => void;
}): JSX.Element {
  const [entry, setEntry] = useState('');
  const add = (): void => {
    const v = entry.trim();
    if (v && !skills.includes(v)) onChange([...skills, v]);
    setEntry('');
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-2">
        {skills.map((s) => (
          <span
            key={s}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold"
            style={{ background: 'var(--bg-tint)', color: 'var(--art-blue)' }}
          >
            {s}
            <button
              type="button"
              onClick={() => onChange(skills.filter((x) => x !== s))}
              aria-label={`Remove ${s}`}
            >
              <I_X size={11} />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <TextInput
          value={entry}
          onChange={setEntry}
          placeholder="Add a skill and press Enter"
          aria-label="Add a skill"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" onClick={add} className="btn btn-ghost btn-sm shrink-0">
          Add
        </button>
      </div>
    </div>
  );
}
