import type { CreateMatchRequest } from '@ks/competition'
import type { MatchCreationDefinition } from '@ks/competition/definitions'
import type { TournamentId } from '@ks/core'
import * as v from 'valibot'

import type { MatchRoomInitializationInput } from '../match/match-room'
import { splitGuestDisplayName } from '../player/participant'
import type { PlayerName } from '../player/storage/records'
import { CreateSparringMatchInput, type CreateSparringMatchResult } from './contract'
import type { SparringDependencies } from './sparring-application'

export async function createMatch(
  deps: SparringDependencies,
  input: CreateSparringMatchInput,
): Promise<CreateSparringMatchResult> {
  const parsed = v.safeParse(CreateSparringMatchInput, input)

  if (!parsed.success) return { ok: false, reason: 'invalid-input' }
  const { playerNames, ...definition } = parsed.output

  return initializeMatch(
    deps,
    definition,
    splitGuestDisplayName(playerNames.A),
    splitGuestDisplayName(playerNames.B),
  )
}

export async function initializeMatch(
  deps: SparringDependencies,
  requestInput: MatchCreationDefinition,
  a: PlayerName,
  b: PlayerName,
  tournamentId?: TournamentId,
): Promise<CreateSparringMatchResult> {
  const matchId = deps.newMatchId()
  const controlSecret = deps.newControlSecret()
  const createdAt = deps.clock.nowMs()

  const [seatAPlayerRef, seatBPlayerRef] = await Promise.all([
    deps.players.ensureGuestRef(a),
    deps.players.ensureGuestRef(b),
  ])

  const participants: CreateMatchRequest['participants'] = [
    { seat: 'A', playerRef: seatAPlayerRef },
    { seat: 'B', playerRef: seatBPlayerRef },
  ]

  const request: MatchRoomInitializationInput = {
    ...requestInput,
    participants,
    matchId,
    controlSecret,
    createdAt,
    ...(tournamentId !== undefined && { tournamentId }),
  }

  await deps.matches.beginCreation({
    matchId,
    gameKey: request.gameKey,
    participantRefs: { A: seatAPlayerRef, B: seatBPlayerRef },
    createdAt,
  })
  const result = await deps.matchRoomClient(matchId).initialize(request)

  if (result._tag === 'initialization-conflict') return { ok: false, reason: 'initialization-conflict' }
  await deps.matches.activate(matchId)

  return { ok: true, matchId }
}
