/**
 * Applicant importer (B2) — a REPEATABLE, IDEMPOTENT script that turns a Google-Form CSV export into
 * real candidate profiles + applications against a role. Run:
 *
 *   npm run import:applicants -w @artpark/server -- --csv <path> --role <roleId> [--resumes <dir>] [--dry-run]
 *
 * What it does (per the B2 spec):
 *   • Parses the 23-column CSV (headers have trailing spaces + embedded newlines → normalized).
 *   • Normalizes the messy fields via `./normalizers` (CTC units, notice, experience bands, multi-selects).
 *   • Maps each row → a `CandidateProfile` (contact, environments→env dims, HR functions+HRIS→skills,
 *     the 3 essays→AI-evidence material). Optionally parses a matching local résumé if a folder is given.
 *   • IDEMPOTENT by email: an existing imported candidate is UPDATED in place (re-run enriches, e.g. once
 *     résumés arrive), never duplicated. A pre-existing NON-import candidate is left untouched (skipped).
 *   • Records HONEST provenance on the profile (source, lawful basis, platformConsent:false,
 *     notificationsOptOut:true) and stores the raw form row in an `audit_log` `candidate.imported` row.
 *   • Scopes them to this role: `status='live'` (so they rank in the role's Applications tab + are
 *     scorable) but HIDDEN from the general pool + other-role suggested-matches (the service filters on
 *     `provenance.source`). They never receive automated email (the notification bus checks the opt-out).
 *   • Creates ONE application per candidate against the role (idempotent via UNIQUE(candidate,role)).
 *   • Prints a data-quality summary (unparseable CTC, missing résumés, unmapped free text).
 *
 * Scoring is NOT done here — B3 runs the FIT v3 scorer over the created applications. Applications are
 * created with a profile-incomplete placeholder FIT so they exist in the list; B3 fills the real score.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { CandidateProfile, JobFamily } from '@artpark/shared-types';
import { SCORING_VERSION, deriveJobFamilies } from '@artpark/shared-types';
import { getDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { nowIso, newId } from '../ids.js';
import { writeAudit } from '../../audit/audit-log.js';
import {
  normalizeHeader,
  normalizeCtc,
  normalizeNotice,
  normalizeExperience,
  splitMultiSelect,
  normalizeQualification,
} from './normalizers.js';

// ---------------------------------------------------------------------------
// CSV parsing (dependency-free — the CSV has quoted fields with embedded commas/newlines).
// ---------------------------------------------------------------------------

/** Parse CSV text into rows of string cells. Handles quotes, escaped quotes (""), and embedded newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  // Strip a BOM if present.
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  // Trailing cell/row (no final newline).
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0)); // drop blank lines
}

// ---------------------------------------------------------------------------
// Row → profile mapping.
// ---------------------------------------------------------------------------

/** The columns the importer reads, by their normalized header text. */
const COL = {
  timestamp: 'Timestamp',
  name: 'Name',
  email: 'Email',
  phone: 'Phone number',
  location: 'Current Location',
  languages: 'Known Languages',
  linkedin: 'LinkedIn Profile',
  employer: 'Current Employer',
  designation: 'Current Designation',
  experience: 'Total Years Of Experience',
  qualification: 'Highest Qualifications',
  currentCtc: 'Current CTC (₹ LPA)',
  expectedCtc: 'Expected CTC (₹ LPA)',
  notice: 'Notice Period',
  environments: 'Which environments have you worked in?',
  ecosystem: 'Have you worked with any of the following?',
  hrFunctions: 'Which HR functions have you independently led?',
  hris: 'Have you worked with HRIS, payroll systems and HR analytics platforms?',
  essayOkr:
    'Have you ever designed or implemented OKRs, performance frameworks or competency models?',
  essayHiring: 'Have you managed end-to-end hiring for technical or leadership roles?',
  essayWhy: 'In a short essay, tell us why we should',
  resume: 'Resume Upload',
  declaration: 'Final Declaration',
} as const;

/** Match a normalized header to one of our COL keys (prefix match on the essay/why column which is long). */
function headerIndex(headers: string[]): Record<keyof typeof COL, number> {
  const idx = {} as Record<keyof typeof COL, number>;
  for (const key of Object.keys(COL) as (keyof typeof COL)[]) {
    const want = COL[key];
    const found = headers.findIndex((h) => h === want || h.startsWith(want));
    idx[key] = found;
  }
  return idx;
}

/** True when a designation/employer/essay implies HR-domain work (for family inference). */
function inferHrFamily(): JobFamily[] {
  // Every applicant to a People & Culture Lead role is HR-domain; declare the People family so the
  // family_tags dimension isn't hollow (the form has no family field). Kept explicit + role-agnostic:
  // the importer is applicant-agnostic, but this cohort self-selected into an HR role.
  return deriveJobFamilies(['Human Resources']);
}

