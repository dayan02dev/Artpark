/**
 * Project Coordinator & Administration importer — the Project-Coordinator variant of the
 * Google-Form applicant importer (import-applicants.ts). The PC form has a DIFFERENT, leaner column
 * set than the People & Culture Lead form (no LinkedIn / designation / qualification / notice; a
 * numeric experience field; three yes/no competency flags; CTC entered in RUPEES not LPA), so this
 * module carries a PC-specific column map + row→profile mapping. Everything else — idempotent
 * upsert-by-email, provenance (google_form_import, platformConsent:false, notificationsOptOut:true),
 * the per-candidate application, the raw-row audit — mirrors the production importer exactly.
 *
 * It consumes the SAME in-memory row shape (header→value via `get`) that `runImport` uses, and writes
 * the same tables, so the shared résumé-file backfill + résumé-enrichment + FIT v3 scoring all work
 * unchanged against this cohort (they key off `provenance.source = 'google_form_import'`).
 */
import { readFileSync } from 'node:fs';
import type { CandidateProfile, JobFamily } from '@artpark/shared-types';
import { SCORING_VERSION, isJobFamily } from '@artpark/shared-types';
import type { Db } from '../index.js';
import { nowIso, newId } from '../ids.js';
import { writeAudit } from '../../audit/audit-log.js';
import { parseCsv, findResumeFile } from './import-applicants.js';
import { normalizeHeader, normalizeNotice } from './normalizers.js';

// ---------------------------------------------------------------------------
// PC form column map (normalized header → key). Headers carry stray leading/trailing spaces in the
// export; `normalizeHeader` collapses whitespace, and we match on a prefix so minor drift is tolerated.
// ---------------------------------------------------------------------------
const COL = {
  timestamp: 'Timestamp',
  name: 'Full Name',
  email: 'Email Address',
  phone: 'Phone Number',
  location: 'Current Location',
  experience: 'Total years of experience in Administration',
  vendorAgreements: 'Have you handled vendor agreements, NDAs, or MOUs before?',
  travelBooking: 'Have you coordinated travel & accommodation bookings before?',
  projectCoord: 'Have you supported project coordination',
  relevantExp: 'Briefly describe your relevant experience',
  msOffice: 'Proficiency in MS Office',
  financeDocs: 'Familiarity with SOE/UC or finance documentation',
  currentCtc: 'Current CTC',
  expectedCtc: 'Expected CTC',
  resume: 'Upload Resume',
} as const;

function headerIndex(headers: string[]): Record<keyof typeof COL, number> {
  const idx = {} as Record<keyof typeof COL, number>;
  for (const key of Object.keys(COL) as (keyof typeof COL)[]) {
    const want = COL[key];
    idx[key] = headers.findIndex((h) => h === want || h.startsWith(want));
  }
  return idx;
}

// ---------------------------------------------------------------------------
// PC-specific field normalizers.
// ---------------------------------------------------------------------------

/** Candidate experience level (contract ExperienceLevel) from a numeric "years" cell. */
function pcExperience(raw: string): {
  level: NonNullable<CandidateProfile['experience']>;
  matched: boolean;
} {
  const n = Number(String(raw).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || raw.trim() === '') return { level: '2-3', matched: false };
  if (n < 2) return { level: '0-1', matched: true };
  if (n < 4) return { level: '2-3', matched: true };
  if (n < 7) return { level: '4-6', matched: true };
  if (n <= 10) return { level: '7-10', matched: true };
  return { level: '10+', matched: true };
}

/**
 * CTC → LPA (lakhs). The PC form captures CTC mostly in ANNUAL RUPEES (e.g. "75000", "8,00,000",
 * "450000") but applicants also enter LPA ("6 LPA"), lakhs ("12 lakhs"), ranges ("3,50,000 to
 * 4,00,000") and monthly figures ("22000"). Per the import decision we treat plain rupee figures as
 * annual and ÷100000, but we also detect the common wordings so a few obvious LPA/monthly entries
 * aren't mis-scaled (Expected CTC drives the salary FIT dimension). Heuristic, best-effort, logged:
 *   • explicit "lpa"/"lakh"/"lac" wording → the number IS lakhs (= LPA).
 *   • a range ("a to b", "a-b") → take the LOWER number (conservative).
 *   • plain number ≥ 100000 → annual rupees ÷100000.
 *   • plain number 10000–99999 → likely MONTHLY rupees → ×12 ÷100000 (flagged).
 *   • plain number < 100 → already LPA (flagged).
 *   • "0"/blank/text-only → unknown (null → neutral salary dimension).
 */
