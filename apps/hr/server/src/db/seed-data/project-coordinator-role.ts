/**
 * Project Coordinator & Administration — the role the Project-Coordinator Google-Form applicants
 * applied to. Seeded directly in the approved+live state (not through the HM→HR flow) as a
 * deterministic, re-seedable import fixture; the source is the JD DOCX in docs/imports/. Fixed id
 * `r_project_coord` so the importer can attach applications idempotently.
 *
 * Family/sub-family are frozen-taxonomy strings: "Program, Portfolio & R&D Operations" / "Technical
 * Project Management" is the closest fit for an admin + project-coordination role. Experience band
 * `2_4` matches the JD's "2–4 years". requiredSkills mirror the form's yes/no competency questions +
 * the JD must-haves so the FIT v3 skills dimension can match the form-derived candidate skills.
 */
import type { JobFamily, SubFamily } from '@artpark/shared-types';

export const PROJECT_COORD_ROLE = {
  id: 'r_project_coord',
  title: 'Project Coordinator & Administration',
  team: 'Operations & Administration',
  location: 'Bangalore',
  // Contract code values (the seed inserts these directly, not v8 labels).
  workMode: 'on_site' as const,
  jobType: 'full_time' as const,
  experience: '2_4' as const, // JD: 2–4 years in administration/office/project coordination
  jobFamily: 'Program, Portfolio & R&D Operations' as JobFamily,
  subFamily: 'Technical Project Management' as SubFamily,
  band: { min: 4, max: 8, label: 'INR 4–8 LPA' },
  jd: {
    summary:
      'Manage office administration, vendor/travel coordination, and provide project coordination ' +
      'support across teams (Startup Innovation, One Health & Language). Requires strong ' +
      'organization, discretion with confidential documents, and multi-stakeholder follow-up.',
    about:
      'ARTPARK (AI & Robotics Technology Park) is a Section 8 not-for-profit company promoted by IISc ' +
      'Bengaluru and supported by the Government of India. We catalyse deep-tech innovation by ' +
      'connecting researchers, startups, corporate and government — through our Innovator in ' +
      'Residence (IiR) grant and incubation program, skilling initiatives and innovation ' +
      'partnerships. This role keeps the engine running: office administration, vendor and travel ' +
      'coordination, agreements/records, finance support, and project coordination across teams.',
    doing: [
      'Travel & Vendor: book travel/accommodation for leadership and project teams; manage vendor bill booking and follow-up.',
      'Office Admin: front office/reception; office ambience & maintenance.',
      'Events: coordinate internal/external events — cab, accommodation and catering logistics.',
      'Calendar & Reimbursements: manage the CEO’s calendar and process reimbursement claims.',
      'Agreements & Records: execute NDAs; maintain the MOU master repository; draft vendor/consultant agreements; keep project records and filing.',
      'Finance Support: assist the finance team with SOE and UC preparation for assigned projects.',
      'Project Coordination: track timelines, milestones & deliverables; maintain trackers/dashboards; schedule meetings, prepare agendas/minutes; liaise between teams, vendors and finance/admin; track project budgets and flag risks/delays.',
    ],
    looking: [
      "Bachelor's degree preferred; 2–4 years in administration, office coordination, or project coordination.",
      'Proficient in MS Office (Word, Excel, PowerPoint, Outlook).',
      'Experience with NDAs/MOUs/vendor agreements, event logistics, or grant-funded projects is a plus.',
      'Strong communication, organization, attention to detail, and stakeholder follow-up skills.',
    ],
    nice: [
      'Familiarity with SOE/UC or grant finance documentation.',
      'Experience in a research-park, incubator or innovation-ecosystem environment.',
    ],
  },
  // The form's competency questions + the JD must-haves → the skills the importer maps candidates to.
  requiredSkills: [
    'MS Office',
    'Project Coordination',
    'Office Administration',
    'Vendor Management',
    'NDA / MOU Handling',
    'Travel Coordination',
    'Event Logistics',
    'Stakeholder Follow-up',
    'Calendar Management',
    'Documentation & Record-keeping',
  ],
  niceToHaveSkills: [
    'SOE / UC Preparation',
    'Grant / Finance Documentation',
    'Reimbursements Processing',
    'Trackers & Dashboards',
    'Minutes of Meeting',
  ],
} as const;
