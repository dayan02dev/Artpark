/**
 * WTW job-family taxonomy — the single source of truth for the family→sub-family nesting.
 *
 * Ported VERBATIM from `docs/prototypes/ARTPARK_Hiring_Engine_Full_v8.html` lines 287–298
 * (`const JOB_FAMILIES`). The contract (`docs/openapi.yaml`) carries `JobFamily` and `SubFamily`
 * as FLAT enums; it cannot express which sub-families belong to which family. That nesting lives
 * here and is what the server uses to validate family/sub pairings and what the seed (task 0.A.4)
 * derives from. Strings must stay identical to both v8 and the contract — the assertions below
 * and `taxonomy.test.ts` fail if they ever drift.
 */
import type { JobFamily, SubFamily } from './api-types.js';

export const JOB_FAMILIES = [
  {
    family: 'Applied Research & Scientific Development',
    subs: ['Research & Program Management', 'Technology Strategy & Architecture'],
  },
  {
    family: 'Customer Discovery, Partnerships & Technical Advisory',
    subs: [
      'Marketing & Communications Management',
      'Technical Operations & Strategy Management',
      'Technology Consulting Project Management',
    ],
  },
  {
    family: 'Design, Human Factors & User Experience',
    subs: ['Product & Visual Design'],
  },
  {
    family: 'Executive Leadership, Strategy & Venture Creation',
    subs: ['Executive Management & Strategy', 'Venture Operations Management'],
  },
  {
    family: 'Manufacturing, Supply Chain & Deployment Engineering',
    subs: [
      'Composites Manufacturing & Fabrication',
      'Inventory & Stores Management',
      'Supply Chain & Procurement Management',
    ],
  },
  {
    family: 'People, Finance & Innovation Enablement',
    subs: [
      'Admin & Disbursements',
      'Business & Operations Management',
      'Financial Accounting, Taxation, & Compliance',
      'HR Generalist',
      'Office Administration & Support',
      'Procurement & Vendor Finance Administration',
      'Real Estate & Facilities',
      'Venture Creation & Innovation Leadership',
      'Venture Creation & Technology Incubation',
    ],
  },
  {
    family: 'Productization & Technology Development',
    subs: ['Product Design Engineering'],
  },
  {
    family: 'Program, Portfolio & R&D Operations',
    subs: [
      'Field Program Management',
      'Innovation Program Management',
      'Product Management',
      'Technical Program Management',
      'Technical Project Management',
    ],
  },
  {
    family: 'Software, AI & Computational Engineering',
    subs: [
      'Computational Modeling & Data Analytics',
      'Data Engineering',
      'Data Operations',
      'Embedded Software Engineering',
      'Generative AI Engineering',
      'Machine Learning & Embedded Intelligence Engineering',
      'Simulation & Graphics Engineering',
      'Software Engineering',
    ],
  },
  {
    family: 'Systems, Hardware & Advanced Engineering',
    subs: [
      'Aerospace & Propulsion Engineering',
      'Aircraft Design & Dynamics Engineering',
      'Avionics Engineering',
      'Electro Mechanical Engineering',
      'Electronics Design & Engineering',
      'Flight Mechanics & Aerodynamics Engineering',
      'Flight Testing & UAV Operations',
      'Hardware & Systems Technical Operations',
      'Mechanical & Assembly Engineering',
      'Mechanical Engineering',
      'Mechanical Systems & Structures Engineering',
      'Robotics Engineering',
      'UAV Piloting & Field Operations',
      'Wireless Communications & Cyber-Physical Systems Engineering',
    ],
  },
] as const;

/** A single family node in the taxonomy. */
export type JobFamilyNode = (typeof JOB_FAMILIES)[number];

/** Job family names, derived from the taxonomy const. */
export type JobFamilyName = (typeof JOB_FAMILIES)[number]['family'];

/** Sub-family names, derived from the taxonomy const. */
export type SubFamilyName = (typeof JOB_FAMILIES)[number]['subs'][number];

/**
 * Compile-time guards that the ported taxonomy stays in lockstep with the contract enums.
 * These assignments only typecheck while the string sets are mutually assignable — if v8 (this
 * file) and the contract (`JobFamily`/`SubFamily`) ever disagree, the build breaks here.
 */
type _FamilyMatchesContract = JobFamilyName extends JobFamily
  ? JobFamily extends JobFamilyName
    ? true
    : [
        'contract JobFamily has a value missing from JOB_FAMILIES',
        Exclude<JobFamily, JobFamilyName>,
      ]
  : ['JOB_FAMILIES has a family not in the contract', Exclude<JobFamilyName, JobFamily>];
type _SubFamilyMatchesContract = SubFamilyName extends SubFamily
  ? SubFamily extends SubFamilyName
    ? true
    : [
        'contract SubFamily has a value missing from JOB_FAMILIES',
        Exclude<SubFamily, SubFamilyName>,
      ]
  : ['JOB_FAMILIES has a sub-family not in the contract', Exclude<SubFamilyName, SubFamily>];
const _familyMatchesContract: _FamilyMatchesContract = true;
const _subFamilyMatchesContract: _SubFamilyMatchesContract = true;
// Reference the guards so `noUnusedLocals` keeps them without exporting internals.
void _familyMatchesContract;
void _subFamilyMatchesContract;

/** All family names, in taxonomy order. */
export const ALL_JOB_FAMILIES: readonly JobFamilyName[] = JOB_FAMILIES.map((f) => f.family);

/** All sub-family names, flattened in taxonomy order (matches the contract's flat SubFamily set). */
export const ALL_SUB_FAMILIES: readonly SubFamilyName[] = JOB_FAMILIES.flatMap((f) => f.subs);

/** Map of family → its sub-families, for validation and dependent dropdowns. */
export const SUB_FAMILIES_BY_FAMILY: Readonly<Record<JobFamilyName, readonly SubFamilyName[]>> =
  JOB_FAMILIES.reduce(
    (acc, f) => {
      acc[f.family] = f.subs;
      return acc;
    },
    {} as Record<JobFamilyName, readonly SubFamilyName[]>,
  );

/** True when `family` is a known WTW family. */
export function isJobFamily(family: string): family is JobFamilyName {
  return Object.prototype.hasOwnProperty.call(SUB_FAMILIES_BY_FAMILY, family);
}

/**
 * The sub-families belonging to a family (empty array if the family is unknown).
 * Guards via `isJobFamily` so inherited `Object.prototype` keys (`'constructor'`, `'toString'`,
 * …) return `[]` rather than leaking a prototype member — otherwise a bracket lookup would
 * resolve those keys and downstream `.includes` calls would throw on hostile input.
 */
export function subFamiliesFor(family: string): readonly SubFamilyName[] {
  return isJobFamily(family) ? SUB_FAMILIES_BY_FAMILY[family] : [];
}

/** True when `sub` is a valid sub-family of `family` per the WTW taxonomy. */
export function isValidFamilySubPair(family: string, sub: string): boolean {
  return subFamiliesFor(family).includes(sub as SubFamilyName);
}