export interface RowMapResult {
  profile: CandidateProfile & { skills: string[] };
  email: string;
  /** Data-quality notes for the summary. */
  issues: string[];
}

/**
 * Map ONE CSV row (as a header→value record) to a candidate profile + data-quality notes. `resumeText`
 * (when a matching résumé was parsed) is appended to the essays as extra AI-evidence material.
 */
export function rowToProfile(
  get: (key: keyof typeof COL) => string,
  candidateId: string,
  profileVersion: number,
  now: string,
  roleId: string,
  resumeText: string | null,
): RowMapResult {
  const issues: string[] = [];
  const name = get('name').trim();
  const [firstName, ...rest] = name.split(/\s+/);
  const email = get('email').trim().toLowerCase();

  const cur = normalizeCtc(get('currentCtc'));
  const exp = normalizeCtc(get('expectedCtc'));
  if (cur.unparseable) issues.push(`current CTC unparseable: "${cur.raw}"`);
  if (exp.unparseable) issues.push(`expected CTC unparseable: "${exp.raw}"`);

  const notice = normalizeNotice(get('notice'));
  const experience = normalizeExperience(get('experience'));
  if (!experience.matchedBand) issues.push(`experience band unrecognised: "${get('experience')}"`);

  const environments = splitMultiSelect(get('environments'));
  const ecosystemExposure = splitMultiSelect(get('ecosystem')).filter(
    (e) => e.toLowerCase() !== 'none of the above',
  );
  const hrFunctions = splitMultiSelect(get('hrFunctions'));
  const hris = splitMultiSelect(get('hris'));

  // Skills = the HR functions led + the HRIS platforms (both drive the FIT v3 skills dimension).
  const skills = [...new Set([...hrFunctions, ...hris])].filter((s) => s.trim());

  // The three essays are the AI-evidence + signals material for this résumé-less cohort.
  const essays = [
    {
      question: 'OKRs / performance frameworks / competency models experience',
      answer: get('essayOkr'),
    },
    { question: 'End-to-end hiring for technical or leadership roles', answer: get('essayHiring') },
    { question: 'Why we should choose you', answer: get('essayWhy') },
  ].filter((e) => e.answer && e.answer.trim().length > 0);

  // A one-line work-history entry from the current role (the form has no full history) — plus the
  // parsed résumé text if a file was matched, as an extra AI-evidence description.
  const employer = get('employer').trim();
  const designation = get('designation').trim();
  const workHistory =
    employer || designation
      ? [
          {
            title: designation || 'Current role',
            ...(employer ? { company: employer } : {}),
            dates: 'Current',
            ...(resumeText ? { description: resumeText.slice(0, 4000) } : {}),
          },
        ]
      : [];

  const resumeUrl = get('resume').trim();

  const profile: CandidateProfile & { skills: string[] } = {
    id: candidateId,
    status: 'live',
    profileVersion,
    consent: false, // NOT platform consent — see provenance below.
    ...(firstName ? { firstName } : {}),
    ...(rest.length ? { lastName: rest.join(' ') } : {}),
    email,
    ...(get('phone').trim() ? { phone: get('phone').trim() } : {}),
    ...(get('linkedin').trim() ? { linkedin: get('linkedin').trim() } : {}),
    city: get('location').trim() || 'Bengaluru',
    notice: notice.notice,
    searchStatus: 'active',
    workModes: ['on_site', 'hybrid'],
    experience: experience.level,
    qualification: normalizeQualification(get('qualification')),
    jobFamilies: inferHrFamily(),
    subFamilies: ['HR Generalist'],
    ...(exp.lpa !== null ? { expectedCtc: exp.lpa } : {}),
    ...(cur.lpa !== null ? { currentCtc: cur.lpa } : {}),
    skills,
    workHistory,
    environments,
    ecosystemExposure,
    essays,
    resumeUploaded: !!resumeText,
    ...(resumeUrl ? { projectLinks: [resumeUrl] } : {}), // the Drive link so HR can click through
    tagline:
      designation && employer ? `${designation} at ${employer}` : designation || 'HR professional',
    cultureTags: [],
    provenance: {
      source: 'google_form_import',
      importedAt: now,
      importRole: roleId,
      lawfulBasis: 'submitted_application_for_this_role',
      platformConsent: false,
      consentNote:
        'Applied via Google Form for the People & Culture Lead role; attested accuracy only. No platform consent captured.',
      notificationsOptOut: true,
    },
    createdAt: now,
    updatedAt: now,
  };

  if (essays.length === 0) issues.push('no essay answers (AI-evidence material is thin)');
  if (!resumeText) issues.push('no résumé file matched (essays carry the AI evidence)');

  return { profile, email, issues };
}

