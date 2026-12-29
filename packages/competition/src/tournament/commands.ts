/** Organizer decisions. Public projections need only ./lifecycle, through ./definitions. */
import type { MatchId, Seat, UnixEpochMilliseconds } from '@ks/core'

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

type Commands = {
  start: Slot
  'edit-table': Slot
  /** Name the play the result ends; omit it to edit a result. */
  'manual-result': Slot & SeenPlay & Readonly<{ winnerSide: Seat }>
  'clear-result': Slot
  /** Returns a playing slot to ready without a result. */
  discard: Slot & SeenPlay
  'change-targets': Readonly<{ roundTargets: TournamentFacts['roundTargets'] }>
}

type Decision<Reason extends string, Accepted = unknown> =
  | (Readonly<{ ok: true }> & Accepted)
  | Readonly<{ ok: false; reason: Reason }>

type Decisions = {
  start: Decision<
    'invalid-status' | 'slot-not-ready' | 'live-match-active',
    Readonly<{ participants: SlotParticipants }>
  >
  'edit-table': Decision<'invalid-status' | 'invalid-input'>
  'manual-result': Decision<
    'invalid-status' | 'slot-changed' | 'no-live-match' | 'downstream-locked',
    Readonly<{ completesTournament: boolean }>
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

  'manual-result'(tournament, command) {
    if (tournament.status === 'draft' || tournament.status === 'registration') return reject('invalid-status')
    const { slotNumber, winnerSide } = command
    const slot = tournament.slots[slotNumber - 1]

    if (command.liveMatchId !== undefined || command.consoleStartedAt !== undefined) {
      if (slot?.phase !== 'playing' || !isSeenPlay(slot, command)) return reject('slot-changed')
    } else if (slot?.phase !== 'completed')
      return reject(slot?.phase === 'playing' ? 'slot-changed' : 'no-live-match')
    else if (winnerSide !== slot.winnerSide && !canChangeSlotOutcome(tournament, slotNumber))
      return reject('downstream-locked')

    return { ok: true, completesTournament: completesTournament(tournament, slotNumber) }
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
