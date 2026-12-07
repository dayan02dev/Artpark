/**
 * Mock role dataset for MSW — the 12 real ARTPARK roles ported from the v8 hiring file, converted
 * from v8's display labels to the contract's canonical code enums (workMode/jobType/experience).
 *
 * FLAG: this exists only because the roles API (task 1.A.2) and dashboard stats (3.A.2) are not yet
 * merged. When Session A lands those endpoints, delete this file and the handlers — the app already
 * talks to the contract via `@artpark/api-client`, so no component changes are needed.
 */
import type {
  Role,
  WorkMode,
  JobType,
  ExperienceBand,
  JobFamily,
  SubFamily,
} from '@artpark/shared-types';

// v8 roles use labels; map them to the contract code enums.
const WORK_MODE: Record<string, WorkMode> = {
  'On-site': 'on_site',
  Hybrid: 'hybrid',
  'Remote (India)': 'remote_india',
};
const EXPERIENCE: Record<string, ExperienceBand> = {
  'Student / 0–1 years': 'student_0_1',
  Student: 'student_0_1',
  '2–4 years': '2_4',
  '3–6 years': '3_6',
  '4–7 years': '5_9',
  '5–9 years': '5_9',
  '7+ years': '7_plus',
};

function jobType(v8JobType: string): JobType {
  if (v8JobType.startsWith('Internship')) return 'internship';
  if (v8JobType === 'Contract') return 'contract';
  if (v8JobType === 'Fellowship') return 'fellowship';
  return 'full_time';
}

interface V8Role {
  id: string;
  title: string;
  team: string;
  location: string;
  workMode: string;
  jobType: string;
  experience: string;
  jobFamily: string;
  subFamily: string;
  applications: number;
  matches: number;
  summary: string;
}

