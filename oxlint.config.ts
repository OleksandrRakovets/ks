import cloudflare from '@cloudflare/oxlint-config'
import { defineConfig } from 'oxlint'

const unsafeAnyRulesOff = {
  'typescript/no-unsafe-argument': 'off',
  'typescript/no-unsafe-assignment': 'off',
  'typescript/no-unsafe-call': 'off',
  'typescript/no-unsafe-member-access': 'off',
  'typescript/no-unsafe-return': 'off',
} as const

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  // The preset lists its rules explicitly so Oxlint upgrades can't add rules. Oxlint is pinned, so keep its
  // correctness category for the jsx-a11y, vitest, and React checks the preset omits.
  categories: { correctness: 'error' },
  plugins: ['typescript', 'import', 'jsx-a11y', 'oxc', 'promise', 'react', 'react-perf', 'unicorn', 'vitest'],
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    // Generated build/framework output is not reviewed source.
    '**/dist/**',
    '**/.wrangler/**',
    '**/.react-router/**',
    // Assistant/tool configuration is not product source and may contain third-party snippets.
    '**/.agents/**',
    '.agent/**',
    '.claude/**',
    '.codex/**',
    '.continue/**',
    '.cursor/**',
    '.gemini/**',
    '.opencode/**',
    '.pi/**',
    '.roo/**',
    // Planning prose and temporary output are outside the code lint policy.
    'docs/**',
    '.windsurf/**',
    'tmp/**',
    // Keep the vendored rules aligned with upstream; UPSTREAM.md lists the deviations.
    'tools/oxlint/anti-slop/**',
    // Root maintenance scripts are outside the product-source lint policy.
    'tools/*.mjs',
  ],
  // The preset ships most anti-slop rules as `quality/*`; the vendored plugin supplies the rest.
  jsPlugins: [
    { name: 'anti-slop', specifier: './tools/oxlint/anti-slop/index.ts' },
    { name: 'ks', specifier: './tools/oxlint/ks/index.ts' },
  ],
  rules: {
    // Valibot documents `import * as v` as its standard import. Cloudflare's config and React Router take the
    // Worker entry and the server build as whole modules.
    'import/no-namespace': [
      'error',
      { ignore: ['valibot', './src/index.ts', 'virtual:react-router/server-build'] },
    ],
    // Hex and binary constants keep the grouping they were written with.
    'unicorn/numeric-separators-style': [
      'error',
      { binary: { onlyIfContainsSeparator: true }, hexadecimal: { onlyIfContainsSeparator: true } },
    ],
    'quality/no-known-value-widening': 'error',
    'quality/no-object-parameters': 'error',
    'anti-slop/no-module-mocking': 'error',
    'anti-slop/no-runtime-typeof': 'error',
    'anti-slop/no-shape-in-symbol-names': 'error',
    'anti-slop/no-unknown-parameters': 'error',
    'anti-slop/require-readable-spacing': 'error',
    'anti-slop/require-safety-comment-for-type-assertion': 'error',
    'ks/class-member-spacing': 'error',
    'sort-imports': ['error', { ignoreCase: true, ignoreDeclarationSort: true }],
    'typescript/consistent-return': 'error',
    'typescript/consistent-type-exports': 'error',
    'typescript/consistent-type-imports': [
      'error',
      { disallowTypeAnnotations: false, fixStyle: 'inline-type-imports' },
    ],
    'typescript/dot-notation': 'error',
    'typescript/no-base-to-string': 'error',
    'typescript/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
    'typescript/no-deprecated': 'error',
    'typescript/no-implied-eval': 'error',
    'typescript/no-meaningless-void-operator': 'error',
    'typescript/no-mixed-enums': 'error',
    'typescript/no-redundant-type-constituents': 'error',
    'typescript/no-unnecessary-boolean-literal-compare': 'error',
    'typescript/no-unnecessary-condition': 'error',
    'typescript/no-unnecessary-qualifier': 'error',
    'typescript/no-unnecessary-template-expression': 'error',
    'typescript/no-unnecessary-type-arguments': 'error',
    'typescript/no-unnecessary-type-conversion': 'error',
    'typescript/no-unnecessary-type-parameters': 'error',
    'typescript/no-unsafe-enum-comparison': 'error',
    'typescript/no-useless-default-assignment': 'error',
    'typescript/non-nullable-type-assertion-style': 'error',
    'typescript/prefer-find': 'error',
    'typescript/prefer-includes': 'error',
    'typescript/prefer-nullish-coalescing': 'error',
    'typescript/prefer-optional-chain': 'error',
    'typescript/prefer-promise-reject-errors': 'error',
    'typescript/prefer-readonly': 'error',
    'typescript/prefer-reduce-type-parameter': 'error',
    'typescript/prefer-regexp-exec': 'error',
    'typescript/prefer-return-this-type': 'error',
    'typescript/prefer-string-starts-ends-with': 'error',
    'typescript/related-getter-setter-pairs': 'error',
    'typescript/restrict-plus-operands': 'error',
    'typescript/restrict-template-expressions': 'error',
    'typescript/return-await': 'error',
    'typescript/strict-boolean-expressions': 'error',
    'typescript/strict-void-return': 'error',
    'typescript/switch-exhaustiveness-check': 'error',

    // Preset rules the project keeps off.
    // It flags no-op placeholders that are reassigned later and helpers kept beside their only use.
    'unicorn/consistent-function-scoping': 'off',
    // One import line per module: inline `type` when values share the import, `import type` when only types do.
    'import/consistent-type-specifier-style': 'off',
    // It would turn every wrapped one-line early exit into a three-line block.
    curly: 'off',
    // Names such as cause, reason, and cleanupError say more than error.
    'unicorn/catch-error-name': 'off',
    // Undecided: BIL-205.
    '@nkzw/no-instanceof': 'off',
    // Tournament code still relies on indexed assertions: BIL-206.
    'typescript/no-non-null-assertion': 'off',
    // XState typing still needs narrowing casts, each with a SAFETY comment.
    'typescript/no-unsafe-type-assertion': 'off',
  },
  overrides: [
    {
      // MatchRoom bundles its SQL migrations for the runtime migrator; D1 migrations are plain SQL
      // applied by Wrangler. The bundle stays syntax-linted but is outside checked TypeScript projects.
      files: ['do/match-room/drizzle/migrations.js'],
      rules: unsafeAnyRulesOff,
    },
    {
      // Playwright fixtures call a `use` callback, which the React hook rules mistake for React's `use`.
      files: ['packages/play-e2e/**/*.ts'],
      rules: { 'react/rules-of-hooks': 'off' },
    },
    {
      // Tests round-trip values through JSON to prove they survive serialization.
      files: ['**/*.test.ts'],
      rules: { 'unicorn/prefer-structured-clone': 'off' },
    },
    {
      // React Router uses thrown Response values and redirects as framework control flow.
      files: ['worker/play/src/web/routes/**/*.{ts,tsx}'],
      rules: { 'typescript/only-throw-error': 'off' },
    },
    {
      // Cloudflare's test boundary exposes a few runtime-safe bindings and callbacks as any/error types.
      files: ['packages/application/test/**/*.ts', 'do/match-room/test/**/*.ts'],
      rules: unsafeAnyRulesOff,
    },
    {
      files: ['worker/play/src/web/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['./*', '../*', '!./+types/*'],
                message:
                  "Import Play web modules through the @/ alias. Only React Router's generated ./+types/* imports stay relative.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/gameplay/src/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['@ks/gameplay/*'],
                message:
                  'Do not import gameplay public package exports from inside packages/gameplay/src. Import the source module directly.',
              },
              {
                regex: String.raw`^\.\./(\.\./)*contract(/|$)`,
                message:
                  'Do not import packages/gameplay/contract from src. Import the source module directly.',
              },
            ],
          },
        ],
      },
    },
  ],
})
