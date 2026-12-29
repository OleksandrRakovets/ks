# Dependency And Toolchain Maintenance

Read this before changing dependency versions, package-manager metadata, or the root check pipeline. Manifests and configuration own current versions; do not duplicate them in guidance.

## Dependencies

- Audit all workspaces with `bun outdated --recursive`.
- Shared versions belong in root `workspaces.catalog`; consumers use `"catalog:"`.
- Change the owning manifest, then run `bun install` to regenerate `bun.lock`. Do not bypass the two-day release cooldown (`minimumReleaseAge` in root `bunfig.toml`) unless the owner approves a specific release, such as a security fix; then exclude only that exact version for one install with `bun install --minimum-release-age-excludes name@version` instead of committing an exclusion.
- Use caret ranges, including for dev tools; `bun.lock` pins installs. Pin exact versions only with a reason: `tsrs`, `oxlint`, and `@oxlint/plugins` so diagnostic changes are deliberate, `bun-types` to match the declared Bun version, `@playwright/test` at 1.65.2 because later releases force focus emulation on pages attached with `noDefaults` and break Play's native Chromium lifecycle tests ([microsoft/playwright#44903](https://github.com/microsoft/playwright/issues/44903), declined upstream), and prereleases such as drizzle RCs, where a caret admits later prereleases.
- `tsrs`, the Rust port of TypeScript, runs both the root typecheck (`tsrs --build`) and Oxlint's type-aware rules (Oxlint uses its `tsrs-lint` automatically). The repository installs no `typescript` package: tsrs replaces it, and dependencies only declare it as an optional peer. Upgrade tsrs and Oxlint together, update Oxlint and its plugin API deliberately, then run `bun install` and each app's full gate (`bun run play:check:full`).

## Build And Provisioning

- Keep `typegen` directly before the single root `tsrs --build`; it runs each workspace's `typegen` script (`cf workers types` bindings, framework route types) as a cached Turbo task. Declare a new generator's output files in the `typegen` task's `outputs`, or cache hits will not restore them. There are no per-package typecheck tasks.
- Bun metadata has consumers outside manifests. Before changing its version, `devEngines.packageManager`, or its representation, read [provisioning guidance](../.agents/AGENTS.md) and inspect `.agents/setup`, `.agents/resume`, and CI/tooling references. Update affected consumers in the same change.
- Provisioning verification is separate from the full code gate; follow the setup/resume checks in that guidance.

## Turbo Remote Cache

- `remoteCache` in `turbo.json` points Turbo at the `ks-turbo-cache` Worker, a deployment of [turboflare](https://github.com/stevekinney/turboflare) in the Play Cloudflare account (R2 bucket `ks-turbo-cache`, 30-day expiry rule), under team slug `ks`. Its bearer token is `TURBO_TOKEN`: the Amp project secret for orbs, the `e2e` environment secret that `Play CI` reads, and the Worker secret in Cloudflare, never a repository file. Rotate all three together. Without the token, Turbo uses only the local cache. `TURBO_API` and `TURBO_TEAM` override the config.
- Artifact signing (`"signature": true` with `TURBO_REMOTE_CACHE_SIGNATURE_KEY`) is off: every client that holds the token would also hold the key.
- Test tasks keep `"outputs": []` on purpose: a hit replays the exit code and logs without running the suite or restoring files. Hashes cover workspace files, resolved dependency versions from `bun.lock`, and declared inputs and env, but not the installed Bun binary or undeclared inputs and env, which can produce false hits across machines. Declare new test inputs in the task's `inputs`.
- Verify the cache: `curl -i "$TURBO_API/v8/artifacts/status"` returns `401` without the token and `{"status":"enabled"}` with `Authorization: Bearer $TURBO_TOKEN`. Then run `turbo run test --filter=@ks/core --cache=local:,remote:rw` twice with `rm -rf .turbo/cache` in between, under a fresh `TURBO_TEAM`; the second run must report `FULL TURBO`. Read-only clients use `--cache=local:rw,remote:r`.
- The cache is transparent: run the full gate commands, never a hand-picked subset of tasks. Task configuration decides what replays. A task reruns when its workspace's non-Markdown files, its declared inputs, its resolved external dependencies, or a global input (`turbo.json`, `tsconfig.base.json`) change, and also when a dependency workspace changes: `test` through `transit`, `build` through `^build`, `test:integration` through `^test:integration`. `typegen` hashes only its own workspace. E2E tasks also hash `.agents/install-roboto`, the `Play CI` workflow, and `GITHUB_ACTIONS`; CI's E2E jobs are the only CI clients that write to the cache, so a push to `dev` replays the merge its PR tested, and orb runs never replay in CI. `oxfmt`, `oxlint`, and `tsrs --build` run outside Turbo on every gate. Every cached task excludes `**/*.md`, so guidance and docs edits replay everything; a task that starts reading Markdown must drop that exclusion. `bunx turbo run <tasks> --dry=json` shows each task's `cache.status` before a run.

## Knip

Generate framework types with `bun run typegen` if Knip reports missing route or Worker declarations. CI runs both modes; handle findings as root guidance describes.

Test-consumed exports use declaration-level `@internal` tags with a reason: production mode omits those exports, while default mode still detects unused test APIs. Shared test fixture modules are excluded through production-only negative `project` patterns in `package.json`, so default mode still checks them; they need no tags. MatchRoom's `drizzle/migrations.d.ts` only types the SQL bundle and is excluded in both modes. Keep the positive project globs aligned with Knip's default source extensions; Play also includes CSS so stylesheet imports count as dependency consumers. Avoid broad ignores that hide orphaned tests or unrelated exports.
