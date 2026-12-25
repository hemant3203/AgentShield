/**
 * ESLint flat config for the dashboard.
 *
 * - typescript-eslint "recommended" catches unsafe TypeScript patterns
 *   (we also forbid `any` explicitly).
 * - react-hooks enforces the rules of hooks and exhaustive effect deps,
 *   which matters a lot here because several screens poll the API.
 * - no-console keeps stray console.log calls out; use src/lib/logger.ts.
 */
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
    },
  },
  {
    // The logger is the one place allowed to talk to the console.
    files: ['src/lib/logger.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Config files run in Node, not the browser.
    files: ['*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
);
