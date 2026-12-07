/**
 * Batch AI-evidence run (temporary) — finalize ALL provisional P&C Lead applications in PARALLEL.
 * `scoreAiEvidenceAndFinalize` is idempotent (WHERE scoring_status='provisional'), cached, and
 * resumable — re-running only re-attempts what's still provisional. The internal semaphore
 * (MAX_CONCURRENT_LLM_CALLS) caps real LLM concurrency; we fire them all and let it gate.
 *
 * Run: tsx --env-file-if-exists=../.env src/db/import/run-ai-layer.ts
 */
import { getDb } from '../index.js';
import { llmClient } from '../../integrations/llm/llm-client.js';
import { scoreAiEvidenceAndFinalize } from '../../services/fit/ai-scoring-runner.js';

async function main(): Promise<void> {
  const db = getDb();
  if (!llmClient.enabled) {
    console.log(
      '[ai] no LLM key wired — rows stay provisional. Set OPENROUTER_API_KEY and re-run.',
    );
    return;
  }
  const provisional = db
    .prepare(
      `SELECT a.id FROM applications a
       WHERE a.role_id='r_pc_lead' AND a.scoring_status='provisional' AND a.scoring_version='fit-v3'`,
    )
    .all() as { id: string }[];
  console.log(
    `[ai] finalizing ${provisional.length} provisional applications (model=${llmClient.model})…`,
  );

  const started = Date.now();
  const results = await Promise.all(
    provisional.map((a) =>
      scoreAiEvidenceAndFinalize(db, a.id, llmClient).catch(() => 'error' as const),
    ),
  );
  const done = results.filter((r) => r === 'completed').length;
  const failed = results.filter((r) => r === 'failed').length;
  const stillProvisional = results.filter((r) => r === 'provisional' || r === 'error').length;
  console.log(
    `[ai] done in ${((Date.now() - started) / 1000).toFixed(1)}s — completed=${done} failed=${failed} ` +
      `still-provisional=${stillProvisional} (re-run to retry those)`,
  );

  // Final distribution across the whole cohort.
  const rows = db
    .prepare(
      `SELECT scoring_status, fit_score FROM applications WHERE role_id='r_pc_lead' ORDER BY fit_score DESC`,
    )
    .all() as { scoring_status: string; fit_score: number }[];
  const complete = rows.filter((r) => r.scoring_status === 'complete');
  const scores = complete.map((r) => r.fit_score);
  console.log(
    `[dist] complete=${complete.length}/${rows.length} | ` +
      (scores.length
        ? `range ${Math.min(...scores)}-${Math.max(...scores)} | matched(≥64)=${scores.filter((s) => s >= 64).length}`
        : 'none complete'),
  );
}

void main().then(() => process.exit(0));
