/**
 * Backfill role skills (V3.1) — auto-drafts `requiredSkills` + `niceToHaveSkills` for the 12 seeded
 * roles by running the LLM draft over each role's JD (title + family + summary), and prints the result
 * as a ready-to-paste TypeScript block for `seed-data/roles.ts`. HR reviews/edits before it's baked in.
 *
 * Run: `npm run backfill:role-skills -w @artpark/server` (needs OPENROUTER_API_KEY for `source: llm`;
 * without a key it emits the deterministic keyword fallback). It does NOT write the DB — it's a codegen
 * helper whose output the human confirms into the seed data.
 */
import { V8_ROLES } from './seed-data/roles.js';
import { draftRoleSkills } from '../services/role-skills.service.js';

async function main(): Promise<void> {
  const out: string[] = [];
  for (const r of V8_ROLES) {
    const drafted = await draftRoleSkills({
      title: r.title,
      jobFamily: r.jobFamily,
      jd: { summary: r.summary },
    });
    out.push(
      `  ${r.id} (${r.title}) [${drafted.source}]\n` +
        `    requiredSkills: ${JSON.stringify(drafted.requiredSkills)},\n` +
        `    niceToHaveSkills: ${JSON.stringify(drafted.niceToHaveSkills)},`,
    );
    console.log(out[out.length - 1]);
  }
  console.log(`\nbackfill: drafted skills for ${V8_ROLES.length} roles`);
}

void main();
