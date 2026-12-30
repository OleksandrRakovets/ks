# Deploy Play

Follow the [owner authorization rules](../../../AGENTS.md#deployment) and [Play deployment safety policy](../AGENTS.md#deployment-safety). A dry run stops before any production write or Git tag.

## Pin and build the release

Fetch `origin/dev` and deployment tags. Use a clean checkout of the requested commit, defaulting to the fetched `origin/dev`. Review the whole release since production, including storage changes. Keep the same commit through verification, publication and tagging.

From the repository root, use the pinned Bun version and confirm `Play CI` passed on the release commit, per [verification](../../../AGENTS.md#verification). Stop if checks change tracked files.

```sh
release=$(git rev-parse HEAD)
bun install --frozen-lockfile
bun run play:check:full
cd worker/play
bun run build
```

Run the remaining commands from `worker/play`. The direct build rewrites Build Output (`.cloudflare/output/v1/`) even on a Turbo cache hit. For a local rehearsal use `bunx cf deploy --prebuilt --dry-run`; this does not verify write permissions.

`cf` commands act on remote resources by default and take the D1 database ID from `DB` in `cloudflare.config.ts`:

```sh
db=3a4c6631-3b2b-4a87-be37-e1451830ef3d
```

## Check production

```sh
bunx cf auth whoami
bunx cf workers deployments list --worker ks --per-page 1
bunx cf d1 query "$db" --sql 'SELECT name FROM d1_migrations ORDER BY id;'
```

Confirm Play Account, `ks` serving `play.ks.ua`, and `DB` pointing to the existing `ks-prod` in `cloudflare.config.ts`. Record the live version for rollback. Use the configured account token, not an interactive login. Its standing permissions are intentional:

- Specified Workers → `ks` → Editor for publishing the Worker and assets.
- Specified Domains → `play.ks.ua` → Workers Routes Write for `cf deploy` to reconcile the configured custom domain.
- Entire Account → D1 Write for approved migrations and [one-off data edits](db.md#one-off-production-data-edits). Leave it enabled between releases. Keep preflight read-only and obtain separate owner approval before applying migrations.

Compare applied names with `../../packages/application/drizzle/*/migration.sql` relative to the Drizzle directory. Investigate unexpected history. `cf d1 migrations list` issues `CREATE TABLE IF NOT EXISTS`, so use the SELECT above for read-only checks.

## Check the window immediately before each production change

```sh
bunx cf d1 query "$db" --sql "SELECT 'sparring' AS owner, match_id, status FROM sparring_matches WHERE status NOT IN ('finished', 'discarded') UNION ALL SELECT 'tournament', match_id, status FROM tournament_matches WHERE status = 'active';"
```

Only a successful empty result clears the window. Discarded Matches need no archive; finalizing Matches still appear active in D1 until archival completes. A Tournament Match left creating never started play, so the query skips it. The query does not block new Matches. If rows appear, pause unless the owner explicitly overrides the window for this release during alpha. An upfront override is enough. Recheck after waiting for approval.

## Apply only approved D1 changes

Skip this step if nothing is pending. Review the SQL and explain the order, compatibility and rollback consequences before asking for approval. Apply compatible additions before publishing. For incompatible changes, agree on a staged rollout first. `cf d1 migrations apply` applies all pending migrations together; stop if the set differs from the approved plan.

Follow [database operations](db.md#change-d1-schema) at the agreed point. Recheck applied names afterward. Stop on failure. Worker deployment applies the Durable Object class declarations in `exports`, not D1 SQL. A release that adds a Durable Object class must be a full deploy: `versions upload` and gradual deployments cannot apply it, and Worker rollback cannot cross it, so fix forward. MatchRoom runs its own SQLite migrations on initialization.

## Publish and verify

Recheck the window and confirm the live version has not changed since preflight. Deploy the built Worker, MatchRoom and assets together from Build Output. `--prebuilt` stops `cf` from rebuilding the pinned release.

```sh
bunx cf deploy --prebuilt --message "Play ${release:?}"
bunx cf workers deployments list --worker ks --per-page 1
```

`cf deploy` stops before uploading when the live deployment has an active traffic split or its remote configuration conflicts with Build Output. Inspect the conflict and ask the owner before rerunning with `--force`.

Confirm the new version serves 100% of traffic. If publication fails or times out, inspect Cloudflare before retrying: the version may already be live. Check [Play](https://play.ks.ua) and an existing finished Match, including its Protocol. Use `bunx cf observability tail --worker ks` for diagnostics. Create a production test Match only on request; verify live updates in a second tab, finish it and reload the Result.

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
