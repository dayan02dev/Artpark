/**
 * Applicant importer integration tests (B2). Runs `runImport` against an in-memory DB with a small
 * synthetic CSV, and asserts the ENFORCED consequences of importing real people who applied via a form
 * (not platform sign-ups):
 *   • idempotent by email (re-run updates, never duplicates; a pre-existing non-import row is skipped);
 *   • HONEST provenance recorded (platformConsent:false, lawfulBasis, notificationsOptOut) + the raw
 *     row stored in an audit_log `candidate.imported` row;
 *   • one application per candidate against the role;
 *   • ZERO outbound email to imported candidates (a shortlist fires no outbox row);
 *   • role-scoped processing: NOT in the general pool, NOT in suggested-matches for OTHER roles.
 */
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../index.js';
import { runMigrations } from '../migrate.js';
import { runImport } from './import-applicants.js';
import { decideApplication } from '../../services/applications.service.js';
import { searchPool } from '../../services/pool.service.js';
import { listSuggestedMatches } from '../../services/matches.service.js';
import type { Principal } from '../../auth/principal.js';

// A tiny CSV mirroring the real headers (trailing spaces/newlines) + two applicants (one a dup email).
const CSV_HEADERS = [
  'Timestamp',
  'Name',
  'Email',
  'Phone number',
  'Current Location',
  'Known Languages',
  'LinkedIn Profile ',
  'Current Employer',
  'Current Designation',
  'Total Years Of Experience',
  'Highest Qualifications',
  ' Current CTC (₹ LPA)  ',
  'Expected CTC (₹ LPA)',
  'Notice Period',
  'Which environments have you worked in?  ',
  'Have you worked with any of the following? ',
  'Which HR functions have you independently led?  ',
  'Have you worked with HRIS, payroll systems and HR analytics platforms? ',
  'Have you ever designed or implemented OKRs, performance frameworks or competency models? \n',
  'Have you managed end-to-end hiring for technical or leadership roles?',
  'In a short essay, tell us why we should hire you',
  'Resume Upload',
  'Final Declaration',
];
function csvRow(name: string, email: string, over: Record<number, string> = {}): string[] {
  const r = [
    '2026/07/23 12:00:00 PM',
    name,
    email,
    '9000000000',
    'Bangalore',
    'English;Hindi',
    'www.linkedin.com/in/x',
    'SeedCo',
    'HR Lead',
    '6-8 Years',
    'MBA HR',
    '700000',
    '18',
    '30 Days',
    'Startup;Deep-Tech',
    'Technology Park;Venture Builder',
    'Talent Acquisition;Performance Management;Culture & Engagement',
    'GreytHR',
    'Yes, I built the first OKR framework at SeedCo from scratch.',
    'Yes, I led hiring for engineering and leadership roles.',
    'I founded the people function and want to build culture at a deep-tech venture builder.',
    'https://drive.google.com/open?id=xyz',
    'I certify the information is accurate.',
  ];
  for (const [k, v] of Object.entries(over)) r[Number(k)] = v;
  return r;
}
function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
}

function writeCsv(rows: string[][]): string {
  const dir = mkdtempSync(join(tmpdir(), 'import-test-'));
  const path = join(dir, 'applicants.csv');
  writeFileSync(path, toCsv(rows), 'utf8');
  return path;
}

/** Seed the People & Culture Lead role (live) + a SECOND live role, so we can test role-scoping. */
function seedRoles(db: Db): void {
  const insert = db.prepare(
    `INSERT INTO roles (id, title, work_mode, job_type, experience, job_family, sub_family, status,
       required_skills_json, created_at, updated_at)
     VALUES (@id, @title, 'on_site', 'full_time', '5_9', @fam, @sub, 'live', @skills, 't', 't')`,
  );
  insert.run({
    id: 'r_pc_lead',
    title: 'People & Culture Lead',
    fam: 'People, Finance & Innovation Enablement',
    sub: 'HR Generalist',
    skills: JSON.stringify(['Talent Acquisition', 'Performance Management']),
  });
  insert.run({
    id: 'r_other',
    title: 'HR Business Partner',
    fam: 'People, Finance & Innovation Enablement',
    sub: 'HR Generalist',
    skills: JSON.stringify(['Talent Acquisition']),
  });
}

function ctx(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  seedRoles(db);
  // An HR user with an org (for pool/suggested-matches reads).
  db.prepare(
    `INSERT INTO users (id, email, name, persona, org, created_at, updated_at)
     VALUES ('hr_1', 'hr@artpark.in', 'HR One', 'hr', 'ARTPARK', 't', 't')`,
  ).run();
  return db;
}

const HR: Principal = {
  persona: 'hr',
  userId: 'hr_1',
  capabilities: ['decide_application', 'view_pool'],
};

/** The subset of the imported profile JSON these tests assert on (avoids `any` from JSON.parse). */
interface ImportedProfileShape {
  provenance?: {
    source?: string;
    platformConsent?: boolean;
    lawfulBasis?: string;
    notificationsOptOut?: boolean;
    importRole?: string;
  };
  environments?: string[];
  ecosystemExposure?: string[];
  skills?: string[];
  essays?: unknown[];
  expectedCtc?: number;
}
/** The `candidate.imported` audit payload shape these tests assert on. */
interface ImportAuditPayload {
  rawRow: Record<string, string>;
}

