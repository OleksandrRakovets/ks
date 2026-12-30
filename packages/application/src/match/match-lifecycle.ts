import type { Clock, MatchId } from '@ks/core'

import { admitMatchLive } from './admit-live'
import type { MatchLifecycle } from './contract'
import { discardMatch } from './discard-match'
import type { MatchRoomClient } from './match-room'
import { readMatch, readMatchProtocol } from './read-match'
import type { MatchArchiveStorage } from './storage/archive-storage'
import { submitMatchCommand } from './submit-command'

export type MatchLifecycleDependencies = {
  clock: Clock
  archives: Pick<MatchArchiveStorage, 'findFinished' | 'findProtocol'>
  matchRoomClient(matchId: MatchId): MatchRoomClient
}

export function createMatchLifecycle(deps: MatchLifecycleDependencies): MatchLifecycle {
  return {
    createRoom: async (input) =>
      (await deps.matchRoomClient(input.matchId).initialize(input))._tag === 'initialized'
        ? 'initialized'
        : 'conflict',
    lockForDiscard: (matchId) => deps.matchRoomClient(matchId).discard(),
    discard: (catalog, matchId, expectedGameKey) => discardMatch(deps, catalog, matchId, expectedGameKey),
    submitCommand: (catalog, matchId, command, expectedGameKey) =>
      submitMatchCommand(deps, catalog, matchId, command, expectedGameKey),
    readMatch: (catalog, matchId, locale, expectedGameKey) =>
      readMatch(deps, catalog, matchId, locale, expectedGameKey),
    readProtocol: (catalog, matchId, locale, expectedGameKey) =>
      readMatchProtocol(deps, catalog, matchId, locale, expectedGameKey),
    readScore: (matchId) => deps.matchRoomClient(matchId).getScore(),
    admit: admitMatchLive,
  }
}
