/**
 * Re-score ONLY the résumé-enriched candidates. Enrichment updated `candidates.profile_json` + bumped
 * `profile_version`, but an application scores from its immutable `profile_snapshot_json` (invariant #1)
 * and the AI cache is keyed on the snapshot's `profileVersion`. So for each candidate whose live profile
 * version is AHEAD of their application snapshot's version, we:
 *   1. refresh the application's `profile_snapshot_json` from the enriched candidate profile,
 *   2. re-run the DETERMINISTIC v3 layer synchronously (skills now match real résumé skills) → provisional,
 * then `reimport:ai` finalizes the AI layer (the bumped profileVersion invalidates its cache, so only
 * these rows re-score; un-enriched candidates keep their cached complete scores).
 *
 * Run:  npm run rescore:enriched      (then: npm run reimport:ai)
 */
import { getDb } from '../index.js';
import { nowIso } from '../ids.js';
import { scoreCandidateV3 } from '../../services/fit/fit.service.v3.js';
import type { ScorableRoleV3 } from '../../services/fit/fit.service.v3.js';
import type { CandidateProfile, Role } from '@artpark/shared-types';

const ROLE_ID = 'r_pc_lead';

function roleToScorableV3(row: {
  job_family: string;
  sub_family: string | null;
  work_mode: string;
  experience: string;
  salary_band_json: string | null;
  required_skills_json: string | null;
  nice_to_have_skills_json: string | null;
}): ScorableRoleV3 {
  const scorable: ScorableRoleV3 = {
    jobFamily: row.job_family as Role['jobFamily'],
    workMode: row.work_mode as Role['workMode'],
    experience: row.experience as Role['experience'],
    ...(row.sub_family ? { subFamily: row.sub_family as NonNullable<Role['subFamily']> } : {}),
    ...(row.salary_band_json
      ? { salaryBand: JSON.parse(row.salary_band_json) as NonNullable<Role['salaryBand']> }
      : {}),
    ...(row.required_skills_json
      ? { requiredSkills: JSON.parse(row.required_skills_json) as string[] }
      : {}),
    ...(row.nice_to_have_skills_json
      ? { niceToHaveSkills: JSON.parse(row.nice_to_have_skills_json) as string[] }
      : {}),
  };
  return scorable;
}

function main(): void {
  const db = getDb();

  const roleRow = db
    .prepare(
      `SELECT job_family, sub_family, work_mode, experience, salary_band_json,
              required_skills_json, nice_to_have_skills_json FROM roles WHERE id = ?`,
    )
    .get(ROLE_ID) as Parameters<typeof roleToScorableV3>[0];
  const scorableRole = roleToScorableV3(roleRow);

  // Applications joined to their candidate — find the ones whose candidate profile is AHEAD of the snapshot.
  const rows = db
    .prepare(
      `SELECT a.id appid, a.profile_snapshot_json snap, c.profile_json live, c.profile_version liveVer
       FROM applications a JOIN candidates c ON c.id = a.candidate_id
       WHERE a.role_id = ?`,
    )
    .all(ROLE_ID) as {
    appid: string;
    snap: string;
    live: string;
    liveVer: number | null;
  }[];

  const now = nowIso();
  const update = db.prepare(
    `UPDATE applications SET profile_snapshot_json=@snap, fit_breakdown_json=@fit, fit_score=@score,
       scoring_version='fit-v3', scoring_status='provisional', ai_scoring_attempts=0, updated_at=@now
     WHERE id=@id`,
  );

  let refreshed = 0;
  const tx = db.transaction(() => {
    for (const r of rows) {
      const snap = JSON.parse(r.snap) as CandidateProfile & { profileVersion?: number };
      const live = JSON.parse(r.live) as CandidateProfile & { profileVersion?: number };
      const snapVer = snap.profileVersion ?? 0;
      const liveVer = live.profileVersion ?? r.liveVer ?? 0;
      if (liveVer <= snapVer) continue; // not enriched (or already re-snapshotted) → leave it alone

      // Refresh the snapshot from the enriched profile, then re-score the deterministic layer.
      const fit = scoreCandidateV3(live, scorableRole);
      update.run({
        id: r.appid,
        snap: JSON.stringify(live),
        fit: JSON.stringify(fit),
        score: fit.score,
        now,
      });
      refreshed += 1;
    }
  });
  tx();

  console.log(
    `[rescore] refreshed snapshot + re-scored deterministic for ${refreshed} enriched application(s) → provisional.`,
  );
  console.log(
    'Next: npm run reimport:ai  (AI layer re-scores exactly these; cache invalidated by the version bump).',
  );
}

main();
