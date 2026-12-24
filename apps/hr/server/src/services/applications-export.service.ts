/**
 * Role applicants export — one download per role for the hiring team: a .zip holding
 *   • `<Role> - applicants.xlsx`: one row per application (FIT-ranked, like the Applications list)
 *     with everything the candidate gave us — the profile snapshot taken at apply time, their answers
 *     to the role's application questions, and the application status/stage/FIT — plus a "Role" sheet
 *     with the JD and questions;
 *   • `resumes/`: each applicant's résumé file, hyperlinked from their row in the workbook.
 *
 * Same access rule as the Applications list: `decide_application`, and a TIR only for a role they own
 * (else 404). Columns come from the profile snapshot (invariant #1), so the export shows exactly what
 * the candidate applied with; the résumé falls back to the candidate's current file if the snapshot's
 * file is gone. Every export is audited (it is a bulk read of personal data).
 */
import { extname } from 'node:path';
import type { CandidateProfile, CustomAnswer, CustomQuestion, RoleJD } from '@artpark/shared-types';
import type { Db } from '../db/index.js';
import { ApiError } from '../http/errors.js';
import { writeAudit } from '../audit/audit-log.js';
import { type Principal, ownerScopeForPrincipal } from '../auth/principal.js';
import { findRoleById } from '../repositories/roles.repo.js';
import { findCandidateById } from '../repositories/candidates.repo.js';
import { listApplicationsForRole, type ApplicationRow } from '../repositories/applications.repo.js';
import { readResumeFile } from './storage.service.js';
import { buildXlsx, type XlsxCell } from './xlsx-writer.js';
import { buildZip, type ZipEntry } from './zip-writer.js';

const NOTICE: Record<string, string> = {
  immediate: 'Immediate (0–15 days)',
  '30': '30 days',
  '60': '60 days',
  '90': '90 days',
  unemployed: 'Not currently employed',
  student: 'Available after graduation',
};
const EXPERIENCE: Record<string, string> = {
  student: 'Student',
  '0-1': '0–1 years',
  '2-3': '2–3 years',
  '4-6': '4–6 years',
  '7-10': '7–10 years',
  '10+': '10+ years',
};
const QUALIFICATION: Record<string, string> = {
  ug: 'Undergraduate',
  pg: 'Postgraduate',
  phd: 'PhD',
  mba: 'MBA',
  other: 'Other',
};
const ORG: Record<string, string> = {
  nonprofit: 'Non-profit research',
  early: 'Early-stage startup',
  growth: 'Growth-stage startup',
  enterprise: 'Established company',
  academic: 'Academic / lab',
};
const ORG_PREF: Record<string, string> = { pref: 'Preferred', ok: 'OK', no: 'Not interested' };

