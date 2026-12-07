/**
 * Seed 10 DEMO roles on the careers site + a sample TIR login (for demonstrations / walkthroughs).
 *
 * Demo roles are `live` + `website = 1` (so they appear on the public careers page), `is_demo = 1`
 * (so candidates CANNOT apply — the apply path returns 422 DEMO_ROLE and the candidate UI disables
 * Apply + shows a "Demo role" badge), and `created_by = NULL` (HR-admin-owned → no TIR sees them in
 * their portal, preserving per-TIR isolation). Idempotent: keyed by a stable id prefix `r_demo_*`, so
 * a re-run REPLACES the demo set (delete-then-insert) rather than duplicating.
 *
 * The sample TIR login (demo.tir@artpark.in) is a normal hiring_manager account so you can sign in and
 * experience the TIR portal. It owns NO roles (the demo roles are HR-admin-owned) — it starts blank,
 * exactly like a real TIR before they post anything.
 *
 * Run:  DATABASE_PATH=... npx tsx --env-file-if-exists=../.env src/db/import/seed-demo-roles.ts
 *       SAMPLE_TIR_PASSWORD=... to set a specific password (else a random one is generated + printed).
 */
import { randomBytes } from 'node:crypto';
import { openDb } from '../index.js';
import { runMigrations } from '../migrate.js';
import { hashPassword } from '../../auth/password.js';
import { nowIso } from '../ids.js';

interface DemoRole {
  title: string;
  team: string;
  location: string;
  workMode: 'on_site' | 'hybrid' | 'remote_india';
  jobType: 'full_time' | 'contract' | 'internship' | 'fellowship';
  experience: 'student_0_1' | '2_4' | '3_6' | '5_9' | '7_plus';
  jobFamily: string;
  subFamily: string;
  summary: string;
}

// 10 realistic ARTPARK-flavoured demo roles across the job families.
const DEMO_ROLES: DemoRole[] = [
  {
    title: 'Senior Robotics Engineer',
    team: 'Healthcare Robotics',
    location: 'Bangalore',
    workMode: 'hybrid',
    jobType: 'full_time',
    experience: '5_9',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    subFamily: 'Robotics Engineering',
    summary:
      'Design and build autonomous robotic platforms for clinical settings — motion planning, control, and safe human-robot interaction.',
  },
  {
    title: 'Machine Learning Scientist',
    team: 'Foundational AI',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Machine Learning',
    summary:
      'Research and ship ML models for perception and decision-making on real-world robotics and sensing data.',
  },
  {
    title: 'Embedded Systems Engineer',
    team: 'Edge Platforms',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '2_4',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    subFamily: 'Embedded Systems',
    summary:
      'Develop firmware and low-level drivers for resource-constrained edge devices powering field deployments.',
  },
  {
    title: 'Full-Stack Software Engineer',
    team: 'Platform Engineering',
    location: 'Bangalore',
    workMode: 'hybrid',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Software Engineering',
    summary:
      'Build the web platforms and APIs that connect ARTPARK startups, researchers, and partners end to end.',
  },
  {
    title: 'Product Designer (UX)',
    team: 'Design Studio',
    location: 'Bangalore',
    workMode: 'hybrid',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Design, Human Factors & User Experience',
    subFamily: 'Product Design',
    summary:
      'Own the end-to-end experience for deep-tech products — research, interaction design, and high-fidelity UI.',
  },
  {
    title: 'Clinical Research Associate',
    team: 'Health AI',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'contract',
    experience: '2_4',
    jobFamily: 'Applied Research & Scientific Development',
    subFamily: 'Clinical Research',
    summary:
      'Coordinate clinical validation studies for AI-assisted diagnostics — protocols, data collection, and compliance.',
  },
  {
    title: 'Deployment & Field Engineer',
    team: 'Deployment Ops',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '2_4',
    jobFamily: 'Manufacturing, Supply Chain & Deployment Engineering',
    subFamily: 'Field Engineering',
    summary:
      'Install, commission, and support ARTPARK hardware in the field; close the loop between users and engineering.',
  },
  {
    title: 'Program Manager, R&D',
    team: 'R&D Operations',
    location: 'Bangalore',
    workMode: 'hybrid',
    jobType: 'full_time',
    experience: '5_9',
    jobFamily: 'Program, Portfolio & R&D Operations',
    subFamily: 'Program Management',
    summary:
      'Drive multi-team research programs from milestone to delivery — planning, risk, and stakeholder alignment.',
  },
  {
    title: 'People & Culture Partner',
    team: 'People & Culture',
    location: 'Bangalore',
    workMode: 'hybrid',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'People, Finance & Innovation Enablement',
    subFamily: 'Human Resources',
    summary:
      'Partner with teams on hiring, growth, and culture across the ARTPARK ecosystem and its startups.',
  },
  {
    title: 'AI Research Intern',
    team: 'Foundational AI',
    location: 'Bangalore',
    workMode: 'on_site',
    jobType: 'internship',
    experience: 'student_0_1',
    jobFamily: 'Applied Research & Scientific Development',
    subFamily: 'Machine Learning',
    summary:
      'Work alongside senior researchers on a focused AI/robotics problem; publish or prototype over a 3–6 month term.',
  },
];

