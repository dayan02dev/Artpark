/**
 * Resume upload panel (PRE.3) — a REAL file input that POSTs the chosen PDF/DOCX to
 * /candidates/me/resume/parse and hands the structured result up to the confirm screen. Client-side
 * validation (type + ≤5MB) gives instant feedback before the request; the server re-validates (415/413).
 * Nothing is saved here — the parse only pre-fills the editable confirm screen (invariant #4).
 */
import { useRef, useState } from 'react';
import type { ParsedResumeResult } from '@artpark/shared-types';
import { I_Upload } from '../../icons';
import { useParseResumeFile } from '../../../lib/candidateQueries';

const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_BYTES = 5 * 1024 * 1024;

function isSupported(file: File): boolean {
  return /\.(pdf|docx)$/i.test(file.name);
}

export function ResumeUploadPanel({
  onParsed,
}: {
  onParsed: (result: ParsedResumeResult) => void;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const parse = useParseResumeFile();
  const [localError, setLocalError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  const handleFile = (file: File): void => {
    setLocalError(null);
    if (!isSupported(file)) {
      setLocalError('Please choose a PDF or DOCX file.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setLocalError('That file is over 5MB. Please choose a smaller file.');
      return;
    }
    setFileName(file.name);
    parse.mutate(file, { onSuccess: (result) => onParsed(result) });
  };

  const busy = parse.isPending;
  const serverError = parse.error?.message ?? null;

  return (
    <div>
      <div
        className="p-8 border-2 border-dashed rounded-xl text-center"
        style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-soft)' }}
      >
        <I_Upload size={32} className="mx-auto mb-3" style={{ color: 'var(--art-blue)' }} />
        <div className="font-semibold mb-1" style={{ color: 'var(--text)' }}>
          {busy ? 'Reading your resume…' : fileName ? fileName : 'Choose your resume'}
        </div>
        <div className="text-[13px] mb-4" style={{ color: 'var(--text-muted)' }}>
          PDF or DOCX, up to 5MB. We&rsquo;ll show you everything before saving.
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label="Upload your resume (PDF or DOCX)"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="btn btn-primary btn-sm"
        >
          {busy ? 'Parsing…' : 'Choose file'}
        </button>
      </div>
      {(localError || serverError) && (
        <div
          className="mt-3 text-[12.5px] px-3 py-2 rounded-md"
          role="alert"
          style={{
            background: 'var(--tone-red-bg, #fff0f0)',
            color: 'var(--tone-red-text, #d23b40)',
          }}
        >
          {localError ?? serverError}
        </div>
      )}
    </div>
  );
}
