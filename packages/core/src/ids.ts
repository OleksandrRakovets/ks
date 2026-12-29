import { ulid } from 'ulid'
import * as v from 'valibot'

import type { Brand } from './brand'

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/

export type GuestPlayerId = Brand<string, 'GuestPlayerId'>

export type VerifiedPlayerId = Brand<string, 'VerifiedPlayerId'>

export type PlayerRef = Brand<string, 'PlayerRef'>

export type MatchId = Brand<string, 'MatchId'>

export type CommandId = Brand<string, 'CommandId'>

function toBrand<B extends string>(value: string): Brand<string, B> {
  // SAFETY: Brand only adds a phantom marker; the enclosing Valibot pipeline validates the string first.
  return value as Brand<string, B>
}

function ulidBranded<B extends string>() {
  return v.pipe(
    v.string(),
    v.regex(ULID_RE),
    v.transform((value) => toBrand<B>(value)),
  )
}

export const GuestPlayerId = ulidBranded<'GuestPlayerId'>()

export const VerifiedPlayerId = ulidBranded<'VerifiedPlayerId'>()

export const PlayerRef = v.pipe(
  v.string(),
  v.regex(/^(gp|vp)_[0-9A-HJKMNP-TV-Z]{26}$/),
  v.transform((value) => toBrand<'PlayerRef'>(value)),
)

export const MatchId = ulidBranded<'MatchId'>()

export const TournamentId = ulidBranded<'TournamentId'>()

export type TournamentId = v.InferOutput<typeof TournamentId>

export const TournamentParticipantId = ulidBranded<'TournamentParticipantId'>()

export type TournamentParticipantId = v.InferOutput<typeof TournamentParticipantId>

export function newTournamentId(): TournamentId {
  return v.parse(TournamentId, ulid())
}

export function newTournamentParticipantId(): TournamentParticipantId {
  return v.parse(TournamentParticipantId, ulid())
}

export const CommandId = ulidBranded<'CommandId'>()

export function newGuestPlayerId(): GuestPlayerId {
  return v.parse(GuestPlayerId, ulid())
}

export function newMatchId(): MatchId {
  return v.parse(MatchId, ulid())
}

export function newCommandId(): CommandId {
  return v.parse(CommandId, ulid())
}

export function formatPlayerRef(kind: 'gp' | 'vp', id: string): PlayerRef {
  return v.parse(PlayerRef, `${kind}_${id}`)
}