// ---------------------------------------------------------------------------
// Résumé folder matching (optional).
// ---------------------------------------------------------------------------

/** Find a résumé file in `dir` whose filename contains the candidate's name or the email local-part. */
export function findResumeFile(dir: string, name: string, email: string): string | null {
  if (!dir || !existsSync(dir)) return null;
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  const nameParts = name
    .toLowerCase()
    .split(/\s+/)
    .filter((p) => p.length >= 3);
  const files = readdirSync(dir).filter((f) =>
    ['.pdf', '.docx', '.doc', '.txt'].includes(extname(f).toLowerCase()),
  );
  const match = files.find((f) => {
    const base = basename(f, extname(f)).toLowerCase();
    return (local && base.includes(local)) || nameParts.some((p) => base.includes(p));
  });
  return match ? join(dir, match) : null;
}

// ---------------------------------------------------------------------------
// The import run.
// ---------------------------------------------------------------------------

export interface ImportSummary {
  total: number;
  created: number;
  updated: number;
  skippedNonImport: number;
  applicationsCreated: number;
  issues: { email: string; name: string; notes: string[] }[];
  unparseableCtc: number;
  missingResumes: number;
}

/**
 * Run the import against an open DB. Idempotent. Returns a summary. `dryRun` parses + maps but writes
 * nothing (for a preview). `resumesDir` is optional — matched résumés enrich the profile's evidence.
 */
export function runImport(
  db: Db,
  opts: { csvPath: string; roleId: string; resumesDir?: string | null; dryRun?: boolean },
): ImportSummary {
  const now = nowIso();
  const text = readFileSync(opts.csvPath, 'utf8');
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('CSV has no data rows');

  const headers = rows[0]!.map(normalizeHeader);
  const idx = headerIndex(headers);
  const missingCols = (Object.keys(idx) as (keyof typeof COL)[]).filter((k) => idx[k] < 0);
  if (missingCols.length) {
    // Non-fatal for optional columns, but warn loudly for the essentials.
    const essential = missingCols.filter((k) => ['name', 'email'].includes(k));
    if (essential.length) throw new Error(`CSV missing essential columns: ${essential.join(', ')}`);
  }

  // The role must exist + be live (we attach live applications to it).
  const role = db.prepare(`SELECT id, status FROM roles WHERE id = ?`).get(opts.roleId) as
    { id: string; status: string } | undefined;
  if (!role) throw new Error(`Role ${opts.roleId} not found — seed it first (B1)`);

  const summary: ImportSummary = {
    total: 0,
    created: 0,
    updated: 0,
    skippedNonImport: 0,
    applicationsCreated: 0,
    issues: [],
    unparseableCtc: 0,
    missingResumes: 0,
  };

  const findByEmail = db.prepare(`SELECT * FROM candidates WHERE email = ?`);
  const findApp = db.prepare(`SELECT id FROM applications WHERE candidate_id = ? AND role_id = ?`);

  for (const raw of rows.slice(1)) {
    summary.total += 1;
    const get = (key: keyof typeof COL): string => {
      const i = idx[key];
      return i >= 0 && i < raw.length ? (raw[i] ?? '') : '';
    };
    const email = get('email').trim().toLowerCase();
    const name = get('name').trim();
    if (!email) {
      summary.issues.push({ email: '(blank)', name, notes: ['no email — row skipped'] });
      continue;
    }

    const existing = findByEmail.get(email) as
      { id: string; profile_json: string; profile_version: number | null } | undefined;

    // Idempotency: a pre-existing NON-import candidate is never overwritten by the import.
    if (existing) {
      const prof = JSON.parse(existing.profile_json) as CandidateProfile;
      if (prof.provenance?.source !== 'google_form_import') {
        summary.skippedNonImport += 1;
        summary.issues.push({
          email,
          name,
          notes: ['email exists as a non-import candidate — skipped'],
        });
        continue;
      }
    }

    const candidateId = existing?.id ?? newId('c_imp');
    const profileVersion = (existing?.profile_version ?? 0) + 1; // bump on re-import (enrichment)

    const resumeFile = opts.resumesDir ? findResumeFile(opts.resumesDir, name, email) : null;
    const resumeText = resumeFile ? readResumeTextSafe(resumeFile) : null;

    const { profile, issues } = rowToProfile(
      get,
      candidateId,
      profileVersion,
      now,
      opts.roleId,
      resumeText,
    );
    if (issues.some((i) => i.includes('CTC unparseable'))) summary.unparseableCtc += 1;
    if (!resumeText) summary.missingResumes += 1;
    if (issues.length) summary.issues.push({ email, name, notes: issues });

    if (opts.dryRun) continue;

    const jobFamiliesJson = JSON.stringify(profile.jobFamilies ?? []);
    if (existing) {
      db.prepare(
        `UPDATE candidates SET status='live', consent=0, search_status='active',
           profile_version=@pv, profile_json=@pj, job_families_json=@jf, updated_at=@now WHERE id=@id`,
      ).run({
        id: candidateId,
        pv: profileVersion,
        pj: JSON.stringify(profile),
        jf: jobFamiliesJson,
        now,
      });
      summary.updated += 1;
    } else {
      db.prepare(
        `INSERT INTO candidates
           (id, email, status, consent, search_status, profile_version, profile_json,
            job_families_json, hide_from_json, created_at, updated_at)
         VALUES (@id, @email, 'live', 0, 'active', @pv, @pj, @jf, '[]', @now, @now)`,
      ).run({
        id: candidateId,
        email,
        pv: profileVersion,
        pj: JSON.stringify(profile),
        jf: jobFamiliesJson,
        now,
      });
      summary.created += 1;
    }

    // Provenance / raw-row audit (the honest record of HOW this data arrived).
    const rawRow = Object.fromEntries(headers.map((h, i) => [h, raw[i] ?? '']));
    writeAudit(db, {
      actorId: null,
      persona: null,
      action: 'candidate.imported',
      entityType: 'candidate',
      entityId: candidateId,
      payload: { source: 'google_form_import', role: opts.roleId, email, rawRow },
    });

    // ONE application per (candidate, role). Idempotent — skip if it already exists. A profile-incomplete
    // placeholder FIT so the row exists; B3 replaces it with the real v3 score.
    const hasApp = findApp.get(candidateId, opts.roleId) as { id: string } | undefined;
    if (!hasApp) {
      const placeholderFit = {
        score: 0,
        matched: false,
        version: SCORING_VERSION,
        breakdown: [],
        topReasons: ['Imported — pending FIT scoring.'],
        profileIncomplete: false,
      };
      db.prepare(
        `INSERT INTO applications
           (id, role_id, candidate_id, status, stage, why_message, profile_snapshot_json,
            fit_breakdown_json, fit_score, scoring_version, scoring_status, created_at, updated_at)
         VALUES (@id, @role_id, @cid, 'new', 'applied', NULL, @snap, @fit, 0, @ver, 'provisional', @now, @now)`,
      ).run({
        id: newId('app_imp'),
        role_id: opts.roleId,
        cid: candidateId,
        snap: JSON.stringify(profile),
        fit: JSON.stringify(placeholderFit),
        ver: SCORING_VERSION,
        now,
      });
      summary.applicationsCreated += 1;
    }
  }

  return summary;
}