/** `full_time` → `Full time` for enum codes without a dedicated label. */
function humanize(code: string): string {
  const s = code.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function label(map: Record<string, string>, v: string | undefined): string {
  return v ? (map[v] ?? humanize(v)) : '';
}
function list(xs: readonly string[] | undefined, fmt: (x: string) => string = (x) => x): string {
  return (xs ?? []).filter(Boolean).map(fmt).join(', ');
}
function answerText(a: CustomAnswer | undefined): string {
  if (!a) return '';
  return Array.isArray(a.answer) ? a.answer.join(', ') : a.answer;
}
function parse<T>(json: string | null): T | undefined {
  return json && json !== '' ? (JSON.parse(json) as T) : undefined;
}

/** A file/folder-safe slug of a display string. */
function safeName(s: string, max = 60): string {
  return (
    s
      .replace(/[^\w .()-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max)
      .trim() || 'file'
  );
}

interface Column {
  header: string;
  width?: number;
}

/** The profile columns, in wizard order — header + how to read it from the snapshot. */
const PROFILE_COLUMNS: { col: Column; get: (p: CandidateProfile) => XlsxCell }[] = [
  { col: { header: 'First name', width: 16 }, get: (p) => p.firstName },
  { col: { header: 'Last name', width: 16 }, get: (p) => p.lastName },
  { col: { header: 'Email', width: 28 }, get: (p) => p.email },
  { col: { header: 'Phone', width: 16 }, get: (p) => p.phone },
  { col: { header: 'LinkedIn', width: 30 }, get: (p) => p.linkedin },
  {
    col: { header: 'Job search status' },
    get: (p) => (p.searchStatus ? humanize(p.searchStatus) : ''),
  },
  { col: { header: 'Affiliation' }, get: (p) => (p.affiliation ? humanize(p.affiliation) : '') },
  { col: { header: 'City', width: 16 }, get: (p) => p.city },
  { col: { header: 'Open to relocate' }, get: (p) => (p.relocate ? humanize(p.relocate) : '') },
  { col: { header: 'Remote preference' }, get: (p) => (p.remote ? humanize(p.remote) : '') },
  { col: { header: 'Work modes', width: 22 }, get: (p) => list(p.workModes, humanize) },
  { col: { header: 'Notice period', width: 20 }, get: (p) => label(NOTICE, p.notice) },
  { col: { header: 'Work authorisation' }, get: (p) => (p.workAuth ? humanize(p.workAuth) : '') },
  { col: { header: 'Tracks' }, get: (p) => list(p.tracks, humanize) },
  { col: { header: 'Role categories', width: 30 }, get: (p) => list(p.categories) },
  { col: { header: 'Job types', width: 22 }, get: (p) => list(p.jobTypes, humanize) },
  { col: { header: 'Experience' }, get: (p) => label(EXPERIENCE, p.experience) },
  { col: { header: 'Qualification' }, get: (p) => label(QUALIFICATION, p.qualification) },
  { col: { header: 'Skills', width: 40 }, get: (p) => list(p.skills) },
  {
    col: { header: 'Work history', width: 50 },
    get: (p) =>
      (p.workHistory ?? [])
        .map((w) =>
          [
            [w.title, w.company].filter(Boolean).join(' — '),
            w.dates ? `(${w.dates})` : '',
            w.description ? `\n${w.description}` : '',
          ]
            .filter(Boolean)
            .join(' '),
        )
        .join('\n\n'),
  },
  {
    col: { header: 'Education', width: 40 },
    get: (p) =>
      (p.education ?? [])
        .map((e) =>
          [[e.degree, e.school].filter(Boolean).join(' — '), e.years ? `(${e.years})` : '']
            .filter(Boolean)
            .join(' '),
        )
        .join('\n'),
  },
  { col: { header: 'Résumé summary', width: 50 }, get: (p) => p.resumeSummary },
  { col: { header: 'Current CTC (LPA)' }, get: (p) => p.currentCtc },
  { col: { header: 'Expected CTC (LPA)' }, get: (p) => p.expectedCtc },
  { col: { header: 'CTC firmness' }, get: (p) => (p.ctcFirm ? humanize(p.ctcFirm) : '') },
  { col: { header: 'Stipend OK' }, get: (p) => (p.stipendOk ? humanize(p.stipendOk) : '') },
  {
    col: { header: 'Organisation preferences', width: 34 },
    get: (p) =>
      Object.entries(p.orgMatrix ?? {})
        .filter(([, v]) => v)
        .map(([k, v]) => `${ORG[k] ?? humanize(k)}: ${label(ORG_PREF, v)}`)
        .join('\n'),
  },
  {
    col: { header: 'Compensation priority' },
    get: (p) => (p.compPhilosophy ? humanize(p.compPhilosophy) : ''),
  },
  { col: { header: 'Tagline', width: 30 }, get: (p) => p.tagline },
  { col: { header: 'What they are looking for', width: 40 }, get: (p) => p.looking },
  { col: { header: 'Proud of', width: 40 }, get: (p) => p.proud },
  { col: { header: 'Project links', width: 34 }, get: (p) => (p.projectLinks ?? []).join('\n') },
  {
    col: { header: 'Project files', width: 26 },
    get: (p) => (p.projectFiles ?? []).map((f) => f.filename).join('\n'),
  },
  {
    col: { header: 'Additional answers', width: 50 },
    get: (p) => (p.essays ?? []).map((e) => `${e.question}\n${e.answer}`).join('\n\n'),
  },
];

/** The résumé for one application: the snapshot's file, else the candidate's current one. */
async function loadResume(
  db: Db,
  app: ApplicationRow,
  profile: CandidateProfile,
): Promise<{ data: Buffer; filename: string } | null> {
  const ids = [profile.resumeFile];
  const live = findCandidateById(db, app.candidate_id);
  if (live) ids.push((JSON.parse(live.profile_json) as CandidateProfile).resumeFile);
  for (const file of ids) {
    if (!file?.id) continue;
    try {
      const { data } = await readResumeFile(app.candidate_id, file.id);
      const ext = extname(file.id) || extname(file.filename) || '.pdf';
      return { data, filename: file.filename || `resume${ext}` };
    } catch {
      // Missing on disk → try the next candidate file; no résumé is a valid outcome (shown as blank).
    }
  }
  return null;
}

/** Build the role's applicants export. Returns the zip bytes and a download filename. */
export async function exportRoleApplications(
  db: Db,
  principal: Principal,
  roleId: string,
): Promise<{ filename: string; data: Buffer; count: number }> {
  const role = findRoleById(db, roleId);
  if (!role) throw ApiError.notFound('Role not found');
  const ownerScope = ownerScopeForPrincipal(principal);
  if (ownerScope && role.created_by !== ownerScope) throw ApiError.notFound('Role not found');

  const questions = parse<CustomQuestion[]>(role.custom_questions_json) ?? [];
  const apps = listApplicationsForRole(db, roleId, { sort: 'fit' });
  const base = safeName(role.title);

  // Question columns: the role's current questions, then any question that only exists on older
  // answers (edited/removed since) — matched by id, so no answer is ever dropped.
  const questionCols: { id: string; label: string }[] = questions.map((q) => ({
    id: q.id,
    label: q.label,
  }));
  const answersByApp = new Map<string, Map<string, CustomAnswer>>();
  for (const app of apps) {
    const answers = parse<CustomAnswer[]>(app.custom_answers_json) ?? [];
    answersByApp.set(app.id, new Map(answers.map((a) => [a.questionId, a])));
    for (const a of answers) {
      if (!questionCols.some((c) => c.id === a.questionId)) {
        questionCols.push({ id: a.questionId, label: a.label });
      }
    }
  }

  const columns: Column[] = [
    { header: 'Rank', width: 7 },
    { header: 'Applied on', width: 18 },
    { header: 'Status', width: 13 },
    { header: 'Pipeline stage', width: 16 },
    { header: 'FIT score', width: 10 },
    ...PROFILE_COLUMNS.map((c) => c.col),
    { header: 'Why this role (cover note)', width: 40 },
    ...questionCols.map((q) => ({ header: `Q: ${q.label}`, width: 36 })),
    { header: 'Résumé', width: 40 },
  ];

  const files: ZipEntry[] = [];
  const rows: XlsxCell[][] = [];
  for (const [i, app] of apps.entries()) {
    const profile = JSON.parse(app.profile_snapshot_json) as CandidateProfile;
    const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Applicant';
    const rank = i + 1;

    let resumeCell: XlsxCell = '';
    const resume = await loadResume(db, app, profile);
    if (resume) {
      const ext = extname(resume.filename).toLowerCase() || '.pdf';
      // No spaces in the path: it doubles as the workbook's relative hyperlink target.
      const slug = (s: string, max: number) => safeName(s, max).replace(/ /g, '_');
      const stem = slug(resume.filename.slice(0, resume.filename.length - ext.length), 40);
      const path = `resumes/${String(rank).padStart(3, '0')}_${slug(name, 40)}_${stem}${ext}`;
      files.push({ name: `${base}/${path}`, data: resume.data });
      resumeCell = { text: path.slice('resumes/'.length), link: path };
    }

    const answers = answersByApp.get(app.id)!;
    rows.push([
      rank,
      app.created_at.replace('T', ' ').slice(0, 16),
      humanize(app.status),
      humanize(app.stage),
      app.scoring_status === 'failed' ? null : app.fit_score,
      ...PROFILE_COLUMNS.map((c) => c.get(profile)),
      app.why_message,
      ...questionCols.map((q) => answerText(answers.get(q.id))),
      resumeCell,
    ]);
  }

  const jd = parse<RoleJD>(role.jd_json) ?? {};
  const roleSheet: XlsxCell[][] = [
    ['Title', role.title],
    ['Team', role.team],
    ['Location', role.location],
    ['Work mode', humanize(role.work_mode)],
    ['Job type', humanize(role.job_type)],
    ['Status', humanize(role.status)],
    ['Summary', jd.summary],
    ['About the role', jd.about],
    ["What you'll do", (jd.doing ?? []).map((d) => `• ${d}`).join('\n')],
    ["What we're looking for", (jd.looking ?? []).map((d) => `• ${d}`).join('\n')],
    ['Nice to have', (jd.nice ?? []).map((d) => `• ${d}`).join('\n')],
    ['Applications', apps.length],
    ...questions.map((q, i): XlsxCell[] => [
      `Question ${i + 1}`,
      [
        q.label,
        `(${humanize(q.type)}${q.required ? ', required' : ', optional'})`,
        q.options?.length ? `Options: ${q.options.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    ]),
    ['Exported', new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'],
  ];

  const workbook = buildXlsx([
    { name: 'Applicants', columns, rows },
    {
      name: 'Role',
      columns: [
        { header: 'Field', width: 24 },
        { header: 'Value', width: 90 },
      ],
      rows: roleSheet,
    },
  ]);

  const data = buildZip([{ name: `${base}/${base} - applicants.xlsx`, data: workbook }, ...files]);

  writeAudit(db, {
    actorId: principal.userId ?? null,
    persona: principal.persona,
    action: 'role.applications_exported',
    entityType: 'role',
    entityId: roleId,
    payload: { applications: apps.length, resumes: files.length },
  });

  return { filename: `${base} - applicants.zip`, data, count: apps.length };
}
