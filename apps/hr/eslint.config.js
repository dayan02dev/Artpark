// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    // Global ignores — must be its own object with only `ignores` to apply repo-wide.
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      // Vercel prebuilt-deploy staging (minified bundles copied here before `vercel deploy`).
      '**/.vercel/**',
      '**/*.html',
      '**/*.d.ts',
      '**/src/generated/**',
      // MSW's generated service worker (public/mockServiceWorker.js) — a vendored artifact, not source.
      '**/mockServiceWorker.js',
      '.husky/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    // Type-aware linting for workspace source. `projectService` lets typescript-eslint
    // discover each workspace's tsconfig automatically.
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        // `allowDefaultProject` lets the root-level vitest.config.ts (which belongs to no
        // workspace tsconfig) be linted with a default program instead of erroring.
        projectService: {
          allowDefaultProject: ['vitest.config.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Build-tool config files (root prettier/eslint config + per-workspace vite/vitest/tailwind/
    // postcss configs) are not part of any workspace's SOURCE tsconfig — disable type-aware rules
    // for them. `**/` so nested workspace configs are covered too, and `*.config.ts` so Vite/Vitest
    // configs (which the source tsconfig deliberately excludes) don't error under typed linting.
    files: ['**/*.{js,mjs,cjs}', '**/*.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // Node-run tooling scripts (e.g. scripts/*.mjs) use Node globals — process, console, etc.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  prettier,
);
