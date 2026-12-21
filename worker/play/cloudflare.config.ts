import { bindings, defineConfig, exports } from 'cf/config'

// Types only: cf passes the module's path to the bundler without loading it, and infers binding types such as MATCH_ROOM's RPC stub.
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

/** Play's only Worker. Keep the name `ks`: renaming it creates a new Worker and Durable Object namespace. */
export default defineConfig({
  worker: {
    name: 'ks',
    compatibilityDate: '2026-08-11',
    entrypoint,
    // Serve only play.ks.ua, behind the superadmin Access application; both are also off in the dashboard.
    workersDev: false,
    previewUrls: false,
    domains: ['play.ks.ua'],
    observability: {
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: true, persist: true },
      traces: { enabled: true, headSamplingRate: 1, persist: true },
    },
    exports: {
      // Created by Wrangler's `new_sqlite_classes` migration (tag v1); the storage must stay `sqlite`.
      MatchRoom: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      SUPERADMIN_ACCESS_TEAM_DOMAIN: bindings.text('https://play-ua.cloudflareaccess.com'),
      SUPERADMIN_ACCESS_AUD: bindings.text('c32562df0727ec298e7065e76451420d0d6ecd3cc6ae37f62cb7a8b02eb063a9'),
      // D1 migrations live in packages/application/drizzle; its scripts pass that directory to `cf d1 migrations`.
      DB: bindings.d1({ name: 'ks-prod', id: '3a4c6631-3b2b-4a87-be37-e1451830ef3d' }),
      MATCH_ROOM: bindings.durableObject({ worker: 'ks', exportName: 'MatchRoom' }),
      ASSETS: bindings.assets(),
    },
  },
})
