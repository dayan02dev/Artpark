/**
 * The staff users. The first 4 are ported from the v8 hiring file (`const USERS`, lines 304–346) so
 * enabling hiring_manager/interviewer/marketing in v1.1 is purely additive. The 5th is the
 * **finance** approver (contract 1.7.0) — a net-new v1 staff persona (not in the v8 file) that
 * reviews and approves job-posting requisitions. `hr` and `finance` are the login-enabled staff
 * personas in v1 (gated in the auth service); this file just provides the rows. `avatarColor` keeps
 * the v8 CSS var token as-is; the SPA resolves it.
 */
import type { Persona } from '@artpark/shared-types';

export interface V8User {
  id: string;
  persona: Persona;
  name: string;
  title: string;
  org: string;
  email: string;
  avatarInitials: string;
  avatarColor: string;
}

export const V8_USERS: readonly V8User[] = [
  {
    id: 'u_hr',
    persona: 'hr',
    name: 'Sumangal Paul',
    title: 'HR / People',
    org: 'ARTPARK @ IISc',
    email: 'sumangal@artpark.in',
    avatarInitials: 'SP',
    avatarColor: 'var(--art-blue)',
  },
  {
    id: 'u_hm',
    persona: 'hiring_manager',
    name: 'Nirav Dedhia',
    title: 'Hiring Manager',
    org: 'ARTPARK @ IISc',
    email: 'nirav@artpark.in',
    avatarInitials: 'ND',
    avatarColor: 'var(--art-violet)',
  },
  {
    id: 'u_int',
    persona: 'interviewer',
    name: 'Rohan Sakpal',
    title: 'Interviewer',
    org: 'ARTPARK @ IISc',
    email: 'rohan.sakpal@artpark.in',
    avatarInitials: 'RS',
    avatarColor: 'var(--art-green)',
  },
  {
    id: 'u_mkt',
    persona: 'marketing',
    name: 'Akshata Badri',
    title: 'Marketing Manager',
    org: 'ARTPARK @ IISc',
    email: 'akshata@artpark.in',
    avatarInitials: 'AB',
    avatarColor: 'var(--art-coral)',
  },
  // (1.18.0: the finance/"Approver" persona was retired — the hiring manager submits straight to HR.
  // No finance login is seeded; the persona stays defined in the CAN map for historical audit rows.)
];

/**
 * Dev-only passwords for the login-enabled staff accounts, used for local sign-in. NOT secrets —
 * these are the seeded demo logins and live only in dev DBs (a real credential store is future work).
 *
 *   Hiring Manager — nirav@artpark.in    / artpark-hm
 *   HR             — sumangal@artpark.in / artpark-dev
 */
export const HR_DEV_PASSWORD = 'artpark-dev';
export const HM_DEV_PASSWORD = 'artpark-hm';

/** Dev passwords keyed by persona, for the seed to hash the login-enabled staff accounts. */
export const STAFF_DEV_PASSWORDS: Partial<Record<Persona, string>> = {
  hr: HR_DEV_PASSWORD,
  hiring_manager: HM_DEV_PASSWORD,
};
