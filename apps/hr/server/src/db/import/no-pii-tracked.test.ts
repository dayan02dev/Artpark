/**
 * PII guard (data-safety invariant). The docs/imports/ folder holds the raw Google-Form applicant
 * exports — real names, emails, phones, employers, salary — and this repo has a PUBLIC remote. Nothing
 * under it except a README may EVER be tracked or staged. This test is the CI-side belt to the
 * pre-commit hook's suspenders (scripts/check-no-pii-staged.mjs): a `verify`/CI run fails loudly if the
 * folder ever leaks into git, so an accidental `git add -A` can't ship applicant PII unnoticed.
 */
import { execSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';

const ALLOWED = new Set(['docs/imports/README.md']);

/** Run a git command from the repo root; return trimmed lines (empty array if git/output is empty). */
function gitLines(cmd: string): string[] {
  try {
    return execSync(cmd, { encoding: 'utf8' })
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return []; // not a git checkout (e.g. a tarball CI) → nothing to assert
  }
}

describe('applicant PII is never committed (docs/imports/)', () => {
  it('has NO tracked files under docs/imports/ except README.md', () => {
    const tracked = gitLines('git ls-files docs/imports/');
    const offenders = tracked.filter((f) => !ALLOWED.has(f));
    expect(
      offenders,
      `Applicant PII is TRACKED in git (public remote!). Purge from history + force-push:\n  ${offenders.join(
        '\n  ',
      )}`,
    ).toEqual([]);
  });

  it('has NO staged files under docs/imports/ except README.md', () => {
    const staged = gitLines('git diff --cached --name-only --diff-filter=ACMR docs/imports/');
    const offenders = staged.filter((f) => !ALLOWED.has(f));
    expect(
      offenders,
      `Applicant PII is STAGED. Unstage before committing:\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });
});
