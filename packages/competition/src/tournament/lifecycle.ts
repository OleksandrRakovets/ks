import type { MatchId, Seat, TournamentParticipantId, UnixEpochMilliseconds } from '@ks/core'

import { evaluateBracket } from './bracket'
import type {
  BracketFormatKey,
  BracketRoundKey,
  BracketSeedAssignments,
  EvaluatedBracket,
  EvaluatedBracketSlot,
} from './contracts'
import { InvalidBracketError } from './templates'

export type SlotParticipants = Readonly<Record<Seat, TournamentParticipantId>>

/** Where one slot stands. `playing` is scored either in a Live Match or only in the organizer console. */
export type SlotLifecycle =
  | Readonly<{ phase: 'waiting' }>
  | Readonly<{ phase: 'bye' }>
  | Readonly<{ phase: 'ready'; participants: SlotParticipants }>
  | Readonly<{ phase: 'playing'; mode: 'live'; liveMatchId: MatchId }>
  | Readonly<{ phase: 'playing'; mode: 'console'; startedAt: UnixEpochMilliseconds }>
  | Readonly<{ phase: 'completed'; winnerSide: Seat }>

/** The stored tournament state that decides every slot's lifecycle. */
export type TournamentFacts = Readonly<{
  /** `draft` is private; `registration` is public and takes participants; both end when play starts. */
  status: 'draft' | 'registration' | 'active' | 'finished'
  bracketFormat: BracketFormatKey
  drawSeeds: BracketSeedAssignments | null
  roundTargets: Readonly<Partial<Record<BracketRoundKey, number>>>
  /** Only slots that have been written; a result outlives its Live Match link. A started slot without a
   * result or a Live Match is scored in the console. */
  slots: ReadonlyArray<
    Readonly<{
      slotNumber: number
      winnerSide: Seat | null
      liveMatchId: MatchId | null
      startedAt: UnixEpochMilliseconds | null
    }>
  >
}>

export type EvaluatedTournament = Pick<TournamentFacts, 'status' | 'bracketFormat' | 'roundTargets'> &
  Readonly<{
    /** Null until a draw exists. */
    bracket: EvaluatedBracket | null
    /** Index i holds slot i + 1; empty until a draw exists. */
    slots: ReadonlyArray<SlotLifecycle>
  }>

/** Evaluates the bracket once. Throws InvalidBracketError for unplayable results, and for play on a waiting
 * or BYE slot of the draw; rows outside the draw's slots get no lifecycle. */
export function evaluateTournament({
  status,
  bracketFormat,
  drawSeeds,
  roundTargets,
  slots: slotRecords,
}: TournamentFacts): EvaluatedTournament {
  const bracket = drawSeeds
    ? evaluateBracket(
        bracketFormat,
        drawSeeds,
        slotRecords.flatMap(({ slotNumber, winnerSide }) => (winnerSide ? [{ slotNumber, winnerSide }] : [])),
      )
    : null

  const slots =
    bracket?.slots.map((slot) =>
      slotLifecycle(
        slot,
        slotRecords.find((record) => record.slotNumber === slot.slotNumber),
      ),
    ) ?? []

  return { status, bracketFormat, roundTargets, bracket, slots }
}

function slotLifecycle(
  { slotNumber, status, winnerSide, sides: { A, B } }: EvaluatedBracketSlot,
  record: TournamentFacts['slots'][number] | undefined,
): SlotLifecycle {
  if (status === 'completed') {
    if (winnerSide === null) throw new InvalidBracketError(`Completed slot ${slotNumber} without a winner`)

    return { phase: 'completed', winnerSide }
  }

  const liveMatchId = record?.liveMatchId ?? null
  const startedAt = record?.startedAt ?? null

  if (status === 'ready' && A.kind === 'participant' && B.kind === 'participant') {
    if (liveMatchId !== null) return { phase: 'playing', mode: 'live', liveMatchId }

    if (startedAt !== null) return { phase: 'playing', mode: 'console', startedAt }

    return { phase: 'ready', participants: { A: A.participantId, B: B.participantId } }
  }

  if (liveMatchId !== null || startedAt !== null)
    throw new InvalidBracketError(`Play on unplayable slot ${slotNumber}`)

  return { phase: status === 'bye' ? 'bye' : 'waiting' }
}
