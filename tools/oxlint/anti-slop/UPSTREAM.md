# Upstream provenance

- Source: https://github.com/dmmulroy/anti-slop
- Previous revision: `e8c4880471b23ab7f216fba7b27d173a6ef07d4c`
- Current revision: `c44ef22ca116d0ba62a3ff663a0bd13a3f3fa40b`
- Copied from: `skills/install-anti-slop/assets/anti-slop/`
- Intentional deviations:
  - `effect/` is omitted because KS does not use Effect yet.
  - The 12 rules that `@cloudflare/oxlint-config` ships as `quality/*` are removed with the helpers only they used.
    The plugin keeps `no-module-mocking`, `no-runtime-typeof`, `no-shape-in-symbol-names`,
    `no-unknown-parameters`, `require-readable-spacing`, and `require-safety-comment-for-type-assertion`.
- Tests are not vendored; focused upstream rule tests are run from the corresponding source revision during updates.

All kept rules are enabled as errors in the root `oxlint.config.ts`. `oxlint` and `@oxlint/plugins`
are pinned to the same exact version in the root manifest.

The generic upstream RuleTester suite passed at the current revision, and the copied installer
assets were verified byte-for-byte before this baseline was advanced. There are no deferred
upstream changes or unresolved conflicts.