function pcCtcToLpa(raw: string): { lpa: number | null; note: string | null } {
  const s = String(raw).trim();
  const lower = s.toLowerCase();
  if (s === '' || s === '0' || s === '0.0' || /^(na|n\/a|nil|-)$/i.test(s)) {
    return { lpa: null, note: null };
  }
  const saysLakh = /lpa|lakh|lac/.test(lower);
  // Pull numbers (handles "3,50,000", "6.5", "22000.0"); a range → use the lower one.
  const nums =
    s
      .replace(/,/g, '')
      .match(/\d+(?:\.\d+)?/g)
      ?.map(Number)
      .filter((x) => x > 0) ?? [];
  if (nums.length === 0) return { lpa: null, note: `unparseable CTC "${raw}"` };
  const n = Math.min(...nums);
  if (saysLakh) return { lpa: Math.round(n * 10) / 10, note: null }; // already lakhs = LPA
  if (n < 100) return { lpa: Math.round(n * 10) / 10, note: `CTC "${raw}" read as LPA` };
  if (n < 100000) {
    // 10k–99k looks like a monthly figure; <10k is ambiguous but treat as monthly too (best-effort).
    const lpa = Math.round(((n * 12) / 100000) * 10) / 10;
    return { lpa, note: `CTC "${raw}" read as MONTHLY (→ ${lpa} LPA; verify)` };
  }
  const lpa = Math.round((n / 100000) * 10) / 10;
  return { lpa, note: null };
}

/**
 * Recover a phone number from the messy cell. The xlsx stores phones as FLOATS, so they arrive in
 * scientific notation ("9.432322007E9") or with a trailing ".0". Expand the exponent back to digits
 * and keep only the digit run (dropping a leading country code's "+"/spaces is fine for display).
 */
function pcPhone(raw: string): string {
  const s = String(raw).trim();
  if (s === '') return '';
  const sci = /^(\d+(?:\.\d+)?)[eE]\+?(\d+)$/.exec(s);
  if (sci) {
    const num = Number(s);
    if (Number.isFinite(num)) return String(Math.round(num)); // 9.432322007E9 → "9432322007"
  }
  // Plain "9876543210.0" or "+91 98765 43210" → keep digits (+ a possible leading country code).
  const digits = s.replace(/[^\d]/g, '');
  return digits || s;
}

/** "Yes" / "Somewhat" / "No" (or blank) → a boolean-ish signal. */
function yesLevel(raw: string): 'yes' | 'somewhat' | 'no' {
  const l = String(raw).trim().toLowerCase();
  if (l.startsWith('y')) return 'yes';
  if (l.startsWith('some') || l.startsWith('part')) return 'somewhat';
  return 'no';
}

// ---------------------------------------------------------------------------
// Row → profile.
// ---------------------------------------------------------------------------

export interface PcRowMapResult {
  profile: CandidateProfile & { skills: string[] };
  email: string;
  issues: string[];
}

const PC_FAMILY = 'Program, Portfolio & R&D Operations' as JobFamily;

function pcInferFamily(): JobFamily[] {
  // Every PC applicant self-selected into an operations / project-coordination role; declare the
  // Program/Portfolio family directly (it's already a valid WTW family) so the family dimension isn't
  // hollow. The form has no family field, so this is a role-derived tag, not applicant-claimed.
  return isJobFamily(PC_FAMILY) ? [PC_FAMILY] : [];
}

