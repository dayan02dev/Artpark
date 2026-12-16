/**
 * roles row ↔ contract mappers. The DB stores enum CODE values (the migration CHECKs pin them) and
 * JSON blobs (`jd_json`, `salary_band_json`); the contract shapes (`Role`, `PublicRole`) carry parsed
 * objects and camelCase keys. These are the single translation layer — routes/services return
 * contract shapes, never raw rows.
 *
 * `Role` is the HR view (counts + salaryBand). `PublicRole` is the unauthenticated view: no internal
 * counts, NO salaryBand (invariant — comp is HR-only), and `updatedAt`→`postedAt`.
 *
 * Optional fields are spread in conditionally (`...(x ? {k} : {})`) rather than set to `undefined`,
 * because the server runs with `exactOptionalPropertyTypes` — an absent optional and one explicitly
 * `undefined` are different types there, and the contract shapes want the key absent.
 */
import type {
  Role,
  PublicRole,
  RoleJD,
  SalaryBand,
  WorkMode,
  JobType,
  ExperienceBand,
  JobFamily,
  SubFamily,
  RoleStatus,
  Allocation,
  CustomQuestion,
} from '@artpark/shared-types';
import type { RoleRow, RoleRowWithCounts } from '../repositories/roles.repo.js';

/** Parse a nullable JSON column, returning undefined for null/empty so optional fields stay absent. */
function parseJson<T>(json: string | null): T | undefined {
  if (json === null || json === '') return undefined;
  return JSON.parse(json) as T;
}

/**
 * Full HR-view `Role` from a row-with-counts. `website` int→bool; JSON columns parsed. `ownerName`
 * (optional) is the display name of the TIR who posted it, resolved + passed by the service layer
 * (batched) for the admin's "posted by" labels; `ownerId` comes straight from created_by.
 */
export function rowToRole(row: RoleRowWithCounts, ownerName?: string | null): Role {
  const jd = parseJson<RoleJD>(row.jd_json);
  const customQuestions = parseJson<CustomQuestion[]>(row.custom_questions_json);
  const salaryBand = parseJson<SalaryBand>(row.salary_band_json);
  const requiredSkills = parseJson<string[]>(row.required_skills_json);
  const niceToHaveSkills = parseJson<string[]>(row.nice_to_have_skills_json);
  return {
    id: row.id,
    title: row.title,
    ...(row.team !== null ? { team: row.team } : {}),
    ...(row.location !== null ? { location: row.location } : {}),
    workMode: row.work_mode as WorkMode,
    jobType: row.job_type as JobType,
    experience: row.experience as ExperienceBand,
    jobFamily: row.job_family as JobFamily,
    ...(row.sub_family !== null ? { subFamily: row.sub_family as SubFamily } : {}),
    status: row.status as RoleStatus,
    ...(row.allocation !== null ? { allocation: row.allocation as Allocation } : {}),
    ...(row.tir_entity !== null ? { tirEntity: row.tir_entity } : {}),
    ...(row.tir_overview !== null ? { tirOverview: row.tir_overview } : {}),
    ...(row.created_by !== null ? { ownerId: row.created_by } : { ownerId: null }),
    ...(ownerName ? { ownerName } : { ownerName: null }),
    ...(jd !== undefined ? { jd } : {}),
    ...(customQuestions !== undefined ? { customQuestions } : {}),
    ...(requiredSkills !== undefined ? { requiredSkills } : {}),
    ...(niceToHaveSkills !== undefined ? { niceToHaveSkills } : {}),
    ...(salaryBand !== undefined ? { salaryBand } : {}),
    website: row.website === 1,
    ...(row.is_demo === 1 ? { isDemo: true } : {}),
    applicationsCount: row.applications_count,
    matchesCount: row.matches_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Public (unauthenticated) view: no counts, NO salaryBand, `updatedAt`→`postedAt`. */
export function rowToPublicRole(row: RoleRow): PublicRole {
  const jd = parseJson<RoleJD>(row.jd_json);
  const customQuestions = parseJson<CustomQuestion[]>(row.custom_questions_json);
  return {
    id: row.id,
    title: row.title,
    ...(row.team !== null ? { team: row.team } : {}),
    ...(row.location !== null ? { location: row.location } : {}),
    workMode: row.work_mode as WorkMode,
    jobType: row.job_type as JobType,
    experience: row.experience as ExperienceBand,
    jobFamily: row.job_family as JobFamily,
    ...(row.sub_family !== null ? { subFamily: row.sub_family as SubFamily } : {}),
    ...(row.tir_entity !== null ? { tirEntity: row.tir_entity } : {}),
    ...(row.tir_overview !== null ? { tirOverview: row.tir_overview } : {}),
    ...(row.is_demo === 1 ? { isDemo: true } : {}),
    ...(jd !== undefined ? { jd } : {}),
    ...(customQuestions !== undefined ? { customQuestions } : {}),
    postedAt: row.updated_at,
  };
}
