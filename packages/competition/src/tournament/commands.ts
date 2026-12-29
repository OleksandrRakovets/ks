/** Organizer decisions. Public projections need only ./lifecycle, through ./definitions. */
import type { BySeatNumber, MatchId, Seat, UnixEpochMilliseconds } from '@ks/core'

import { findDownstreamSlots } from './bracket'
import type { EvaluatedTournament, SlotLifecycle, SlotParticipants, TournamentFacts } from './lifecycle'
import { getBracketTemplate } from './templates'

type Slot = Readonly<{ slotNumber: number }>

/** The play the organizer saw, so a stale request cannot touch a later one: the Live Match, or the start
 * time of a console-scored slot. */
type SeenPlay = Readonly<{
  liveMatchId?: MatchId | undefined
  consoleStartedAt?: UnixEpochMilliseconds | undefined
}>

/** Frames won per side; -1 marks a forfeit, such as a no-show. */
type FrameScore = Readonly<{ score: BySeatNumber; matchTargetFrames: number }>

/** The score saved on a playing slot: frames won, and each frame's points when entered. */
type SavedScore = Readonly<{
  framesWonBySeat: BySeatNumber
  manualFrames: ReadonlyArray<BySeatNumber> | null
}>

type Commands = {
  start: Slot
  'edit-table': Slot
  /** Saves the current score of a playing slot. It never finishes the match. */
  'enter-score': Slot & SeenPlay & FrameScore
  /** Ends play with the saved score. `seen` is the one the organizer was shown; both are null until one
   * is saved. */
  finish: Slot &
    SeenPlay &
    Readonly<{ saved: SavedScore | null; seen: SavedScore | null; matchTargetFrames: number }>
  /** Edits a recorded result. */
  'manual-result': Slot & FrameScore
  'clear-result': Slot
  /** Returns a playing slot to ready without a result. */
  discard: Slot & SeenPlay
  'change-targets': Readonly<{ roundTargets: TournamentFacts['roundTargets'] }>
}

type Decision<Reason extends string, Accepted = unknown> =
  | (Readonly<{ ok: true }> & Accepted)
  | Readonly<{ ok: false; reason: Reason }>

type ScoreRefusal = 'target-not-reached' | 'both-at-target' | 'both-forfeited'

/** Why a playing slot cannot finish with its saved score. */
type FinishRefusal =
  | ScoreRefusal
  | 'no-score'
  | 'score-changed'
  | 'score-out-of-range'
  | 'no-live-match'
  | 'slot-changed'

type Result = Readonly<{ winnerSide: Seat; completesTournament: boolean }>

type Decisions = {
  start: Decision<
    'invalid-status' | 'slot-not-ready' | 'live-match-active',
    Readonly<{ participants: SlotParticipants }>
  >
  'edit-table': Decision<'invalid-status' | 'invalid-input'>
  'enter-score': Decision<'no-live-match' | 'slot-changed' | 'score-out-of-range'>
  finish: Decision<FinishRefusal, Result>
  'manual-result': Decision<
    | ScoreRefusal
    | 'invalid-status'
    | 'slot-changed'
    | 'no-live-match'
    | 'downstream-locked'
    | 'score-out-of-range',
    Result
  >
  'clear-result': Decision<'live-match-active' | 'no-result' | 'downstream-locked'>
  discard: Decision<'no-live-match' | 'slot-changed'>
  'change-targets': Decision<'round-started'>
}

export type TournamentCommand<Type extends keyof Commands = keyof Commands> = {
  [K in Type]: Readonly<{ type: K }> & Commands[K]
}[Type]

const ok = { ok: true } as const

type Deciders = {
  [K in keyof Commands]: (tournament: EvaluatedTournament, command: TournamentCommand<K>) => Decisions[K]
}

