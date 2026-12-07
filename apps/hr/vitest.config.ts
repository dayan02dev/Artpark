import { defineConfig } from 'vitest/config';

// Root Vitest config. Each workspace is a project so tests run with the right root and
// setup, while `vitest run` at the repo root executes them all. New workspaces are picked
// up by the glob — no edits needed here when a workspace is added.
export default defineConfig({
  test: {
    projects: ['apps/*', 'packages/*', 'server'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      exclude: ['**/dist/**', '**/*.config.*', '**/*.d.ts', '**/*.test.ts'],
    },
  },
});
