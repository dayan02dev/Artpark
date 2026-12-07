/**
 * Résumé enrichment for the imported People & Culture Lead cohort.
 *
 * Matches résumé files (see match-resumes.ts) to the EXISTING imported candidates, extracts + LLM-parses
 * each résumé (reusing the wizard's `extractText` + `parseResumeText`), and MERGES the parsed work
 * history / education / skills / links into the existing profile IN PLACE — never creating a new
 * candidate. Bumps `profile_version` on exactly the enriched candidates so their AI-evidence cache
 * invalidates (the cache key includes profile_version) and only they get re-scored. Provenance,
 * essays, notificationsOptOut, and role-scoping are preserved verbatim — enrichment does NOT convert an
 * imported applicant into a platform sign-up.
 *
 * Run:  npm run enrich:resumes            (needs OPENROUTER_API_KEY for the parse)
 *   or  IMPORT_RESUMES=/path npm run enrich:resumes
 *   or  ENRICH_DRY_RUN=1 npm run enrich:resumes   (match + parse, report, write nothing)
 */
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { getDb } from '../index.js';
import { nowIso } from '../ids.js';
import { llmClient } from '../../integrations/llm/llm-client.js';
import { extractText, type ResumeKind } from '../../services/resume.service.js';
import { parseResumeText } from '../../integrations/llm/resume-parser.js';
import { matchResumes, type CohortCandidate } from './match-resumes.js';
import type { CandidateProfile } from '@artpark/shared-types';

const RESUMES_DIR = process.env['IMPORT_RESUMES'] ?? '../docs/imports/resumes';
const DRY_RUN = process.env['ENRICH_DRY_RUN'] === '1';
const IMPORT_SOURCE = 'google_form_import';

/** Load the imported cohort as {id,email,name} for matching. */
function loadCohort(db: ReturnType<typeof getDb>): CohortCandidate[] {
  const rows = db
    .prepare(
      `SELECT id, email, profile_json FROM candidates
       WHERE COALESCE(json_extract(profile_json, '$.provenance.source'), '') = ?`,
    )
    .all(IMPORT_SOURCE) as { id: string; email: string | null; profile_json: string }[];
  return rows.map((r) => {
    const p = JSON.parse(r.profile_json) as CandidateProfile;
    return {
      id: r.id,
      email: (r.email ?? '').toLowerCase(),
      name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(),
    };
  });
}

function kindOf(path: string): ResumeKind | null {
  const ext = extname(path).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx' || ext === '.doc') return 'docx';
  return null; // .txt handled inline
}

/** Union two string lists case-insensitively, preserving the first-seen casing/order. */
function unionSkills(a: string[] = [], b: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of [...a, ...b]) {
    const key = s.trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(s.trim());
    }
  }
  return out;
}

interface EnrichResult {
  id: string;
  email: string;
  name: string;
  status: 'enriched' | 'parse_failed' | 'no_text';
  addedWork: number;
  addedEdu: number;
  addedSkills: number;
  newVersion?: number;
}