const decisions: Deciders = {
  start({ status, slots }, { slotNumber }) {
    if (status !== 'active') return reject('invalid-status')
    const slot = slots[slotNumber - 1]

    if (slot?.phase === 'playing') return reject('live-match-active')

    if (slot?.phase !== 'ready') return reject('slot-not-ready')

    return { ok: true, participants: slot.participants }
  },

  'edit-table'({ status, bracketFormat }, { slotNumber }) {
    if (status !== 'active') return reject('invalid-status')

    return getBracketTemplate(bracketFormat).slots[slotNumber - 1] ? ok : reject('invalid-input')
  },

  'enter-score'({ slots }, command) {
    const slot = slots[command.slotNumber - 1]

    if (slot?.phase !== 'playing') return reject('no-live-match')

    if (!isSeenPlay(slot, command)) return reject('slot-changed')

    return isScoreInRange(command) ? ok : reject('score-out-of-range')
  },

  finish(tournament, command) {
    const slot = tournament.slots[command.slotNumber - 1]

    if (slot?.phase !== 'playing') return reject('no-live-match')

    if (!isSeenPlay(slot, command)) return reject('slot-changed')
    const { saved, seen, matchTargetFrames, slotNumber } = command

    if (!saved) return reject('no-score')

    if (!seen || !isSameScore(saved, seen)) return reject('score-changed')
    const score = saved.framesWonBySeat

    if (!isScoreInRange({ score, matchTargetFrames })) return reject('score-out-of-range')
    const winner = decideWinner(score, matchTargetFrames)

    if (!winner.ok) return winner

    return { ...winner, completesTournament: completesTournament(tournament, slotNumber) }
  },

  'manual-result'(tournament, command) {
    if (tournament.status === 'draft' || tournament.status === 'registration') return reject('invalid-status')
    const { slotNumber, score, matchTargetFrames } = command
    const slot = tournament.slots[slotNumber - 1]

    // Play ends only through `finish`.
    if (slot?.phase !== 'completed')
      return reject(slot?.phase === 'playing' ? 'slot-changed' : 'no-live-match')

    if (!isScoreInRange(command)) return reject('score-out-of-range')
    const winner = decideWinner(score, matchTargetFrames)

    if (!winner.ok) return winner

    if (winner.winnerSide !== slot.winnerSide && !canChangeSlotOutcome(tournament, slotNumber))
      return reject('downstream-locked')

    return { ...winner, completesTournament: completesTournament(tournament, slotNumber) }
  },

  'clear-result'(tournament, { slotNumber }) {
    const slot = tournament.slots[slotNumber - 1]

    if (slot?.phase !== 'completed')
      return reject(slot?.phase === 'playing' ? 'live-match-active' : 'no-result')

    return canChangeSlotOutcome(tournament, slotNumber) ? ok : reject('downstream-locked')
  },

  discard({ slots }, command) {
    const slot = slots[command.slotNumber - 1]

    if (slot?.phase !== 'playing') return reject('no-live-match')

    return isSeenPlay(slot, command) ? ok : reject('slot-changed')
  },

  'change-targets'({ bracketFormat, roundTargets, slots }, command) {
    const started = getBracketTemplate(bracketFormat).slots.some(({ slotNumber, roundKey }) => {
      const phase = slots[slotNumber - 1]?.phase
      const target = command.roundTargets[roundKey]

      return (
        (phase === 'playing' || phase === 'completed') &&
        target !== undefined &&
        target !== roundTargets[roundKey]
      )
    })

    return started ? reject('round-started') : ok
  },
}

/** Judges an organizer command against the state the caller read; the guarded write remains authoritative. */
export function decideTournamentCommand<Type extends keyof Commands>(
  tournament: EvaluatedTournament,
  command: TournamentCommand<Type>,
): Decisions[Type] {
  return decisions[command.type](tournament, command)
}

/** Guards winner flips and clears, not score edits that preserve the winner. */
export function canChangeSlotOutcome(
  { bracketFormat, slots }: EvaluatedTournament,
  slotNumber: number,
): boolean {
  if (slots[slotNumber - 1]?.phase !== 'completed') return false

  return findDownstreamSlots(bracketFormat, slotNumber).every((n) => {
    const phase = slots[n - 1]?.phase

    return phase !== 'playing' && phase !== 'completed'
  })
}

/** Whether a result on this playable slot leaves the tournament complete. Every other slot feeds the Final,
 * which is the last one, so no other result can finish an open bracket. */
export function completesTournament({ bracket }: EvaluatedTournament, slotNumber: number): boolean {
  return !!bracket && (bracket.isComplete || slotNumber === bracket.slots.length)
}

function isScoreInRange({ score, matchTargetFrames }: FrameScore) {
  return [score.A, score.B].every((frames) => frames >= -1 && frames <= matchTargetFrames)
}

function isSameScore(a: SavedScore, b: SavedScore) {
  const flat = ({ framesWonBySeat, manualFrames }: SavedScore) =>
    [framesWonBySeat, ...(manualFrames ?? [])].map(({ A, B }) => `${A}:${B}`).join()

  return flat(a) === flat(b)
}

/** A score names a winner only when exactly one side reached the target or exactly one side forfeited. */
function decideWinner({ A, B }: BySeatNumber, matchTargetFrames: number) {
  if (A === -1 && B === -1) return reject('both-forfeited')

  if (A === -1 || B === -1) return { ok: true, winnerSide: A === -1 ? 'B' : 'A' } as const

  if (A >= matchTargetFrames && B >= matchTargetFrames) return reject('both-at-target')

  if (A < matchTargetFrames && B < matchTargetFrames) return reject('target-not-reached')

  return { ok: true, winnerSide: A > B ? 'A' : 'B' } as const
}

function isSeenPlay(
  slot: Extract<SlotLifecycle, { phase: 'playing' }>,
  { liveMatchId, consoleStartedAt }: SeenPlay,
) {
  // A command naming both kinds of play is rejected: callers act on whichever identifier they find.
  return slot.mode === 'live'
    ? slot.liveMatchId === liveMatchId && consoleStartedAt === undefined
    : slot.startedAt === consoleStartedAt && liveMatchId === undefined
}

function reject<Reason extends string>(reason: Reason) {
  return { ok: false, reason } as const
}
