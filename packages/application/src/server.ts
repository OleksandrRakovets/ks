/** Server-only application composition over D1 and the MatchRoom namespace. */
import type { D1Database } from '@cloudflare/workers-types'
import { type Clock, newMatchId, type TournamentId } from '@ks/core'
import type { TournamentLive } from '@ks/tournament-live'

import { createApplicationDatabaseClient } from './d1/client'
import type { Application } from './index'
import { createMatchLifecycle } from './match/match-lifecycle'
import type { MatchRoomNamespace } from './match/match-room'
import { MatchArchiveStorage } from './match/storage/archive-storage'
import { PlayerStorage } from './player/storage/player-storage'
import { createSparringApplication } from './sparring/sparring-application'
import type { SparringDependencies } from './sparring/sparring-application'
import { SparringMatchStorage } from './sparring/storage/sparring-match-storage'
import { TournamentStorage } from './tournament/storage/tournament-storage'
import { createTournamentApplication, tournamentHooks } from './tournament/tournament-application'

export type ApplicationBindings = {
  DB: D1Database
  MATCH_ROOM: MatchRoomNamespace
  TOURNAMENT_LIVE: Pick<DurableObjectNamespace<TournamentLive>, 'getByName'>
}

/** Keeps work running past the response, as a Worker's `ctx.waitUntil` does. */
export type BackgroundScheduler = (work: Promise<void>) => void

export function createApplication(
  bindings: ApplicationBindings,
  clock: Clock,
  schedule: BackgroundScheduler,
): Application {
  const db = createApplicationDatabaseClient(bindings.DB)

  // Best effort and never awaited: the write has committed, and open pages also check the revision.
  const announce = async (tournamentId: TournamentId, revision: number) => {
    try {
      await bindings.TOURNAMENT_LIVE.getByName(tournamentId).bracketChanged(revision)
    } catch (error) {
      console.error({ event: 'tournament-live.publish-failed', tournamentId, revision, error })
    }
  }

  const storage = new TournamentStorage(db, (tournamentId, revision) =>
    schedule(announce(tournamentId, revision)),
  )

  const archives = new MatchArchiveStorage(db)

  const deps: SparringDependencies = {
    ...tournamentHooks(storage, clock),
    clock,
    newMatchId,
    newControlSecret,
    players: new PlayerStorage(db, clock),
    matches: new SparringMatchStorage(db, archives),
    lifecycle: createMatchLifecycle({
      clock,
      archives,
      matchRoomClient: (matchId) => bindings.MATCH_ROOM.getByName(matchId),
    }),
  }

  return { sparring: createSparringApplication(deps), tournaments: createTournamentApplication(storage, deps) }
}

function newControlSecret(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  let binary = ''

  for (const byte of bytes) binary += String.fromCharCode(byte)

  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll(/=+$/g, '')
}
