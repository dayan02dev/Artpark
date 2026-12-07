/**
 * scripts/check-no-pii-staged.mjs — a hard stop against committing applicant PII.
 *
 * Fails (exit 1) if the git INDEX contains any staged file under docs/imports/ other than README.md.
 * That folder holds the raw Google-Form exports (CSV, zipped CSV, filled-response PDFs, résumés) — real
 * people's names, emails, phones, employers, salary. A default-deny .gitignore already blocks them, but a
 * `git add -f`, a future export in a new format, or a `git add -A` before the ignore rule existed can
 * still stage them. This is the belt to the .gitignore's suspenders. Run from the pre-commit hook.
 *
 * Exit 0 = clean. Exit 1 = staged PII found (commit is blocked with instructions).
 */
import { execSync } from 'node:child_process';

const ALLOW = new Set(['docs/imports/README.md']);

// Staged (index) files only — this is what a commit would capture.
const staged = execSync('git diff --cached --name-only --diff-filter=ACMR', { encoding: 'utf8' })
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean);

const offenders = staged.filter((f) => f.startsWith('docs/imports/') && !ALLOW.has(f));

if (offenders.length > 0) {
  console.error('\n✖ BLOCKED: applicant PII is staged for commit.\n');
  for (const f of offenders) console.error(`    ${f}`);
  console.error(
    '\n  docs/imports/ holds real applicants’ names, emails, phones and salary — it must NEVER be\n' +
      '  committed (and this repo has a PUBLIC remote). To unstage:\n' +
      '      git restore --staged ' +
      offenders.map((f) => `"${f}"`).join(' ') +
      '\n  Durable copies belong in an ENCRYPTED, OFF-REPO archive — see docs/RUNBOOK.md.\n',
  );
  process.exit(1);
}
