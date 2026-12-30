import { ProtocolEntries } from '@ks/competition'
import { MatchId, newCommandId, PlayerRef, UnixEpochMilliseconds } from '@ks/core'
import * as v from 'valibot'

import type { MatchRoomArchiveTransfer, MatchRoomClient } from './match-room'

export const matchId = v.parse(MatchId, '01ARZ3NDEKTSV4RRFFQ69G5FAV')

export const playerRefA = v.parse(PlayerRef, 'gp_01ARZ3NDEKTSV4RRFFQ69G5FAA')

export const playerRefB = v.parse(PlayerRef, 'gp_01ARZ3NDEKTSV4RRFFQ69G5FAB')

export const participants = {
  A: { displayName: 'Alice Alpha', shortDisplayName: 'A. Alpha' },
  B: { displayName: 'Bob Beta', shortDisplayName: 'B. Beta' },
}

export const createdAt = v.parse(UnixEpochMilliseconds, 1_700_000_000_000)

export const state = {
  matchId,
  gameKey: 'free-pyramid' as const,
  targets: { frameTargetPointsBySeat: { A: 8, B: 8 }, matchTargetFrames: 1 },
  status: 'active' as const,
  winnerSeat: null,
  currentFrameIndex: 1,
  framesWonBySeat: { A: 0, B: 0 },
  frames: [{ frameIndex: 1, breakerSeat: 'A' as const, pointsBySeat: { A: 0, B: 0 } }],
}

const endedAt = v.parse(UnixEpochMilliseconds, 1_700_000_001_000)

const commenceCommandId = newCommandId()

const concedeCommandId = newCommandId()

/** The Protocol MatchRoom stores for commencement by A and a match-ending concession by B. */
const protocolEntries = v.parse(ProtocolEntries, [
  {
    acceptedSeq: 1,
    entryIndex: 0,
    causedByCommandId: commenceCommandId,
    acceptedAt: v.parse(UnixEpochMilliseconds, 1_700_000_000_500),
    gameKey: 'free-pyramid',
    frameIndex: 1,
    source: 'player',
    entryType: 'player-command',
    seat: 'A',
    body: { commandType: 'frame.commence' },
  },
  {
    acceptedSeq: 2,
    entryIndex: 0,
    causedByCommandId: concedeCommandId,
    acceptedAt: endedAt,
    gameKey: 'free-pyramid',
    frameIndex: 1,
    source: 'player',
    entryType: 'frame-conceded',
    seat: 'B',
    scoreAfter: { A: 0, B: 0 },
    body: {},
  },
  {
    acceptedSeq: 2,
    entryIndex: 1,
    causedByCommandId: concedeCommandId,
    acceptedAt: endedAt,
    gameKey: 'free-pyramid',
    frameIndex: 1,
    source: 'system',
    entryType: 'frame-awarded',
    seat: 'A',
    scoreAfter: { A: 0, B: 0 },
    body: { winReason: 'conceded' },
  },
  {
    acceptedSeq: 2,
    entryIndex: 2,
    causedByCommandId: concedeCommandId,
    acceptedAt: endedAt,
    gameKey: 'free-pyramid',
    frameIndex: 1,
    source: 'system',
    entryType: 'match-ended',
    seat: 'A',
    body: {},
  },
])

export const transfer: MatchRoomArchiveTransfer = {
  matchId,
  gameKey: 'free-pyramid',
  createdAt,
  sourceLatestSeq: 2,
  endedAt,
  protocolEntries,
  finalState: {
    ...state,
    status: 'finished',
    winnerSeat: 'A',
    framesWonBySeat: { A: 1, B: 0 },
    frames: state.frames.map((frame) => ({ ...frame, winnerSeat: 'A' })),
  },
  gameResult: null,
}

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
