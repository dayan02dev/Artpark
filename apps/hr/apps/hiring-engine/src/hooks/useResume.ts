/**
 * Fetch a candidate's résumé bytes as an authenticated blob (the résumé endpoint requires a Bearer
 * token, so a plain <a href> can't reach it — a JS-token fetch → object URL is the correct path). The
 * blob URL powers an inline <iframe> preview; `download()` triggers a Save with the original filename.
 *
 * The card CANNOT rely on the application's immutable profileSnapshot to know a résumé exists — the
 * snapshot is frozen at apply time and predates the cohort backfill. So this hook drives off the
 * ENDPOINT: it always fetches when enabled, and a 404 means "no résumé on record" (`notFound`), which
 * the caller renders as an honest empty state. The object URL is revoked on unmount to avoid leaks.
 */
import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL, getAuthToken } from '../lib/apiClient.js';

interface UseResumeResult {
  loading: boolean;
  error: string | null;
  /** True when the endpoint returned 404 — the candidate has no résumé on file. */
  notFound: boolean;
  /** Object URL for inline preview (null until loaded). */
  objectUrl: string | null;
  /** True when the file is a PDF (renders inline in an iframe); false for DOC/DOCX. */
  isPdf: boolean;
  /** Extracted plain text of a non-PDF résumé (DOCX) for inline preview; null until/unless fetched. */
  textContent: string | null;
  /** Original filename for display + download (from Content-Disposition, else a default). */
  filename: string;
  /** Force a browser download of the résumé. */
  download: () => void;
}

/** Build an absolute résumé URL against the API origin from the candidate id. */
function resumeUrl(candidateId: string, opts: { download?: boolean; text?: boolean } = {}): string {
  const base = new URL(API_BASE_URL);
  const url = new URL(`${base.pathname.replace(/\/$/, '')}/candidates/${candidateId}/resume`, base);
  if (opts.download) url.searchParams.set('download', '1');
  if (opts.text) url.searchParams.set('as', 'text');
  return url.toString();
}

/** Pull the filename out of a `Content-Disposition: inline; filename="..."` header. */
function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const m = /filename="?([^"]+)"?/.exec(header);
  return m?.[1] ?? null;
}

/**
 * Load the résumé for `candidateId` when `enabled` (the "Review résumé" section is expanded). Fetches
 * unconditionally from the endpoint — a 404 sets `notFound` (honest empty state), any other non-2xx
 * sets `error`.
 */
export function useResume(candidateId: string, enabled: boolean): UseResumeResult {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(true);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [filename, setFilename] = useState('resume');
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || objectUrl || notFound) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(resumeUrl(candidateId), {
      headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
    })
      .then(async (res) => {
        if (res.status === 404) {
          if (!cancelled) setNotFound(true);
          return;
        }
        if (!res.ok) throw new Error(`Could not load résumé (${res.status})`);
        const name = filenameFromDisposition(res.headers.get('Content-Disposition'));
        if (name && !cancelled) setFilename(name);
        const ct = res.headers.get('Content-Type') ?? '';
        const pdf = ct.includes('pdf');
        if (!cancelled) setIsPdf(pdf);
        const blob = await res.blob();
        if (cancelled) return;
        const u = URL.createObjectURL(blob);
        urlRef.current = u;
        setObjectUrl(u);
        // For a NON-PDF (DOCX) the browser can't render the blob inline — fetch the server-extracted
        // plain text so HR can read the résumé without downloading it.
        if (!pdf) {
          const t = await fetch(resumeUrl(candidateId, { text: true }), {
            headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
          });
          if (!cancelled && t.ok) setTextContent(await t.text());
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load résumé');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, candidateId, objectUrl, notFound]);

  // Revoke the object URL on unmount to avoid leaking blobs.
  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const download = (): void => {
    fetch(resumeUrl(candidateId, { download: true }), {
      headers: { Authorization: `Bearer ${getAuthToken() ?? ''}` },
    })
      .then((res) => res.blob())
      .then((blob) => {
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(u);
      })
      .catch(() => setError('Download failed'));
  };

  return { loading, error, notFound, objectUrl, isPdf, textContent, filename, download };
}
