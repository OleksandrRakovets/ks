import type { D1Database } from '@cloudflare/workers-types'
import type { D1Migration } from 'cloudflare:test'

import type { MatchRoomNamespace } from '../../src/match/match-room'

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database
      MATCH_ROOM: MatchRoomNamespace
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}

export {}
