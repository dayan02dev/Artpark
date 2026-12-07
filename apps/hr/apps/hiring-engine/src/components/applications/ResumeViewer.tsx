/**
 * Inline résumé viewer + download, shared by the ApplicationCard "Review résumé" action and the
 * CandidateModal's profile section. Drives off the résumé ENDPOINT (not the frozen profileSnapshot,
 * which predates the cohort backfill): a 404 means "no résumé on record". PDFs preview in an <iframe>;
 * DOC/DOCX can't render inline in a browser, so those offer a download instead of a blank frame.
 */
import { I_FileText, I_External } from '../../ui/index.js';
import { useResume } from '../../hooks/useResume.js';

interface ResumeViewerProps {
  candidateId: string;
  /** Preview height in px (the modal has more room than a card). */
  height?: number;
}

export function ResumeViewer({ candidateId, height = 560 }: ResumeViewerProps) {
  const { loading, error, notFound, objectUrl, isPdf, textContent, filename, download } = useResume(
    candidateId,
    true,
  );

  if (notFound) {
    return (
      <div className="text-[12.5px] py-4" style={{ color: 'var(--text-soft)' }}>
        No résumé file on record for this candidate.
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--text)' }}>
          <I_FileText size={14} style={{ color: 'var(--text-soft)' }} />
          <span className="font-semibold">{loading ? 'Résumé' : filename}</span>
        </div>
        {objectUrl && (
          <button
            type="button"
            onClick={download}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold text-white"
            style={{ background: 'var(--art-blue)' }}
          >
            <I_External size={13} /> Download
          </button>
        )}
      </div>
      {loading && (
        <div className="text-[12.5px] py-8 text-center" style={{ color: 'var(--text-soft)' }}>
          Loading résumé…
        </div>
      )}
      {error && (
        <div className="text-[12.5px] py-4" style={{ color: 'var(--coral, #FF5A5F)' }}>
          {error}
        </div>
      )}
      {objectUrl && !error && isPdf && (
        <iframe
          src={objectUrl}
          title={`Résumé — ${filename}`}
          className="w-full rounded-md border"
          style={{ height, borderColor: 'var(--border)' }}
        />
      )}
      {/* Word (DOCX) can't render as a blob in an <iframe>, so show the server-extracted text inline. */}
      {objectUrl && !error && !isPdf && textContent && (
        <div>
          <div className="text-[11px] mb-1.5" style={{ color: 'var(--text-soft)' }}>
            Word document — text preview (download for the formatted original).
          </div>
          <pre
            className="w-full rounded-md border p-4 text-[12.5px] whitespace-pre-wrap break-words overflow-auto"
            style={{
              height,
              borderColor: 'var(--border)',
              background: 'white',
              color: 'var(--text)',
              fontFamily: 'inherit',
            }}
          >
            {textContent.trim()}
          </pre>
        </div>
      )}
      {/* DOCX whose text extraction failed / is still loading → fall back to the download note. */}
      {objectUrl && !error && !isPdf && !textContent && (
        <div
          className="rounded-md border p-6 text-center text-[12.5px]"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--bg-soft)',
            color: 'var(--text-muted)',
          }}
        >
          This résumé is a Word document.
          <button
            type="button"
            onClick={download}
            className="ml-1 font-semibold underline"
            style={{ color: 'var(--art-blue)' }}
          >
            Download to view
          </button>
          .
        </div>
      )}
    </div>
  );
}
