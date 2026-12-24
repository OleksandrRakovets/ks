import type { MatchId, Seat, TournamentEntrantId } from '@ks/core'

import { evaluateBracket } from './bracket'
import type {
  BracketFormatKey,
  BracketRoundKey,
  BracketSeedAssignments,
  EvaluatedBracket,
  EvaluatedBracketSlot,
} from './contracts'
import { InvalidBracketError } from './templates'

export type SlotEntrants = Readonly<Record<Seat, TournamentEntrantId>>

/** Where one slot stands. A console-scored slot will be a second `playing` mode. */
export type SlotLifecycle =
  | Readonly<{ phase: 'waiting' }>
  | Readonly<{ phase: 'bye' }>
  | Readonly<{ phase: 'ready'; entrants: SlotEntrants }>
  | Readonly<{ phase: 'playing'; mode: 'live'; liveMatchId: MatchId }>
  | Readonly<{ phase: 'completed'; winnerSide: Seat }>

/** The stored tournament state that decides every slot's lifecycle. */
export type TournamentFacts = Readonly<{
  status: 'draft' | 'active' | 'finished'
  bracketFormat: BracketFormatKey
  drawSeeds: BracketSeedAssignments | null
  roundTargets: Readonly<Partial<Record<BracketRoundKey, number>>>
  /** Only slots that have been written; a result outlives its Live Match link. */
  matches: readonly Readonly<{ slotNumber: number; winnerSide: Seat | null; liveMatchId: MatchId | null }>[]
}>

export type EvaluatedTournament = Pick<TournamentFacts, 'status' | 'bracketFormat' | 'roundTargets'> &
  Readonly<{
    /** Null until a draw exists. */
    bracket: EvaluatedBracket | null
    /** Index i holds slot i + 1; empty until a draw exists. */
    slots: readonly SlotLifecycle[]
  }>

/** Evaluates the bracket once. Throws InvalidBracketError for unplayable results, and for a Live Match on a
 * waiting or BYE slot of the draw; rows outside the draw's slots get no lifecycle. */
export function evaluateTournament({
  status,
  bracketFormat,
  drawSeeds,
  roundTargets,
  matches,
}: TournamentFacts): EvaluatedTournament {
  const bracket = drawSeeds
    ? evaluateBracket(
        bracketFormat,
        drawSeeds,
        matches.flatMap(({ slotNumber, winnerSide }) => (winnerSide ? [{ slotNumber, winnerSide }] : [])),
      )
    : null

  const slots =
    bracket?.slots.map((slot) =>
      slotLifecycle(slot, matches.find((match) => match.slotNumber === slot.slotNumber)?.liveMatchId ?? null),
    ) ?? []

  return { status, bracketFormat, roundTargets, bracket, slots }
}

function slotLifecycle(
  { slotNumber, status, winnerSide, sides: { A, B } }: EvaluatedBracketSlot,
  liveMatchId: MatchId | null,
): SlotLifecycle {
  if (status === 'completed') return { phase: 'completed', winnerSide: winnerSide! }

  if (status === 'ready' && A.kind === 'entrant' && B.kind === 'entrant')
    return liveMatchId
      ? { phase: 'playing', mode: 'live', liveMatchId }
      : { phase: 'ready', entrants: { A: A.entrantId, B: B.entrantId } }

  if (liveMatchId) throw new InvalidBracketError(`Live Match on unplayable slot ${slotNumber}`)

  return { phase: status === 'bye' ? 'bye' : 'waiting' }
}
