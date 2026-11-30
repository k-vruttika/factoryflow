import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dev-dist/**',
      '**/coverage/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  // Node-side code: root config files, server, shared, e2e (Playwright runs in Node)
  {
    files: [
      '*.js',
      'apps/server/**/*.js',
      'apps/client/*.js',
      'packages/shared/**/*.js',
      'e2e/**/*.js',
    ],
    languageOptions: { globals: globals.node },
  },
  // Playwright specs also contain callbacks that run in the page (page.evaluate, addInitScript)
  {
    files: ['e2e/**/*.spec.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  // sim-engine must stay pure: no Node or DOM globals (tests may use node:test)
  {
    files: ['packages/sim-engine/**/*.js'],
    languageOptions: { globals: {} },
  },
  {
    files: ['packages/**/*.test.js'],
    languageOptions: { globals: globals.node },
  },
  // The evaluation runner (npm run eval) writes result files: it runs in Node.
  {
    files: ['packages/sim-engine/eval/**/*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/server/**/*.test.js'],
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
  },
  // Client
  {
    files: ['apps/client/src/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: '18.3' } },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      'react/prop-types': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  // React Three Fiber scenes use Three.js props (position, args, intensity) on lowercase elements.
  {
    files: ['apps/client/src/**/*Scene.jsx'],
    rules: { 'react/no-unknown-property': 'off' },
  },
  prettier,
];
