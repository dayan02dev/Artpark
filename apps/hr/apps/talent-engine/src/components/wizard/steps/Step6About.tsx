/**
 * Step 6 — About you. Ported from v8 (tagline ≤80 chars, "what I'm looking for", "a project I'm proud
 * of"). PRE.6 adds an optional "Add your project" — public links (URL-validated, multiple) AND/OR a
 * file upload (PDF/ZIP/image ≤10MB, stored server-side). Autosaves via steps/6, then the preview.
 */
import { useRef, useState } from 'react';
import type { ProjectFile } from '@artpark/shared-types';
import { StepHeader, StepFooter } from '../shell';
import { Field, TextInput, TextArea } from '../fields';
import { I_Plus, I_X, I_Upload } from '../../icons';
import { useStepSave, type StepProps } from '../../../pages/ProfileWizard';
import { useUploadProjectFile } from '../../../lib/candidateQueries';

const PROJECT_ACCEPT = '.pdf,.zip,image/*,application/pdf,application/zip';
const MAX_PROJECT_BYTES = 10 * 1024 * 1024;

export function Step6About({ form, onChange, onBack, onNext }: StepProps): JSX.Element {
  const { save, saving, error } = useStepSave(6);
  const s = (k: string): string => (form[k] as string | undefined) ?? '';
  const set = (k: string, v: string): void => onChange({ ...form, [k]: v });

  const [links, setLinks] = useState<string[]>(form['projectLinks'] ?? []);
  const [files, setFiles] = useState<ProjectFile[]>(form['projectFiles'] ?? []);

  return (
    <>
      <StepHeader
        step={6}
        title="A little more, in your own words."
        sub="Three short prompts. This is what founders and recruiters read first."
      />
      <div className="space-y-5">
        {/* "Describe yourself in one short phrase" (tagline) was removed from the wizard (product
            decision, 2026-08). The `tagline` contract field is retained server-side for existing
            candidates; it is simply no longer collected here. */}
        <Field
          label="What kind of work are you looking for? What are you trying to avoid?"
          hint="2–3 lines · optional"
          htmlFor="s6-looking"
        >
          <TextArea
            id="s6-looking"
            rows={4}
            value={s('looking')}
            onChange={(v) => set('looking', v)}
            placeholder="e.g. Looking for early-stage robotics work with field deployment. Avoiding pure simulation work or research-only roles."
          />
        </Field>
        <Field
          label="Tell us about a project you're proud of"
          hint="one paragraph · optional"
          htmlFor="s6-proud"
        >
          <TextArea
            id="s6-proud"
            rows={5}
            value={s('proud')}
            onChange={(v) => set('proud', v)}
            placeholder="Research, side project, work — doesn't matter. Tell us what you built, what it does, and why it mattered to you."
          />
        </Field>

        <ProjectSection links={links} onLinks={setLinks} files={files} onFiles={setFiles} />
      </div>
      <StepFooter
        onBack={onBack}
        saving={saving}
        error={error}
        nextLabel="Preview my profile"
        onNext={() =>
          save(
            {
              ...(s('looking') ? { looking: s('looking') } : {}),
              ...(s('proud') ? { proud: s('proud') } : {}),
              projectLinks: links.filter((l) => l.trim().length > 0),
              projectFiles: files,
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

/** The optional "Add your project" block — URL links (multiple) + file uploads. */
function ProjectSection({
  links,
  onLinks,
  files,
  onFiles,
}: {
  links: string[];
  onLinks: (v: string[]) => void;
  files: ProjectFile[];
  onFiles: (v: ProjectFile[]) => void;
}): JSX.Element {
  const [entry, setEntry] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const upload = useUploadProjectFile();

  const addLink = (): void => {
    const v = entry.trim();
    if (!v) return;
    try {
      void new URL(v);
    } catch {
      setLinkError('Enter a full URL (including https://).');
      return;
    }
    setLinkError(null);
    onLinks([...links, v]);
    setEntry('');
  };

  const handleFile = (file: File): void => {
    setUploadError(null);
    if (file.size > MAX_PROJECT_BYTES) {
      setUploadError('That file is over 10MB. Please choose a smaller file.');
      return;
    }
    upload.mutate(file, {
      onSuccess: (stored) => onFiles([...files, stored]),
      onError: (e) => setUploadError(e.message),
    });
  };

  return (
    <Field label="Add your project" hint="optional — links and/or files">
      {/* Links */}
      <div className="space-y-2 mb-3">
        {links.map((l, i) => (
          <div key={i} className="flex items-center gap-2">
            <a
              href={l}
              target="_blank"
              rel="noreferrer"
              className="flex-1 truncate text-[13px]"
              style={{ color: 'var(--art-blue)' }}
            >
              {l}
            </a>
            <button
              type="button"
              onClick={() => onLinks(links.filter((_, idx) => idx !== i))}
              aria-label={`Remove link ${i + 1}`}
              style={{ color: 'var(--text-soft)' }}
            >
              <I_X size={13} />
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <TextInput
            type="url"
            value={entry}
            onChange={setEntry}
            placeholder="https://github.com/you/project"
            aria-label="Project link URL"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addLink();
              }
            }}
          />
          <button type="button" onClick={addLink} className="btn btn-ghost btn-sm shrink-0">
            <I_Plus size={13} /> Add link
          </button>
        </div>
        {linkError && (
          <div className="text-[12px]" role="alert" style={{ color: 'var(--coral, #FF5A5F)' }}>
            {linkError}
          </div>
        )}
      </div>

      {/* Files */}
      <div className="space-y-2">
        {files.map((f) => (
          <div
            key={f.id}
            className="flex items-center gap-2 px-3 py-2 rounded-md border text-[13px]"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="flex-1 truncate" style={{ color: 'var(--text)' }}>
              {f.filename}
            </span>
            <span style={{ color: 'var(--text-soft)' }}>{(f.size / 1024).toFixed(0)} KB</span>
            <button
              type="button"
              onClick={() => onFiles(files.filter((x) => x.id !== f.id))}
              aria-label={`Remove file ${f.filename}`}
              style={{ color: 'var(--text-soft)' }}
            >
              <I_X size={13} />
            </button>
          </div>
        ))}
        <input
          ref={inputRef}
          type="file"
          accept={PROJECT_ACCEPT}
          className="sr-only"
          aria-label="Upload a project file (PDF, ZIP, or image)"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={upload.isPending}
          className="btn btn-ghost btn-sm"
        >
          <I_Upload size={13} /> {upload.isPending ? 'Uploading…' : 'Upload a file'}
        </button>
        <span className="text-[11.5px] ml-2" style={{ color: 'var(--text-soft)' }}>
          PDF, ZIP, or image, up to 10MB
        </span>
        {uploadError && (
          <div className="text-[12px]" role="alert" style={{ color: 'var(--coral, #FF5A5F)' }}>
            {uploadError}
          </div>
        )}
      </div>
    </Field>
  );
}