async function enrichOne(
  db: ReturnType<typeof getDb>,
  match: { file: string; candidateId: string; email: string; name: string },
): Promise<EnrichResult> {
  const base: EnrichResult = {
    id: match.candidateId,
    email: match.email,
    name: match.name,
    status: 'parse_failed',
    addedWork: 0,
    addedEdu: 0,
    addedSkills: 0,
  };

  // Extract text.
  let text = '';
  const kind = kindOf(match.file);
  if (kind === null && extname(match.file).toLowerCase() === '.txt') {
    text = readFileSync(match.file, 'utf8');
  } else if (kind !== null) {
    text = await extractText(readFileSync(match.file), kind);
  }
  if (text.trim().length < 100) return { ...base, status: 'no_text' }; // scanned/empty PDF

  // LLM parse.
  const parsed = await parseResumeText(text, llmClient);
  if (!parsed.ok) return base;

  // Merge into the existing profile.
  const row = db
    .prepare('SELECT profile_json, profile_version FROM candidates WHERE id = ?')
    .get(match.candidateId) as { profile_json: string; profile_version: number | null };
  const profile = JSON.parse(row.profile_json) as CandidateProfile & {
    profileVersion?: number;
    skills?: string[];
    resumeUploaded?: boolean;
  };

  const p = parsed.parsed;
  const resumeWork = p.experience ?? [];
  const resumeEdu = p.education ?? [];
  const resumeSkills = p.skills ?? [];
  const resumeLinks = p.links ?? [];

  // workHistory: the résumé record is richer than the one-line form stub — prefer it when present,
  // otherwise keep whatever was there. (We do NOT concatenate: the stub is a subset of the résumé.)
  const mergedWork = resumeWork.length > 0 ? resumeWork : (profile.workHistory ?? []);
  const mergedEdu = resumeEdu.length > 0 ? resumeEdu : (profile.education ?? []);
  const mergedSkills = unionSkills(profile.skills ?? [], resumeSkills);
  const mergedLinks = unionSkills(profile.projectLinks ?? [], resumeLinks); // same dedup helper works for URLs

  const newVersion = (profile.profileVersion ?? row.profile_version ?? 1) + 1;
  const now = nowIso();

  const enriched: typeof profile = {
    ...profile,
    workHistory: mergedWork,
    education: mergedEdu,
    skills: mergedSkills,
    projectLinks: mergedLinks,
    resumeUploaded: true,
    profileVersion: newVersion,
    updatedAt: now,
    // provenance, essays, environments, ecosystemExposure, notificationsOptOut, etc. flow through the spread.
  };

  const result: EnrichResult = {
    ...base,
    status: 'enriched',
    addedWork: resumeWork.length,
    addedEdu: resumeEdu.length,
    addedSkills: mergedSkills.length - (profile.skills ?? []).length,
    newVersion,
  };

  if (!DRY_RUN) {
    db.prepare(
      `UPDATE candidates SET profile_json = @pj, profile_version = @pv, updated_at = @now WHERE id = @id`,
    ).run({ pj: JSON.stringify(enriched), pv: newVersion, now, id: match.candidateId });
  }
  return result;
}

async function main(): Promise<void> {
  const db = getDb();
  const cohort = loadCohort(db);
  const report = matchResumes(RESUMES_DIR, cohort);
  console.log(
    `[match] ${report.matches.length}/${report.fileCount} files matched · ${report.matches.length}/${report.candidateCount} candidates · ` +
      `${report.candidatesWithoutResume.length} without a résumé${DRY_RUN ? ' · DRY RUN (no writes)' : ''}`,
  );

  if (!llmClient.enabled) {
    console.log('[enrich] no OPENROUTER_API_KEY — cannot parse résumés. Set the key and re-run.');
    return;
  }

  // Parse + merge sequentially (parseResumeText already has its own timeout; the LLM is the bottleneck,
  // and enrichment is a one-shot batch — no need to hammer the provider).
  const results: EnrichResult[] = [];
  for (const m of report.matches) {
    try {
      const r = await enrichOne(db, m);
      results.push(r);
      const flag = r.status === 'enriched' ? '✓' : '✗';
      console.log(
        `  ${flag} ${r.name} <${r.email}> — ${r.status}` +
          (r.status === 'enriched'
            ? ` (work:${r.addedWork} edu:${r.addedEdu} +skills:${r.addedSkills} → v${r.newVersion})`
            : ''),
      );
    } catch (err) {
      console.log(`  ✗ ${m.name} <${m.email}> — error: ${(err as Error).message.slice(0, 80)}`);
      results.push({
        id: m.candidateId,
        email: m.email,
        name: m.name,
        status: 'parse_failed',
        addedWork: 0,
        addedEdu: 0,
        addedSkills: 0,
      });
    }
  }

  const enriched = results.filter((r) => r.status === 'enriched').length;
  const failed = results.filter((r) => r.status !== 'enriched').length;
  console.log(
    `\n[enrich] done — enriched ${enriched}, failed/empty ${failed}, no-résumé ${report.candidatesWithoutResume.length}.` +
      (DRY_RUN
        ? ' (DRY RUN — nothing written)'
        : ' Re-score next: npm run reimport:ai (enriched rows only).'),
  );
}

void main().then(() => process.exit(0));
