import type { Clock, MatchId, UnixEpochMilliseconds } from '@ks/core'

import type { MatchRoomArchiveTransfer } from '../match/match-room'
import type { MatchRoomClient } from '../match/match-room'
import type { PlayerStorage } from '../player/storage/player-storage'
import type { TournamentLink } from '../tournament/contract'
import { admitMatchLive } from './admit-live'
import type { SparringApplication } from './contract'
import { createMatch } from './create-match'
import { discardMatch } from './discard-match'
import { latestFinishedMatchDay, listFinishedMatches, listLiveMatches, readMatchScores } from './list-matches'
import { readMatch, readMatchProtocol } from './read-match'
import type { SparringMatchStorage } from './storage/sparring-match-storage'
import { submitMatchCommand } from './submit-command'

export type SparringDependencies = {
  onMatchFinished?(
    matchId: MatchId,
    state: MatchRoomArchiveTransfer['finalState'],
    endedAt: UnixEpochMilliseconds,
  ): Promise<void>
  onMatchDiscarded?(matchId: MatchId): Promise<void>
  tournamentLinks?(ids: readonly MatchId[]): Promise<ReadonlyMap<MatchId, TournamentLink>>
  clock: Clock
  newMatchId(): MatchId
  newControlSecret(): string
  players: Pick<PlayerStorage, keyof PlayerStorage>
  matches: Pick<SparringMatchStorage, keyof SparringMatchStorage>
  matchRoomClient(matchId: MatchId): MatchRoomClient
}

export function createSparringApplication(deps: SparringDependencies): SparringApplication {
  return {
    createMatch: (input) => createMatch(deps, input),
    discardMatch: (matchId, expectedGameKey) => discardMatch(deps, matchId, expectedGameKey),
    listLiveMatches: (locale) => listLiveMatches(deps, locale),
    latestFinishedMatchDay: () => latestFinishedMatchDay(deps),
    listFinishedMatches: (locale, day) => listFinishedMatches(deps, locale, day),
    readMatchScores: (matchIds) => readMatchScores(deps, matchIds),
    readMatch: async (matchId, locale, expectedGameKey) => {
      const result = await readMatch(deps, matchId, locale, expectedGameKey)

      if (!result.ok) return result
      const tournament = (await deps.tournamentLinks?.([matchId]))?.get(matchId)

      return tournament ? { ...result, tournament } : result
    },
    submitMatchCommand: (matchId, command, expectedGameKey) =>
      submitMatchCommand(deps, matchId, command, expectedGameKey),
    readMatchProtocol: (matchId, locale, expectedGameKey) =>
      readMatchProtocol(deps, matchId, locale, expectedGameKey),
    admitMatchLive: (matchId) => admitMatchLive(deps, matchId),
  }
}
