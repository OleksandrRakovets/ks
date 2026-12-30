import type { Clock, MatchId } from '@ks/core'

import type { MatchCatalog, MatchLifecycle } from '../match/contract'
import { presentParticipant } from '../player/participant'
import type { PlayerStorage } from '../player/storage/player-storage'
import type { SparringApplication } from './contract'
import { createMatch } from './create-match'
import { latestFinishedMatchDay, listFinishedMatches, listLiveMatches, readMatchScores } from './list-matches'
import type { SparringMatchStorage } from './storage/sparring-match-storage'

export type SparringDependencies = {
  clock: Clock
  newMatchId(): MatchId
  newControlSecret(): string
  players: Pick<PlayerStorage, keyof PlayerStorage>
  matches: Pick<SparringMatchStorage, keyof SparringMatchStorage>
  lifecycle: MatchLifecycle
}

export function createSparringApplication(deps: SparringDependencies): SparringApplication {
  const catalog = sparringCatalog(deps)

  return {
    createMatch: (input) => createMatch(deps, input),
    discardMatch: (matchId, expectedGameKey) => deps.lifecycle.discard(catalog, matchId, expectedGameKey),
    listLiveMatches: (locale) => listLiveMatches(deps, locale),
    latestFinishedMatchDay: () => latestFinishedMatchDay(deps),
    listFinishedMatches: (locale, day) => listFinishedMatches(deps, locale, day),
    readMatchScores: (matchIds) => readMatchScores(deps, matchIds),
    readMatch: (matchId, locale, expectedGameKey) =>
      deps.lifecycle.readMatch(catalog, matchId, locale, expectedGameKey),
    submitMatchCommand: (matchId, command, expectedGameKey) =>
      deps.lifecycle.submitCommand(catalog, matchId, command, expectedGameKey),
    readMatchProtocol: (matchId, locale, expectedGameKey) =>
      deps.lifecycle.readProtocol(catalog, matchId, locale, expectedGameKey),
    admitMatchLive: (matchId) => deps.lifecycle.admit(catalog, matchId),
  }
}

/** Sparring's Matches for the shared lifecycle. */
function sparringCatalog(deps: SparringDependencies): MatchCatalog {
  return {
    find: async (matchId) => {
      const record = await deps.matches.findMatch(matchId)

      return (
        record && {
          ...record,
          participants: async (locale) => {
            const [a, b] = await Promise.all([
              deps.players.readParticipant(record.participantRefs.A),
              deps.players.readParticipant(record.participantRefs.B),
            ])

            return { A: presentParticipant(a, locale), B: presentParticipant(b, locale) }
          },
        }
      )
    },
    finish: (transfer) => deps.matches.finish(transfer),
    discard: (matchId, endedAt) => deps.matches.markDiscarded(matchId, endedAt),
  }
}
