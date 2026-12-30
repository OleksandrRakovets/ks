import { expect } from 'bun:test'

import { projectMatchScore } from '@ks/competition'
import { FixedClock } from '@ks/core'

import { createMatchLifecycle, type MatchLifecycleDependencies } from '../match/match-lifecycle'
import type { MatchRoomClient } from '../match/match-room'
import { createdAt, matchId, playerRefA, playerRefB, transfer } from '../match/match.fixtures'
import { createSparringApplication, type SparringDependencies } from './sparring-application'

export {
  createdAt,
  matchId,
  participants,
  playerRefA,
  playerRefB,
  state,
  transfer,
} from '../match/match.fixtures'

export const participantRecords = {
  A: {
    playerRef: playerRefA,
    names: {
      uk: { firstName: 'Аліса', lastName: 'Альфа' },
      en: { firstName: 'Alice', lastName: 'Alpha' },
    },
  },
  B: {
    playerRef: playerRefB,
    names: {
      uk: { firstName: 'Боб', lastName: 'Бета' },
      en: { firstName: 'Bob', lastName: 'Beta' },
    },
  },
}

const clock = new FixedClock(new Date(createdAt), 'Europe/Kyiv')

export function selectedClient(overrides: Partial<MatchRoomClient> = {}): MatchRoomClient {
  const unexpected = async (): Promise<never> => {
    throw new Error('Unexpected MatchRoom call')
  }

  return {
    initialize: unexpected,
    discard: unexpected,
    getControls: unexpected,
    getProtocol: unexpected,
    getScore: unexpected,
    submitCommand: unexpected,
    prepareArchive: unexpected,
    ...overrides,
  }
}

export function sparring(...args: Parameters<typeof sparringDependencies>) {
  return createSparringApplication(sparringDependencies(...args))
}

export function sparringDependencies(
  room: MatchRoomClient,
  events: Array<string> = [],
  options: {
    initialStatus?: 'active' | 'finished' | 'discarded'
    overrides?: Partial<Omit<SparringDependencies, 'players' | 'matches' | 'lifecycle'>>
    players?: Partial<SparringDependencies['players']>
    matches?: Partial<SparringDependencies['matches']>
    archives?: Partial<MatchLifecycleDependencies['archives']>
    matchRoomClient?: MatchLifecycleDependencies['matchRoomClient']
  } = {},
): SparringDependencies {
  let status = options.initialStatus ?? ('active' as const)
  let discardedAt = transfer.endedAt

  const matchRecord = () => {
    const identity = {
      matchId,
      gameKey: 'free-pyramid' as const,
      createdAt,
      participantRefs: { A: playerRefA, B: playerRefB },
    }

    return status === 'finished'
      ? {
          ...identity,
          status,
          endedAt: transfer.endedAt,
          finalSourceLatestSeq: transfer.sourceLatestSeq,
          finalScore: projectMatchScore(transfer.finalState),
        }
      : status === 'discarded'
        ? { ...identity, status, endedAt: discardedAt }
        : { ...identity, status }
  }

  const selectedClock = options.overrides?.clock ?? clock

  return {
    clock,
    newMatchId: () => matchId,
    newControlSecret: () => 'control-secret-1234567890',
    players: {
      ensureGuestRef: async (name) => (name.firstName === 'A' ? playerRefA : playerRefB),
      readParticipant: async (playerRef) => ({
        playerRef,
        names: null,
      }),
      ...options.players,
    },
    matches: {
      listLive: async () => [],
      listFinished: async () => [],
      findFinishedTime: async () => null,
      findMatch: async () => matchRecord(),
      listMatches: async () => [matchRecord()],
      beginCreation: async () => {
        events.push('begin')
      },
      activate: async () => {
        events.push('activate')
        status = 'active'
      },
      finish: async () => {
        events.push('finish')
        status = 'finished'
      },
      markDiscarded: async (_matchId, endedAt) => {
        events.push('discard')
        status = 'discarded'
        discardedAt = endedAt
      },
      ...options.matches,
    },
    lifecycle: createMatchLifecycle({
      clock: selectedClock,
      archives: {
        findFinished: async () => ({
          sourceLatestSeq: transfer.sourceLatestSeq,
          state: transfer.finalState,
          gameResult: null,
        }),
        findProtocol: async () => ({
          sourceLatestSeq: transfer.sourceLatestSeq,
          protocolVersion: 1,
          entries: transfer.protocolEntries,
          state: transfer.finalState,
          gameResult: null,
        }),
        ...options.archives,
      },
      matchRoomClient:
        options.matchRoomClient ??
        ((selectedMatchId) => {
          expect(selectedMatchId).toBe(matchId)

          return room
        }),
    }),
    ...options.overrides,
  }
}
