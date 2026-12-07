/**
 * People & Culture Lead — the role the 63 real Google-Form applicants applied to (Part B). Seeded
 * directly in the approved+live state (not through the HM→Finance→HR flow) as a deterministic,
 * re-seedable import fixture; the source is the JD PDF in docs/imports/. Fixed id `r_pc_lead` so the
 * importer can attach applications idempotently.
 *
 * requiredSkills = the HR functions the applicant form asks about + the HRIS platforms it lists, so
 * the FIT v3 skills dimension can match the form-derived candidate skills. Family/sub-family are the
 * frozen taxonomy strings. Experience 5_9 covers the JD's "6–8 years".
 */
import type { JobFamily, SubFamily } from '@artpark/shared-types';

export const PC_LEAD_ROLE = {
  id: 'r_pc_lead',
  title: 'People & Culture Lead',
  team: 'People & Culture',
  location: 'Bengaluru — ARTGarage Campus',
  // Contract code values (the seed inserts these directly, not v8 labels).
  workMode: 'on_site' as const,
  jobType: 'full_time' as const,
  experience: '5_9' as const, // JD: 6–8 years of progressive HR experience
  jobFamily: 'People, Finance & Innovation Enablement' as JobFamily,
  subFamily: 'HR Generalist' as SubFamily,
  band: { min: 25, max: 40, label: 'INR 25–40 LPA' },
  jd: {
    summary:
      'Build high-performing teams, strengthen organizational culture, drive performance systems, ' +
      'support hiring, facilitate difficult conversations, and partner with leadership in a ' +
      'fast-changing deep-tech innovation ecosystem.',
    about:
      'ARTPARK is India’s leading AI & Robotics Technology Park promoted by IISc Bengaluru and ' +
      'supported by the Government of India. As a venture builder, we create, fund and scale ' +
      'deep-tech startups while supporting a diverse ecosystem of researchers, founders, engineers ' +
      'and operational teams. Reporting to the Executive Director & CEO, the People & Culture Lead ' +
      'owns the people function end to end across the org and its ventures.',
    doing: [
      'Build and drive performance management and OKR processes.',
      'Strengthen organizational culture and employee engagement.',
      'Lead strategic hiring and talent acquisition.',
      'Coach managers on feedback, people development and conflict resolution.',
      'Design leadership development and learning initiatives.',
      'Ensure HR operations, compliance and people analytics are executed effectively.',
    ],
    looking: [
      '6–8 years of progressive HR experience.',
      'Experience across the complete employee lifecycle.',
      'Startup, deep-tech, R&D or innovation ecosystem experience preferred.',
      'Strong performance management and organization development expertise.',
      'Excellent stakeholder management and conflict resolution skills.',
      'Postgraduate qualification in HR/Management preferred.',
      'Experience working with incubators, venture builders or research organizations is a strong advantage.',
    ],
    nice: [
      'Experience standing up an HR function from zero.',
      'Familiarity with an AI/robotics or research-park environment.',
    ],
  },
  // The HR functions the form asks about + HRIS platforms → the skills the importer maps candidates to.
  requiredSkills: [
    'Talent Acquisition',
    'Performance Management',
    'Culture & Engagement',
    'Learning & Development',
    'HR Operations',
    'Payroll',
    'Compliance',
    'Organization Design',
    'Employee Relations',
    'HR Analytics',
    'Leadership Development',
    'OKRs',
  ],
  niceToHaveSkills: [
    'Darwinbox',
    'Keka',
    'SAP SuccessFactors',
    'Zoho People',
    'BambooHR',
    'GreytHR',
    'Workday',
    'HRIS',
  ],
} as const;
