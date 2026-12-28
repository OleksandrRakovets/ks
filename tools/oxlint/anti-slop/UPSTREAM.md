# Upstream provenance

- Source: https://github.com/dmmulroy/anti-slop
- Previous revision: `c44ef22ca116d0ba62a3ff663a0bd13a3f3fa40b`
- Current revision: `63dbb09f73438e550a6991dc6d778f979ffbf183`
- Copied from: `skills/install-anti-slop/assets/anti-slop/`
- Intentional deviations:
  - `effect/` is omitted because KS does not use Effect yet.
  - The 12 rules that `@cloudflare/oxlint-config` ships as `quality/*` are removed with the helpers only they used.
    The plugin keeps `no-module-mocking`, `no-runtime-typeof`, `no-shape-in-symbol-names`,
    `no-unknown-parameters`, `require-readable-spacing`, and `require-safety-comment-for-type-assertion`.
- Tests are not vendored; focused upstream rule tests are run from the corresponding source revision during updates.

All kept rules are enabled as errors in the root `oxlint.config.ts`. `oxlint` and `@oxlint/plugins`
are pinned to the same exact version in the root manifest.

This update applied upstream `d2a9aea`, which keeps consecutive single-line bindings grouped in
`require-readable-spacing`. Upstream now recommends `@cloudflare/oxlint-config`, which the project
extends. There are no deferred upstream changes or unresolved conflicts.
