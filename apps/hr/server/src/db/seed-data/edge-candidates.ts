/**
 * Deliberate FIT edge-case candidates — NOT in the v8 file. These exist so the seed exercises every
 * boundary of the v1 FIT salary/status/location logic (per CLAUDE.md's task 0.A.4 note and the CP2
 * gate). They are pinned to a specific seeded role's band so the boundaries are exact and testable;
 * the exact SCORE assertions land with the FIT scorer in task 2.A.1 — the seed only guarantees the
 * inputs exist.
 *
 * Chosen anchor role: r12 "Full Stack Developer", band { min: 22, max: 34 }, jobFamily
 * 'Software, AI & Computational Engineering', subFamily 'Software Engineering', workMode 'Hybrid'.
 *   +15% boundary → expectedCtc 34 * 1.15 = 39.1  (salary dimension → 10)  [c14]
 *   +30% boundary → expectedCtc 34 * 1.30 = 44.2  (salary dimension → 5)   [c16]
 *   unknown CTC   → expectedCtc absent            (salary dimension → 8)    [c15]
 *
 * The `exploring` status (−5 nudge) and non-Bangalore location (location → 2) are covered by the
 * first candidate below. `V8_ROLES` and `computeMatch` semantics are the reference; see mappers.ts.
 */
import type { JobFamily, SubFamily } from '@artpark/shared-types';

/** Like V8Candidate but `expectedCtc` may be absent to model the "unknown CTC" salary path. */
export interface EdgeCandidate {
  id: string;
  name: string;
  initials: string;
  tagline: string;
  location: string;
  notice: string;
  experience: string;
  jobFamilies: JobFamily[];
  subFamilies: SubFamily[];
  workModes: string[];
  tracks: string[];
  education: string;
  current: string;
  skills: string[];
  status: string; // may be 'exploring'
  lookingFor: string;
  proud: string;
  expectedCtc?: number; // ABSENT ⇒ unknown-CTC edge
  currentCtc: number;
  cultureTags: string[];
  cultureFit: number;
  resumeSummary: string;
  /** The role id this edge is calibrated against, for test cross-reference. Not persisted. */
  edgeAnchorRoleId: string;
  /** What this candidate is meant to exercise, for test cross-reference. Not persisted. */
  edgeNote: string;
}

export const EDGE_CANDIDATES: readonly EdgeCandidate[] = [
  {
    id: 'c13',
    name: 'Devika Menon',
    initials: 'DM',
    tagline: 'Backend engineer, casually looking',
    location: 'Pune', // non-Bangalore ⇒ location dimension = 2
    notice: '90 days',
    experience: '5 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: ['Software Engineering'],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['startup'],
    education: 'BTech CS, COEP Pune',
    current: 'Senior Backend Engineer, Mindtickle',
    skills: ['Java', 'Spring', 'Kafka', 'PostgreSQL', 'Kubernetes'],
    status: 'exploring', // ⇒ −5 status nudge
    lookingFor: 'Open to the right deep-tech role but not in a hurry.',
    proud: 'Scaled a billing platform to 3M invoices/month with zero downtime migrations.',
    expectedCtc: 30,
    currentCtc: 26,
    cultureTags: ['craft-obsessed', 'systems-thinking'],
    cultureFit: 70,
    resumeSummary:
      'BTech CS COEP Pune. 5 years backend at Mindtickle. Strong on JVM + streaming + K8s. Exploring deep-tech but passive.',
    edgeAnchorRoleId: 'r12',
    edgeNote: 'exploring status (−5 nudge) + non-Bangalore location (loc → 2)',
  },
  {
    id: 'c14',
    name: 'Farhan Qureshi',
    initials: 'FQ',
    tagline: 'Full-stack engineer eyeing a stretch offer',
    location: 'Bangalore',
    notice: '30 days',
    experience: '6 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: ['Software Engineering'],
    workModes: ['Hybrid'],
    tracks: ['artpark', 'startup'],
    education: 'BTech CS, NIT Trichy',
    current: 'Senior Software Engineer, Flipkart',
    skills: ['React', 'Node.js', 'TypeScript', 'GraphQL', 'AWS'],
    status: 'active',
    lookingFor: 'A senior full-stack seat with real ownership.',
    proud: 'Owned the checkout rewrite that lifted conversion 6% during a Big Billion sale.',
    expectedCtc: 39.1, // r12 band max 34 × 1.15 ⇒ salary dimension = 10 (≤ +15%)
    currentCtc: 33,
    cultureTags: ['hungry', 'craft-obsessed'],
    cultureFit: 80,
    resumeSummary:
      'BTech CS NIT Trichy. 6 years full-stack at Flipkart. Checkout + payments experience. Asking slightly above the r12 band (exactly +15%).',
    edgeAnchorRoleId: 'r12',
    edgeNote: 'expectedCtc exactly +15% over r12 band max (34 → 39.1) ⇒ salary = 10',
  },
  {
    id: 'c15',
    name: 'Ishita Rao',
    initials: 'IR',
    tagline: 'Platform engineer with a premium ask',
    location: 'Bangalore',
    notice: 'Immediate',
    experience: '7 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: ['Software Engineering'],
    workModes: ['Hybrid', 'On-site'],
    tracks: ['artpark'],
    education: 'BTech CS, IIT Kharagpur',
    current: 'Staff Engineer, Atlassian',
    skills: ['Go', 'Kubernetes', 'Platform engineering', 'Observability', 'AWS'],
    status: 'active',
    lookingFor: 'Staff-level platform role at a mission-driven org.',
    proud: 'Built the internal developer platform used by 400+ engineers.',
    // expectedCtc intentionally OMITTED ⇒ unknown-CTC edge ⇒ salary dimension = 8.
    currentCtc: 45,
    cultureTags: ['mission-driven', 'systems-thinking'],
    cultureFit: 84,
    resumeSummary:
      'BTech CS IIT Kharagpur. 7 years, currently Staff at Atlassian. Deep platform/infra background. Did not disclose expected CTC.',
    edgeAnchorRoleId: 'r12',
    edgeNote: 'expectedCtc absent ⇒ unknown-CTC salary path (salary → 8)',
  },
  {
    id: 'c16',
    name: 'Rahul Deshmukh',
    initials: 'RD',
    tagline: 'Full-stack lead expecting top of market',
    location: 'Bangalore',
    notice: '60 days',
    experience: '8 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: ['Software Engineering'],
    workModes: ['Hybrid'],
    tracks: ['startup'],
    education: 'BTech CS, VJTI Mumbai',
    current: 'Engineering Lead, Cred',
    skills: ['React', 'Node.js', 'TypeScript', 'System design', 'AWS'],
    status: 'active',
    lookingFor: 'A lead role — comp needs to match my current trajectory.',
    proud: 'Led a 12-engineer team building the rewards ledger that processes ₹100cr/month.',
    expectedCtc: 44.2, // r12 band max 34 × 1.30 ⇒ salary dimension = 5 (≤ +30%, > +15%)
    currentCtc: 40,
    cultureTags: ['hungry', 'systems-thinking'],
    cultureFit: 76,
    resumeSummary:
      'BTech CS VJTI. 8 years, currently Engineering Lead at Cred. Asking exactly +30% over the r12 band (34 → 44.2).',
    edgeAnchorRoleId: 'r12',
    edgeNote: 'expectedCtc exactly +30% over r12 band max (34 → 44.2) ⇒ salary = 5',
  },
];
