# Deploy Play

Follow the [owner authorization rules](../../../AGENTS.md#deployment) and [Play deployment safety policy](../AGENTS.md#deployment-safety). A dry run stops before any production write or Git tag.

## Pin and build the release

Fetch `origin/dev` and deployment tags. Use a clean checkout of the requested commit, defaulting to the fetched `origin/dev`. Review the whole release since production, including storage changes. Keep the same commit through verification, publication and tagging.

From the repository root, use the pinned Bun version and confirm the [delivery review](../../../AGENTS.md#verification) covers the release. Stop if checks change tracked files.

```sh
release=$(git rev-parse HEAD)
bun install --frozen-lockfile
bun run play:check:full
cd worker/play
bun run build
```

Run the remaining commands from `worker/play`. The direct build refreshes Vite's Wrangler configuration and asset paths even on a Turbo cache hit. For a local rehearsal use `bunx wrangler deploy --dry-run`; this does not verify write permissions.

## Check production

```sh
bunx wrangler whoami
bunx wrangler deployments status --name ks --json
bunx wrangler d1 execute DB --remote --config wrangler.jsonc \
  --command 'SELECT name FROM d1_migrations ORDER BY id;'
```

Confirm Play Account, `ks` serving `play.ks.ua`, and `DB` pointing to the existing `ks-prod` in `wrangler.jsonc`. Record the live version for rollback. Use the configured account token, not an interactive login. Its standing permissions are intentional:

- Specified Workers → `ks` → Editor for publishing the Worker and assets.
- Specified Domains → `play.ks.ua` → Workers Routes Write for Wrangler to reconcile the configured custom domain during deployment.
- Entire Account → D1 Write for approved migrations and [one-off data edits](db.md#one-off-production-data-edits). Leave it enabled between releases. Keep preflight read-only and obtain separate owner approval before applying migrations.

Compare applied names with `../../packages/application/drizzle/*/migration.sql` relative to the Drizzle directory. Investigate unexpected history. Wrangler's `d1 migrations list` can issue `CREATE TABLE IF NOT EXISTS`, so use the SELECT above for read-only checks.

## Check the window immediately before each production change

```sh
bunx wrangler d1 execute DB --remote --config wrangler.jsonc \
  --command "SELECT match_id, status FROM sparring_matches WHERE status NOT IN ('finished', 'discarded');"
```

Only a successful empty result clears the window. Discarded Matches need no archive; finalizing Matches still appear active in D1 until archival completes. The query does not block new Matches. If rows appear, pause unless the owner explicitly overrides the window for this release during alpha. An upfront override is enough. Recheck after waiting for approval.

## Apply only approved D1 changes

Skip this step if nothing is pending. Review the SQL and explain the order, compatibility and rollback consequences before asking for approval. Apply compatible additions before publishing. For incompatible changes, agree on a staged rollout first. Wrangler applies all pending migrations together; stop if the set differs from the approved plan.

Follow [database operations](db.md#change-d1-schema) at the agreed point, using `--config wrangler.jsonc` from here. Recheck applied names afterward. Stop on failure. Worker deployment applies Durable Object class migrations, not D1 SQL. MatchRoom runs its own SQLite migrations on initialization.

## Publish and verify

Recheck the window and confirm the live version has not changed since preflight. Deploy the built Worker, MatchRoom and assets together. Omit `--config` so Wrangler uses Vite's generated configuration.

```sh
bunx wrangler deploy --message "Play ${release:?}"
bunx wrangler deployments status --name ks --json
```

Confirm the new version serves 100% of traffic. If publication fails or times out, inspect Cloudflare before retrying: the version may already be live. Check [Play](https://play.ks.ua) and an existing finished Match, including its Protocol. Use `bunx wrangler tail` for diagnostics. Create a production test Match only on request; verify live updates in a second tab, finish it and reload the Result.

## Record what went live

Once Cloudflare confirms the deployment, record it even if a smoke check failed. Set `tag` to the next unused `play-deploy-NNN` from remote numbered tags. Leave historical lightweight and suffixed tags untouched. Set `deployed_at` to the deployment's UTC timestamp and `version` to the Worker version ID, not the deployment ID.

```sh
git tag -a "${tag:?}" "${release:?}" -m "Play deployment: $tag" \
  -m "Cloudflare Worker: ks
Deployment time (UTC): ${deployed_at:?}
Cloudflare version: ${version:?}"
git push origin "refs/tags/${tag:?}"
```

Report the commit, version, tag, migrations and smoke results. A failed tag push needs a Git fix, not another deploy.

For an explicitly requested rollback, verify the target version works with current D1 and MatchRoom storage and recheck the window. Worker rollback does not undo database writes. Verify the live version and public app again; never move the original tag.
