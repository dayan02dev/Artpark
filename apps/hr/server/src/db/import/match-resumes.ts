/**
 * Match résumé files in a folder to the imported People & Culture Lead cohort — the matching half of
 * résumé enrichment, isolated so it can be dry-run/reported before any mutation.
 *
 * The files follow Google Drive's export convention `<original filename> - <Applicant Name>.<ext>`, so the
 * primary key is the ` - <Name>` suffix, matched (normalized: lowercase, diacritics stripped, punctuation
 * collapsed) against candidate names, then by shared name tokens + email local-part. A handful of files
 * whose Google suffix name is wrong or ambiguous (duplicate first names, a mis-typed suffix) are resolved
 * by an EMAIL-KEYED override map — email is the unambiguous identity, verified against résumé content.
 */
import { readdirSync } from 'node:fs';
import { extname, basename, join } from 'node:path';

export interface CohortCandidate {
  id: string;
  email: string;
  name: string;
}

export interface ResumeMatch {
  file: string; // absolute path
  fileName: string;
  candidateId: string;
  email: string;
  name: string;
  method: 'exact-name' | 'partial-name' | 'email-token' | 'override';
}

export interface MatchReport {
  matches: ResumeMatch[];
  unmatchedFiles: { fileName: string; reason: string }[];
  candidatesWithoutResume: CohortCandidate[];
  fileCount: number;
  candidateCount: number;
}

const RESUME_EXTS = ['.pdf', '.docx', '.doc', '.txt'];

/**
 * EMAIL → résumé-filename-substring overrides for files the fuzzy match can't resolve safely (wrong or
 * ambiguous Google suffix name). Each was confirmed by reading the résumé content. Keep this tiny and
 * explicit — it is safer to hand-verify 4 files than to loosen the fuzzy matcher and risk a WRONG
 * attachment (someone else's résumé on a candidate).
 */
// The real email → résumé overrides (candidate PII) live only in the private
// olodmuri1212/ARTPARK_HR repo; this one-off import already ran in production.
const EMAIL_OVERRIDES: Readonly<Record<string, string>> = {};

export function norm(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip diacritics
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameTokens(s: string): Set<string> {
  return new Set(
    norm(s)
      .split(' ')
      .filter((t) => t.length >= 3),
  );
}

/** The Google ` - <Name>` suffix, or the whole stem if there's no ` - `. */
function suffixName(fileName: string): string {
  const stem = basename(fileName, extname(fileName));
  const i = stem.lastIndexOf(' - ');
  return i >= 0 ? stem.slice(i + 3).trim() : stem;
}

/**
 * Match every résumé file in `dir` to a cohort candidate. Deterministic and side-effect-free — call this
 * to REPORT before enriching. Each candidate is matched at most once (first file wins; a Google `(1)`
 * duplicate of the same person is silently deduped).
 */
export function matchResumes(dir: string, candidates: CohortCandidate[]): MatchReport {
  const files = readdirSync(dir).filter((f) => RESUME_EXTS.includes(extname(f).toLowerCase()));
  const matches: ResumeMatch[] = [];
  const unmatchedFiles: { fileName: string; reason: string }[] = [];
  const usedCandidate = new Set<string>();

  for (const fileName of files) {
    const stem = norm(basename(fileName, extname(fileName)));
    const sfx = norm(suffixName(fileName));
    const sfxTok = new Set([...nameTokens(suffixName(fileName))]);

    // 0) Email override — the strongest, hand-verified signal.
    let cand: CohortCandidate | undefined;
    let method: ResumeMatch['method'] = 'override';
    for (const [email, needle] of Object.entries(EMAIL_OVERRIDES)) {
      if (fileName.includes(needle)) {
        cand = candidates.find((c) => c.email === email);
        if (cand) break;
      }
    }

    // 1) Exact normalized name.
    if (!cand) {
      const hits = candidates.filter((c) => norm(c.name) === sfx);
      if (hits.length === 1) {
        cand = hits[0];
        method = 'exact-name';
      }
    }
    // 2) Containment either way.
    if (!cand) {
      const hits = candidates.filter((c) => {
        const cn = norm(c.name);
        return cn.length > 0 && (sfx.includes(cn) || cn.includes(sfx));
      });
      if (hits.length === 1) {
        cand = hits[0];
        method = 'partial-name';
      }
    }
    // 3) Shared name token or email local-part appearing in the filename stem.
    if (!cand) {
      const hits = candidates.filter((c) => {
        const shared = [...nameTokens(c.name)].filter((t) => sfxTok.has(t)).length;
        const ek = norm(c.email.split('@')[0] ?? '').replace(/[0-9 ]/g, '');
        return shared >= 1 || (ek.length >= 5 && stem.replace(/[0-9 ]/g, '').includes(ek));
      });
      if (hits.length === 1) {
        cand = hits[0];
        method = 'email-token';
      } else if (hits.length > 1) {
        unmatchedFiles.push({
          fileName,
          reason: `ambiguous: ${hits.map((h) => h.name).join(' | ')}`,
        });
        continue;
      }
    }

    if (!cand) {
      unmatchedFiles.push({ fileName, reason: 'no candidate matched' });
      continue;
    }
    if (usedCandidate.has(cand.id)) continue; // duplicate file for a candidate already matched — dedupe
    usedCandidate.add(cand.id);
    matches.push({
      file: join(dir, fileName),
      fileName,
      candidateId: cand.id,
      email: cand.email,
      name: cand.name,
      method,
    });
  }

  const candidatesWithoutResume = candidates.filter((c) => !usedCandidate.has(c.id));
  return {
    matches,
    unmatchedFiles,
    candidatesWithoutResume,
    fileCount: files.length,
    candidateCount: candidates.length,
  };
}
