/**
 * LinkedIn import panel (PRE.4) — the feasible, non-scraping way to import a LinkedIn profile:
 *   (a) upload your LinkedIn PDF export (parses through the SAME pipeline as a résumé), with a one-line
 *       helper on where to find "Save to PDF" on LinkedIn;
 *   (b) paste your profile text → POST /candidates/me/resume/parse-text → same LLM parse.
 * A pasted profile URL is accepted and STORED as the candidate's `linkedin` field, and the user is
 * guided to option (a)/(b) for the actual details — we do NOT scrape linkedin.com (blocked + brittle).
 *
 * INVARIANT #4: any parse only pre-fills the editable confirm screen; nothing is saved until Continue.
 */
import { useState } from 'react';
import type { ParsedResumeResult } from '@artpark/shared-types';
import { useParseResumeText } from '../../../lib/candidateQueries';
import { ResumeUploadPanel } from './ResumeUploadPanel';

const LINKEDIN_URL_RE = /^https?:\/\/([\w-]+\.)?linkedin\.com\//i;

export function LinkedInPanel({
  currentUrl,
  onSaveUrl,
  onParsed,
}: {
  currentUrl: string;
  onSaveUrl: (url: string) => void;
  onParsed: (result: ParsedResumeResult) => void;
}): JSX.Element {
  const [url, setUrl] = useState(currentUrl);
  const [urlNote, setUrlNote] = useState<string | null>(null);
  const [text, setText] = useState('');
  const parseText = useParseResumeText();

  const saveUrl = (): void => {
    const v = url.trim();
    if (!v) return;
    if (!LINKEDIN_URL_RE.test(v)) {
      setUrlNote('That doesn’t look like a linkedin.com URL, but we’ll keep it on your profile.');
    } else {
      setUrlNote('Saved to your profile. Now add your details via PDF or paste below.');
    }
    onSaveUrl(v);
  };

  const runTextParse = (): void => {
    const t = text.trim();
    if (t.length < 30) return;
    parseText.mutate(t, { onSuccess: (result) => onParsed(result) });
  };

  return (
    <div className="space-y-6">
      {/* (a) PDF export → same parse pipeline */}
      <div>
        <div className="font-semibold text-[14px] mb-1" style={{ color: 'var(--text)' }}>
          Option 1 — upload your LinkedIn PDF
        </div>
        <div className="text-[12.5px] mb-3" style={{ color: 'var(--text-muted)' }}>
          On LinkedIn: open your profile → <strong>More</strong> → <strong>Save to PDF</strong>,
          then upload it here. We parse it just like a résumé.
        </div>
        <ResumeUploadPanel onParsed={onParsed} />
      </div>

      {/* (b) paste text → parse-text */}
      <div>
        <div className="font-semibold text-[14px] mb-1" style={{ color: 'var(--text)' }}>
          Option 2 — paste your profile text
        </div>
        <div className="text-[12.5px] mb-2" style={{ color: 'var(--text-muted)' }}>
          Copy your About / Experience sections from LinkedIn and paste them below.
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          aria-label="Paste your LinkedIn profile text"
          placeholder="Paste your LinkedIn About and Experience here…"
          className="w-full rounded-md border p-3 text-[13px]"
          style={{ borderColor: 'var(--border-strong)' }}
        />
        <div className="flex items-center gap-3 mt-2">
          <button
            type="button"
            onClick={runTextParse}
            disabled={text.trim().length < 30 || parseText.isPending}
            className="btn btn-primary btn-sm"
          >
            {parseText.isPending ? 'Parsing…' : 'Parse pasted text'}
          </button>
          {text.trim().length > 0 && text.trim().length < 30 && (
            <span className="text-[12px]" style={{ color: 'var(--text-soft)' }}>
              Add a little more text to parse.
            </span>
          )}
        </div>
        {parseText.error && (
          <div
            className="mt-2 text-[12.5px] px-3 py-2 rounded-md"
            role="alert"
            style={{
              background: 'var(--tone-red-bg, #fff0f0)',
              color: 'var(--tone-red-text, #d23b40)',
            }}
          >
            {parseText.error.message}
          </div>
        )}
      </div>

      {/* URL: stored, not scraped */}
      <div>
        <div className="font-semibold text-[14px] mb-1" style={{ color: 'var(--text)' }}>
          Your LinkedIn URL (optional)
        </div>
        <div className="text-[12.5px] mb-2" style={{ color: 'var(--text-muted)' }}>
          We save this to your profile — we don&rsquo;t read your profile from it. Use Option 1 or 2
          for the details.
        </div>
        <div className="flex gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Your LinkedIn profile URL"
            placeholder="https://www.linkedin.com/in/you"
            className="w-full rounded-md border p-2.5 text-[13px]"
            style={{ borderColor: 'var(--border-strong)' }}
          />
          <button type="button" onClick={saveUrl} className="btn btn-ghost btn-sm shrink-0">
            Save
          </button>
        </div>
        {urlNote && (
          <div className="mt-2 text-[12px]" style={{ color: 'var(--text-muted)' }} role="status">
            {urlNote}
          </div>
        )}
      </div>
    </div>
  );
}
