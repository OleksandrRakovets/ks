import type { D1Database } from '@cloudflare/workers-types'
import type { D1Migration } from 'cloudflare:test'

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('@ks/match-room')
      durableNamespaces: 'MatchRoom'
    }

    interface Env {
      DB: D1Database
      TEST_MIGRATIONS: Array<D1Migration>
    }
  }
}

export {}