const DEMO_ID_PREFIX = 'r_demo_';
const SAMPLE_TIR_EMAIL = 'demo.tir@artpark.in';
const SAMPLE_TIR_ID = 'u_demo_tir';

export interface SeedDemoResult {
  rolesDeleted: number;
  rolesInserted: number;
  sampleTir: { email: string; password: string | null };
}

export function seedDemoRoles(
  db: ReturnType<typeof openDb>,
  opts: { sampleTirPassword?: string } = {},
): SeedDemoResult {
  const now = nowIso();

  // Demo roles are branded as ARTPARK's own internal hiring: tir_entity = 'ARTPARK' makes the careers
  // card lead with "ARTPARK" + an "Internal hiring" subtitle. They stay is_demo (non-applyable).
  const insertRole = db.prepare(
    `INSERT INTO roles
       (id, title, team, location, work_mode, job_type, experience, job_family, sub_family,
        status, jd_json, created_by, tir_entity, is_demo, website, created_at, updated_at)
     VALUES
       (@id, @title, @team, @location, @work_mode, @job_type, @experience, @job_family, @sub_family,
        'live', @jd_json, NULL, 'ARTPARK', 1, 1, @now, @now)`,
  );

  const result: SeedDemoResult = {
    rolesDeleted: 0,
    rolesInserted: 0,
    sampleTir: { email: SAMPLE_TIR_EMAIL, password: null },
  };

  const run = db.transaction(() => {
    // Idempotent: clear any previous demo set (+ their applications, though demo roles take none).
    const existing = db
      .prepare(`SELECT id FROM roles WHERE id LIKE '${DEMO_ID_PREFIX}%'`)
      .all() as Array<{ id: string }>;
    for (const r of existing) {
      db.prepare(`DELETE FROM applications WHERE role_id = ?`).run(r.id);
      db.prepare(`DELETE FROM roles WHERE id = ?`).run(r.id);
    }
    result.rolesDeleted = existing.length;

    DEMO_ROLES.forEach((d, i) => {
      insertRole.run({
        id: `${DEMO_ID_PREFIX}${String(i + 1).padStart(2, '0')}`,
        title: d.title,
        team: d.team,
        location: d.location,
        work_mode: d.workMode,
        job_type: d.jobType,
        experience: d.experience,
        job_family: d.jobFamily,
        sub_family: d.subFamily,
        jd_json: JSON.stringify({ summary: d.summary }),
        now,
      });
      result.rolesInserted += 1;
    });

    // Sample TIR login (hiring_manager). Owns no roles — starts blank like a real TIR.
    const existingTir = db.prepare(`SELECT id FROM users WHERE email = ?`).get(SAMPLE_TIR_EMAIL) as
      { id: string } | undefined;
    const plain = opts.sampleTirPassword ?? `artpark-demo-${randomBytes(4).toString('hex')}`;
    const pwHash = hashPassword(plain);
    if (existingTir) {
      db.prepare(
        `UPDATE users SET name = 'Demo TIR', password_hash = @pw, tir_entity = 'Demo Project',
           updated_at = @now WHERE id = @id`,
      ).run({ id: existingTir.id, pw: pwHash, now });
    } else {
      db.prepare(
        `INSERT INTO users
           (id, email, name, persona, password_hash, org, title, avatar_initials, avatar_color,
            tir_entity, created_at, updated_at)
         VALUES
           (@id, @email, 'Demo TIR', 'hiring_manager', @pw, 'ARTPARK', 'TIR — Demo Project', 'DT',
            '#6B5CFF', 'Demo Project', @now, @now)`,
      ).run({ id: SAMPLE_TIR_ID, email: SAMPLE_TIR_EMAIL, pw: pwHash, now });
    }
    result.sampleTir.password = plain;
  });
  run();
  return result;
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  runMigrations(db);
  const sampleTirPassword = process.env['SAMPLE_TIR_PASSWORD'];
  const r = seedDemoRoles(db, sampleTirPassword ? { sampleTirPassword } : {});
  console.log(
    `Demo roles: deleted ${r.rolesDeleted}, inserted ${r.rolesInserted} (live + is_demo, HR-admin-owned).`,
  );
  console.log('\n── Sample TIR login (for testing — distribute privately) ──');
  console.log(`  email:    ${r.sampleTir.email}`);
  console.log(`  password: ${r.sampleTir.password}`);
  console.log('── end ──');
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('seed-demo-roles.ts')) {
  main();
}