export function pcRowToProfile(
  get: (key: keyof typeof COL) => string,
  candidateId: string,
  profileVersion: number,
  now: string,
  roleId: string,
  resumeText: string | null,
): PcRowMapResult {
  const issues: string[] = [];
  const name = get('name').trim();
  const [firstName, ...rest] = name.split(/\s+/);
  const email = get('email').trim().toLowerCase();

  const exp = pcExperience(get('experience'));
  if (!exp.matched) issues.push(`experience unrecognised: "${get('experience')}"`);

  const cur = pcCtcToLpa(get('currentCtc'));
  const want = pcCtcToLpa(get('expectedCtc'));
  for (const c of [cur, want]) if (c.note) issues.push(c.note);

  // The three yes/no competency flags + MS-Office + finance-docs → skills the FIT v3 skills dimension
  // can match against the role's requiredSkills. Only claim a skill when the applicant answered yes
  // (or "somewhat" for the softer ones).
  const vendor = yesLevel(get('vendorAgreements'));
  const travel = yesLevel(get('travelBooking'));
  const proj = yesLevel(get('projectCoord'));
  const finance = yesLevel(get('financeDocs'));
  const msOfficeRaw = get('msOffice').trim();

  const skills = [
    ...(vendor !== 'no' ? ['NDA / MOU Handling', 'Vendor Management'] : []),
    ...(travel !== 'no' ? ['Travel Coordination', 'Event Logistics'] : []),
    ...(proj !== 'no' ? ['Project Coordination', 'Stakeholder Follow-up'] : []),
    ...(finance !== 'no' ? ['SOE / UC Preparation', 'Grant / Finance Documentation'] : []),
    ...(msOfficeRaw ? ['MS Office'] : []),
    'Office Administration',
    'Documentation & Record-keeping',
  ];

  // The free-text "relevant experience" is this cohort's AI-evidence + signals material (plus the
  // parsed résumé text if a file matched). Keep the yes/no answers as structured context too.
  const relevant = get('relevantExp').trim();
  const essays = [
    ...(relevant
      ? [{ question: 'Briefly describe your relevant experience', answer: relevant }]
      : []),
    {
      question: 'Competency self-report',
      answer:
        `Vendor agreements / NDAs / MOUs: ${vendor}. Travel & accommodation coordination: ${travel}. ` +
        `Project coordination (timelines/trackers/follow-up): ${proj}. ` +
        `SOE/UC or finance documentation: ${finance}. MS Office proficiency: ${msOfficeRaw || 'n/a'}.`,
    },
  ];

  const workHistory =
    relevant || resumeText
      ? [
          {
            title: 'Administration / Coordination experience',
            dates: 'Current',
            ...(resumeText
              ? { description: resumeText.slice(0, 4000) }
              : relevant
                ? { description: relevant.slice(0, 4000) }
                : {}),
          },
        ]
      : [];

  const resumeUrl = get('resume').trim();
  const phone = pcPhone(get('phone'));

  const profile: CandidateProfile & { skills: string[] } = {
    id: candidateId,
    status: 'live',
    profileVersion,
    consent: false,
    ...(firstName ? { firstName } : {}),
    ...(rest.length ? { lastName: rest.join(' ') } : {}),
    email,
    ...(phone ? { phone } : {}),
    city: get('location').trim() || 'Bengaluru',
    notice: normalizeNotice('').notice, // the PC form has no notice field → default
    searchStatus: 'active',
    workModes: ['on_site', 'hybrid'],
    experience: exp.level,
    jobFamilies: pcInferFamily(),
    subFamilies: ['Technical Project Management'],
    ...(want.lpa !== null ? { expectedCtc: want.lpa } : {}),
    ...(cur.lpa !== null ? { currentCtc: cur.lpa } : {}),
    skills: [...new Set(skills)],
    workHistory,
    essays,
    resumeUploaded: !!resumeText,
    ...(resumeUrl ? { projectLinks: [resumeUrl] } : {}),
    tagline: 'Administration & Project Coordination professional',
    cultureTags: [],
    provenance: {
      source: 'google_form_import',
      importedAt: now,
      importRole: roleId,
      lawfulBasis: 'submitted_application_for_this_role',
      platformConsent: false,
      consentNote:
        'Applied via Google Form for the Project Coordinator & Administration role; attested ' +
        'accuracy only. No platform consent captured.',
      notificationsOptOut: true,
    },
    createdAt: now,
    updatedAt: now,
  };

  if (!relevant) issues.push('no "relevant experience" text (AI-evidence material is thin)');
  if (!resumeText) issues.push('no résumé text parsed');

  return { profile, email, issues };
}

// ---------------------------------------------------------------------------
// The import run (mirrors runImport, PC mapping).
// ---------------------------------------------------------------------------

export interface PcImportSummary {
  total: number;
  created: number;
  updated: number;
  skippedNonImport: number;
  applicationsCreated: number;
  issues: { email: string; name: string; notes: string[] }[];
  missingResumes: number;
}

export function runPcImport(
  db: Db,
  opts: { csvPath: string; roleId: string; resumesDir?: string | null; dryRun?: boolean },
): PcImportSummary {
  const now = nowIso();
  const rows = parseCsv(readFileSync(opts.csvPath, 'utf8'));
  if (rows.length < 2) throw new Error('CSV has no data rows');

  const headers = rows[0]!.map(normalizeHeader);
  const idx = headerIndex(headers);
  const missingEssential = (['name', 'email'] as const).filter((k) => idx[k] < 0);
  if (missingEssential.length)
    throw new Error(`CSV missing essential columns: ${missingEssential.join(', ')}`);

  const role = db.prepare(`SELECT id, status FROM roles WHERE id = ?`).get(opts.roleId) as
    { id: string; status: string } | undefined;
  if (!role) throw new Error(`Role ${opts.roleId} not found — ensure it is seeded first`);

  const summary: PcImportSummary = {
    total: 0,
    created: 0,
    updated: 0,
    skippedNonImport: 0,
    applicationsCreated: 0,
    issues: [],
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
    const profileVersion = (existing?.profile_version ?? 0) + 1;

    const resumeFile = opts.resumesDir ? findResumeFile(opts.resumesDir, name, email) : null;
    // We only attach the FILE here (via the backfill step); text parsing is the enrich step. The
    // importer records whether a file exists so the data-quality summary is honest.
    const resumeText = null as string | null;

    const { profile, issues } = pcRowToProfile(
      get,
      candidateId,
      profileVersion,
      now,
      opts.roleId,
      resumeText,
    );
    if (!resumeFile) {
      summary.missingResumes += 1;
      issues.push('no résumé file matched in folder');
    }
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

    const rawRow = Object.fromEntries(headers.map((h, i) => [h, raw[i] ?? '']));
    writeAudit(db, {
      actorId: null,
      persona: null,
      action: 'candidate.imported',
      entityType: 'candidate',
      entityId: candidateId,
      payload: { source: 'google_form_import', role: opts.roleId, email, rawRow },
    });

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
