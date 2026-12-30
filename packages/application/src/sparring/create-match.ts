import * as v from 'valibot'

import type { MatchRoomInitializationInput } from '../match/match-room'
import { splitGuestDisplayName } from '../player/participant'
import { CreateSparringMatchInput, type CreateSparringMatchResult } from './contract'
import type { SparringDependencies } from './sparring-application'

export async function createMatch(
  deps: SparringDependencies,
  input: CreateSparringMatchInput,
): Promise<CreateSparringMatchResult> {
  const parsed = v.safeParse(CreateSparringMatchInput, input)

  if (!parsed.success) return { ok: false, reason: 'invalid-input' }
  const { playerNames, ...definition } = parsed.output
  const matchId = deps.newMatchId()
  const controlSecret = deps.newControlSecret()
  const createdAt = deps.clock.nowMs()

  const [seatAPlayerRef, seatBPlayerRef] = await Promise.all([
    deps.players.ensureGuestRef(splitGuestDisplayName(playerNames.A)),
    deps.players.ensureGuestRef(splitGuestDisplayName(playerNames.B)),
  ])

  const request: MatchRoomInitializationInput = { ...definition, matchId, controlSecret, createdAt }

  await deps.matches.beginCreation({
    matchId,
    gameKey: request.gameKey,
    participantRefs: { A: seatAPlayerRef, B: seatBPlayerRef },
    createdAt,
  })

  if ((await deps.lifecycle.createRoom(request)) === 'conflict')
    return { ok: false, reason: 'initialization-conflict' }
  await deps.matches.activate(matchId)

  return { ok: true, matchId }
}
