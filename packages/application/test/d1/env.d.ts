import type { D1Database } from '@cloudflare/workers-types'
import type { D1Migration } from 'cloudflare:test'

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('../test-worker')
      durableNamespaces: 'MatchRoom' | 'TournamentLive'
    }

    interface Env {
      DB: D1Database
      TEST_MIGRATIONS: Array<D1Migration>
    }
  }
}

export {}
