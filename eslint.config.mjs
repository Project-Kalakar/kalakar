// ESLint for the whole repository (checklist 0.05).
// Type-aware strict rules from typescript-eslint; formatting is left to Prettier.
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    // The source of truth is never linted or touched (CLAUDE.md rule 1).
    'kalakar-reference/**',
    // Data-model copies are byte-exact and never edited (rule 2). The MongoDB ones are
    // legacy-shell scripts, not modules.
    '**/DM-*',
    '**/0001_dm-*',
    '**/0002_dm-*_migration_*.js',
    // Legacy-shell scripts run before and after those schemas on Atlas (decision 0095).
    'infra/atlas/**',
    // Planted violations for the boundary self-test; never real code.
    'infra/tools/boundaries-fixture/**',
    // /design-sync: its previews are inputs to the design-system build, in no tsconfig; its
    // staged converter and its build output are scratch (gitignored).
    '.design-sync/**',
    '.ds-sync/**',
    'ds-bundle/**',
    '**/node_modules/**',
    '**/dist/**',
    '**/build/**',
    '**/out/**',
    '**/.next/**',
    // Written by Next.js on every build (apps/web-buyer/.gitignore).
    '**/next-env.d.ts',
    '**/coverage/**',
  ]),
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // Money and state changes must never be fire-and-forget.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      // A Nest module is a decorated class that may hold nothing else.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
    },
  },
  prettier,
]);