/** Read a résumé file to text. PDF/DOCX parsing needs a lib; for now .txt is read directly and other
 *  formats are noted as "present but unparsed" (the essays carry the evidence). Never throws. */
function readResumeTextSafe(path: string): string | null {
  try {
    if (extname(path).toLowerCase() === '.txt') return readFileSync(path, 'utf8');
    // PDF/DOCX: parsing is out of scope for this cohort (no résumés uploaded). Flag presence only.
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// CLI entrypoint.
// ---------------------------------------------------------------------------

interface CliArgs {
  csv?: string | undefined;
  role?: string | undefined;
  resumes?: string | undefined;
  dryRun: boolean;
}
function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--csv') out.csv = argv[i + 1];
    else if (a === '--role') out.role = argv[i + 1];
    else if (a === '--resumes') out.resumes = argv[i + 1];
    else if (a === '--dry-run') out.dryRun = true;
  }
  return out;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!args.csv || !args.role) {
    console.error(
      'Usage: npm run import:applicants -w @artpark/server -- --csv <path> --role <roleId> [--resumes <dir>] [--dry-run]',
    );
    process.exit(1);
  }
  const db = getDb();
  runMigrations(db);
  const summary = runImport(db, {
    csvPath: args.csv,
    roleId: args.role,
    resumesDir: args.resumes ?? null,
    dryRun: args.dryRun,
  });

  console.log('\n=== IMPORT SUMMARY ===');
  console.log(`rows:                 ${summary.total}`);
  console.log(`candidates created:   ${summary.created}`);
  console.log(`candidates updated:   ${summary.updated}`);
  console.log(`skipped (non-import): ${summary.skippedNonImport}`);
  console.log(`applications created: ${summary.applicationsCreated}`);
  console.log(`unparseable CTC:      ${summary.unparseableCtc}`);
  console.log(`missing résumés:      ${summary.missingResumes}`);
  if (summary.issues.length) {
    console.log('\n=== DATA-QUALITY NOTES ===');
    for (const it of summary.issues)
      console.log(`  • ${it.name || it.email}: ${it.notes.join('; ')}`);
  }
  console.log(args.dryRun ? '\n(dry run — nothing written)\n' : '\nDone.\n');
}

// Run only when invoked directly (not when imported by a test).
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
