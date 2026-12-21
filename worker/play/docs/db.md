# Database Operations

Run commands from the repository root.

## Stores

| Store                       | Schema                                  | Migrations               | Applied by               |
| --------------------------- | --------------------------------------- | ------------------------ | ------------------------ |
| D1 binding `DB`              | `packages/application/src/d1/schema.ts` | `packages/application/drizzle/` | `cf d1 migrations`       |
| MatchRoom per-object SQLite | `do/match-room/src/storage/schema.ts`   | `do/match-room/drizzle/` | Runtime Drizzle migrator |

The stores have independent migration histories. Application owns D1 tooling; Play's `cloudflare.config.ts` supplies the binding. See the [architecture map](decisions/current-architecture.md) for data authority and component guidance for storage boundaries. Do not rewrite applied migration history.

## One-off Production Data Edits

A direct owner request authorizes a one-off production data edit within the requested scope without a migration, deployment or second approval. Schema changes and bulk data migrations still follow [production migration planning](#production-migration-planning).

Inspect the current state and any related records the edit would affect. Clarify the scope before writing if the intended result is ambiguous or the effects would extend beyond the request.

Check the [production window](../AGENTS.md#deployment-safety). Limit the write to the intended records and guard against changes since inspection. Verify the resulting state and report what changed.

## Production Migration Planning

Follow the [root authorization rules](../../../AGENTS.md#deployment) and [Play deployment runbook](deployment.md). Before proposing remote application, identify which schema/data changes the running Worker can tolerate and state whether each migration precedes or follows deployment.

## Local D1

```sh
bun run --cwd packages/application db:migrate:local
bun run --cwd packages/application db:seed:local
bun run --cwd packages/application db:studio:local
```

The application scripts use the same `worker/play/.cloudflare/state` as Play's dev server.

`cf d1` commands take the database ID from `DB` in `worker/play/cloudflare.config.ts` (`3a4c6631-3b2b-4a87-be37-e1451830ef3d`, the deployed `ks-prod`), not the binding or database name. They act on the **remote** database unless you pass `--local`, the opposite of Wrangler's default. Outside `worker/play`, `--local` also needs `--persist-to` pointing at `worker/play/.cloudflare/state`. Local development does not share production data.

Studio connects to the real local D1 and can mutate it. It does not browse Durable Object databases.

For a remote development box, expose Studio only on its Tailscale interface:

```sh
KS_DB_STUDIO_HOST=$(tailscale ip -4) bun run --cwd packages/application db:studio:local
```

Open the URL Drizzle prints. The browser must be on the same tailnet and able to reach TCP port `4983`.

Use `cf d1 raw` for local terminal access (`cf d1 query` has no local equivalent):

```sh
cd packages/application
db=3a4c6631-3b2b-4a87-be37-e1451830ef3d
bunx cf d1 raw $db --local --persist-to ../../worker/play/.cloudflare/state \
  --sql "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"

bunx cf d1 raw $db --local --persist-to ../../worker/play/.cloudflare/state \
  --sql "SELECT match_id, game_key, status, datetime(created_at / 1000, 'unixepoch', 'localtime') AS created_at FROM sparring_matches ORDER BY created_at DESC LIMIT 20;"
```

Drop `--local` and `--persist-to` only intentionally: the command then runs against production. Neither command is read-only.

## Change D1 Schema

1. Edit `packages/application/src/d1/schema.ts`.
2. Generate SQL: `bun run --cwd packages/application db:generate --name <short-name>`.
3. Review the generated SQL and snapshot under `packages/application/drizzle/`.
4. From `packages/application`, validate with `bunx drizzle-kit check --config drizzle.config.ts`.
5. Apply locally with `bun run --cwd packages/application db:migrate:local` and run `bun run play:check:full`.
6. Apply remotely only as an explicit deployment operation:

```sh
cd packages/application
bunx cf d1 migrations list 3a4c6631-3b2b-4a87-be37-e1451830ef3d --dir drizzle --pattern 'drizzle/*/migration.sql'
bunx cf d1 migrations apply 3a4c6631-3b2b-4a87-be37-e1451830ef3d --dir drizzle --pattern 'drizzle/*/migration.sql'
```

`--dir` and `--pattern` replace Wrangler's `migrations_dir` and `migrations_pattern`; applied names stay relative to `drizzle/`, so the recorded history is unchanged. Use Drizzle Kit to generate and `cf` to apply. Do not use `drizzle-kit push` or `drizzle-kit migrate` for D1.

For data-only migrations, add `--custom` to the generation command, then edit the generated SQL and follow the same review, validation, and application steps.

Generation commands minify Drizzle's `snapshot.json` metadata without changing its JSON values. Oxfmt excludes these snapshots from CLI and editor formatting; review the SQL for migration behavior.

## Change MatchRoom Schema

1. Edit `do/match-room/src/storage/schema.ts`.
2. Generate SQL: `bun run --cwd do/match-room db:generate --name <short-name>`.
3. Review the generated SQL and snapshot under `do/match-room/drizzle/`.
4. Add the SQL import and migration key to `do/match-room/drizzle/migrations.js`.
5. From `do/match-room`, run `bunx drizzle-kit check --config drizzle.config.ts`, then run `bun run play:check:full` from the repository root.

The `exports` entry in `worker/play/cloudflare.config.ts` declares Durable Object classes and their storage, not each object's SQLite schema. MatchRoom's Workerd integration configuration reads that class setup from Play's configuration.

## Reset Local Data Storage

Stop the dev server, then run:

```sh
bun run play:db:reset:local
```

This removes only Play's local D1 state and the MatchRoom Durable Object SQLite state under `worker/play/.cloudflare/state/v3`, keeping other local state, then reapplies D1 migrations and the local player seed. It does not affect remote data.