// Ported verbatim from the v8 ROLES array (the 12 real ARTPARK roles from artpark.in/careers-1).
const V8_ROLES: V8Role[] = [
  {
    id: 'r01',
    title: 'Computer Vision Intern (Deep Learning)',
    team: 'Healthcare AI',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Internship · 6 months',
    experience: 'Student / 0–1 years',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Machine Learning & Embedded Intelligence Engineering',
    applications: 12,
    matches: 8,
    summary: 'Train and deploy deep learning models on real clinical datasets.',
  },
  {
    id: 'r02',
    title: 'Computer Vision Intern (Data and Optimisation)',
    team: 'Healthcare AI',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Internship · 6 months',
    experience: 'Student / 0–1 years',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Data Engineering',
    applications: 9,
    matches: 6,
    summary: 'Build the data pipeline and optimisation layer for our medical imaging models.',
  },
  {
    id: 'r03',
    title: 'Developer Advocate',
    team: 'Language AI',
    location: 'Bangalore',
    workMode: 'Hybrid',
    jobType: 'Full-time',
    experience: '3–6 years',
    jobFamily: 'Customer Discovery, Partnerships & Technical Advisory',
    subFamily: 'Technical Operations & Strategy Management',
    applications: 7,
    matches: 5,
    summary: 'Build the developer community around our open-source language AI tooling.',
  },
  {
    id: 'r04',
    title: 'Finance Intern',
    team: 'Finance',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Internship · 6 months',
    experience: 'Student',
    jobFamily: 'People, Finance & Innovation Enablement',
    subFamily: 'Financial Accounting, Taxation, & Compliance',
    applications: 14,
    matches: 4,
    summary: 'Support the finance team with bookkeeping, GST filings, and reporting.',
  },
  {
    id: 'r05',
    title: 'Senior Finance Associate',
    team: 'Finance',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Full-time',
    experience: '4–7 years',
    jobFamily: 'People, Finance & Innovation Enablement',
    subFamily: 'Financial Accounting, Taxation, & Compliance',
    applications: 5,
    matches: 3,
    summary: 'Own ARTPARK’s monthly close, vendor payments, and statutory compliance.',
  },
  {
    id: 'r06',
    title: 'Technical Support Engineer',
    team: 'Healthcare AI',
    location: 'Bangalore',
    workMode: 'Hybrid',
    jobType: 'Full-time',
    experience: '2–4 years',
    jobFamily: 'Customer Discovery, Partnerships & Technical Advisory',
    subFamily: 'Technical Operations & Strategy Management',
    applications: 11,
    matches: 7,
    summary: 'Field-support our healthcare AI deployments across 50+ hospital sites.',
  },
  {
    id: 'r07',
    title: 'Program Manager, Language Data & Gen AI Initiatives',
    team: 'Language AI',
    location: 'Bangalore',
    workMode: 'Hybrid',
    jobType: 'Full-time',
    experience: '5–9 years',
    jobFamily: 'Program, Portfolio & R&D Operations',
    subFamily: 'Innovation Program Management',
    applications: 6,
    matches: 4,
    summary: 'Run our Indic language data and generative AI portfolio.',
  },
  {
    id: 'r08',
    title: 'Investment & Research Analyst',
    team: 'Venture Operations',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Full-time',
    experience: '2–4 years',
    jobFamily: 'People, Finance & Innovation Enablement',
    subFamily: 'Venture Creation & Innovation Leadership',
    applications: 18,
    matches: 6,
    summary:
      'Diligence incoming startups, support portfolio companies, and shape our deep-tech investment thesis.',
  },
  {
    id: 'r09',
    title: 'Perception Engineer',
    team: 'Advanced Robotics',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Full-time',
    experience: '3–6 years',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    subFamily: 'Robotics Engineering',
    applications: 9,
    matches: 11,
    summary:
      'Build the perception stack for our advanced robotics platforms — SLAM, depth, semantic segmentation, sensor fusion.',
  },
  {
    id: 'r10',
    title: 'Full Stack Intern',
    team: 'Platform',
    location: 'Bangalore',
    workMode: 'On-site',
    jobType: 'Internship · 6 months',
    experience: 'Student',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Software Engineering',
    applications: 22,
    matches: 5,
    summary: 'Build internal tools and dashboards across the ARTPARK platform.',
  },
  {
    id: 'r11',
    title: 'Product Designer',
    team: 'Platform',
    location: 'Bangalore',
    workMode: 'Hybrid',
    jobType: 'Full-time',
    experience: '3–6 years',
    jobFamily: 'Design, Human Factors & User Experience',
    subFamily: 'Product & Visual Design',
    applications: 8,
    matches: 3,
    summary:
      'Design across the ARTPARK platform — internal tools, partner portals, and the talent engine.',
  },
  {
    id: 'r12',
    title: 'Full Stack Developer',
    team: 'Platform',
    location: 'Bangalore',
    workMode: 'Hybrid',
    jobType: 'Full-time',
    experience: '3–6 years',
    jobFamily: 'Software, AI & Computational Engineering',
    subFamily: 'Software Engineering',
    applications: 17,
    matches: 9,
    summary: 'Build the talent engine front-end and integration with internal services.',
  },
];

const NOW = '2026-07-01T00:00:00.000Z';

/** Build the initial mock role set as contract-shaped `Role` objects (all live/website-published). */
export function initialRoles(): Role[] {
  return V8_ROLES.map((r): Role => ({
    id: r.id,
    title: r.title,
    team: r.team,
    location: r.location,
    workMode: WORK_MODE[r.workMode] ?? 'hybrid',
    jobType: jobType(r.jobType),
    experience: EXPERIENCE[r.experience] ?? '3_6',
    jobFamily: r.jobFamily as JobFamily,
    subFamily: r.subFamily as SubFamily,
    status: 'live',
    jd: { summary: r.summary },
    website: true,
    applicationsCount: r.applications,
    matchesCount: r.matches,
    createdAt: NOW,
    updatedAt: NOW,
  }));
}