describe('runImport', () => {
  let db: Db;
  beforeEach(() => {
    db = ctx();
  });
  afterEach(() => db.close());

  it('imports candidates + one application each, with honest provenance + a raw-row audit', () => {
    const csv = writeCsv([CSV_HEADERS, csvRow('Asha Rao', 'asha@example.com')]);
    const summary = runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });

    expect(summary.created).toBe(1);
    expect(summary.applicationsCreated).toBe(1);

    const cand = db
      .prepare("SELECT id, consent, profile_json FROM candidates WHERE email = 'asha@example.com'")
      .get() as { id: string; consent: number; profile_json: string };
    expect(cand.consent).toBe(0); // NOT platform consent
    const prof = JSON.parse(cand.profile_json) as ImportedProfileShape;
    expect(prof.provenance?.source).toBe('google_form_import');
    expect(prof.provenance?.platformConsent).toBe(false);
    expect(prof.provenance?.lawfulBasis).toBe('submitted_application_for_this_role');
    expect(prof.provenance?.notificationsOptOut).toBe(true);
    expect(prof.provenance?.importRole).toBe('r_pc_lead');
    // The form fields mapped through: environments, skills, essays.
    expect(prof.environments).toContain('Startup');
    expect(prof.ecosystemExposure).toContain('Technology Park');
    expect(prof.skills).toContain('Talent Acquisition');
    expect(prof.essays?.length).toBe(3);
    expect(prof.expectedCtc).toBe(18);

    // The raw row is in an audit_log candidate.imported entry (provenance).
    const audit = db
      .prepare("SELECT payload_json FROM audit_log WHERE action = 'candidate.imported'")
      .get() as { payload_json: string };
    const payload = JSON.parse(audit.payload_json) as ImportAuditPayload;
    expect(Object.keys(payload.rawRow).length).toBeGreaterThanOrEqual(20);

    // The application is on the role.
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM applications WHERE role_id = 'r_pc_lead'").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
  });

  it('is IDEMPOTENT by email: a re-run UPDATES, never duplicates; a dup email in one run maps to one candidate', () => {
    const csv = writeCsv([
      CSV_HEADERS,
      csvRow('Asha Rao', 'asha@example.com'),
      csvRow('Asha R', 'asha@example.com'), // same email, different name → one candidate
    ]);
    const first = runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });
    expect(first.created).toBe(1);
    expect(first.updated).toBe(1); // the dup row updates the same candidate

    const second = runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });
    expect(second.created).toBe(0);
    expect(second.updated).toBe(2);
    // Exactly ONE candidate + ONE application survive.
    expect((db.prepare('SELECT COUNT(*) n FROM candidates').get() as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) n FROM applications').get() as { n: number }).n).toBe(1);
  });

  it('skips a pre-existing NON-import candidate with the same email (never overwrites a real profile)', () => {
    db.prepare(
      `INSERT INTO candidates (id, email, status, consent, profile_json, created_at, updated_at)
       VALUES ('c_real', 'real@example.com', 'live', 1, '{"id":"c_real","status":"live"}', 't', 't')`,
    ).run();
    const csv = writeCsv([CSV_HEADERS, csvRow('Real Person', 'real@example.com')]);
    const summary = runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });
    expect(summary.skippedNonImport).toBe(1);
    expect(summary.created).toBe(0);
    // The real profile is untouched (still consent=1, no provenance).
    const prof = JSON.parse(
      (
        db.prepare("SELECT profile_json FROM candidates WHERE id = 'c_real'").get() as {
          profile_json: string;
        }
      ).profile_json,
    ) as ImportedProfileShape;
    expect(prof.provenance).toBeUndefined();
  });

  it('ENFORCED: an imported candidate receives ZERO automated email (a shortlist fires no outbox row)', () => {
    const csv = writeCsv([CSV_HEADERS, csvRow('Asha Rao', 'asha@example.com')]);
    runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });
    const app = db.prepare("SELECT id FROM applications WHERE role_id = 'r_pc_lead'").get() as {
      id: string;
    };

    // HR shortlists the imported candidate — normally fires a "shortlisted" email.
    decideApplication(db, HR, app.id, { status: 'shortlisted' });
    const mail = db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'shortlisted'").get() as {
      n: number;
    };
    expect(mail.n).toBe(0); // opted out → NO email sent to a non-platform applicant
  });

  it('ENFORCED role-scope: an imported candidate is NOT in the general pool, and NOT suggested for OTHER roles', () => {
    const csv = writeCsv([CSV_HEADERS, csvRow('Asha Rao', 'asha@example.com')]);
    runImport(db, { csvPath: csv, roleId: 'r_pc_lead' });

    // Not in the general pool search.
    const pool = searchPool(db, 'hr_1', { limit: 50, offset: 0 });
    expect(pool.items.find((c) => c.name?.includes('Asha'))).toBeUndefined();
    expect(pool.total).toBe(0);

    // Not suggested for a DIFFERENT role (they applied to r_pc_lead only).
    const suggestedOther = listSuggestedMatches(db, 'hr_1', 'r_other');
    expect(suggestedOther.find((m) => m.candidate.name?.includes('Asha'))).toBeUndefined();
  });
});
