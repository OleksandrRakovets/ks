import { opponentOf, type Seat, TournamentEntrantId } from '@ks/core'
import * as v from 'valibot'

import {
  type BracketFormatKey,
  BracketSeedAssignments,
  type BracketTemplate,
  type EvaluatedBracket,
  type EvaluatedBracketSlot,
  RecordedSlotOutcome,
  type ResolvedSlotSide,
  type SlotDestination,
  type TournamentStanding,
} from './contracts'
import { getBracketTemplate, InvalidBracketError } from './templates'

export type BracketDrawOptions =
  | { readonly mode: 'manual' }
  | { readonly mode: 'random'; readonly random?: () => number }
  | { readonly mode: 'seeded'; readonly seededCount: number; readonly random?: () => number }

/** Manual draws preserve input order. Seeded draws shuffle only the unranked suffix. */
export function createBracketDraw(
  format: BracketFormatKey,
  entrantIds: readonly TournamentEntrantId[],
  options: BracketDrawOptions,
): BracketSeedAssignments {
  const template = getBracketTemplate(format)

  if (!v.is(v.array(TournamentEntrantId), entrantIds)) throw new InvalidBracketError('Invalid entrant ID')
  validateEntrants(template, entrantIds)
  const draw = [...entrantIds]

  switch (options.mode) {
    case 'manual':
      break
    case 'seeded':
    case 'random': {
      const start = options.mode === 'seeded' ? options.seededCount : 0

      if (!Number.isInteger(start) || start < 0 || start > draw.length)
        throw new InvalidBracketError(`Invalid seeded count ${start}`)
      const random = options.random ?? Math.random

      for (let i = draw.length - 1; i > start; i--) {
        const j = start + Math.floor(random() * (i - start + 1))

        if (!(j >= start && j <= i)) throw new InvalidBracketError('Random sample must be in [0, 1)')
        ;[draw[i], draw[j]] = [draw[j]!, draw[i]!]
      }

      break
    }

    default:
      throw new InvalidBracketError('Unknown draw mode')
  }

  return Array.from({ length: template.size }, (_, i) => draw[i] ?? null)
}

/** Throws InvalidBracketError for malformed draws or duplicate, unknown or unplayable results.
 * Manual overrides may put a BYE at any seed, including both sides of an opening slot.
 * Slots are topologically numbered, so outcome input order does not matter. */
export function evaluateBracket(
  format: BracketFormatKey,
  seeds: BracketSeedAssignments,
  outcomes: readonly RecordedSlotOutcome[],
): EvaluatedBracket {
  const template = getBracketTemplate(format)

  if (!v.is(BracketSeedAssignments, seeds) || seeds.length !== template.size)
    throw new InvalidBracketError(`Invalid seeds for ${format}`)
  validateEntrants(
    template,
    seeds.filter((id) => id !== null),
  )

  if (!v.is(v.array(RecordedSlotOutcome), outcomes)) throw new InvalidBracketError('Malformed outcome')
  const recorded = new Map<number, Seat>()

  for (const { slotNumber, winnerSide } of outcomes) {
    if (slotNumber > template.slots.length || recorded.has(slotNumber))
      throw new InvalidBracketError(`Unknown or duplicate slot ${slotNumber}`)
    recorded.set(slotNumber, winnerSide)
  }

  const standings: TournamentStanding[] = []
  const feeds = { A: new Map<number, ResolvedSlotSide>(), B: new Map<number, ResolvedSlotSide>() }

  function route(destination: SlotDestination, side: ResolvedSlotSide) {
    if (destination.kind === 'slot') feeds[destination.side].set(destination.slot, side)
    else if (side.kind === 'entrant')
      standings.push({ entrantId: side.entrantId, seed: side.seed, place: destination.place })
  }

  function seeded(seed: number): ResolvedSlotSide {
    const entrantId = seeds[seed - 1]

    return entrantId ? { kind: 'entrant', entrantId, seed } : { kind: 'bye' }
  }

  const slots = template.slots.map(({ initialSeeds, winnerTo, loserTo, ...slot }): EvaluatedBracketSlot => {
    const { slotNumber } = slot
    const A = initialSeeds ? seeded(initialSeeds[0]) : feeds.A.get(slotNumber)!
    const B = initialSeeds ? seeded(initialSeeds[1]) : feeds.B.get(slotNumber)!
    const sides = { A, B }
    let winnerSide = recorded.get(slotNumber) ?? null

    if (winnerSide !== null && (A.kind !== 'entrant' || B.kind !== 'entrant'))
      throw new InvalidBracketError(`Unplayable slot ${slotNumber}`)
    let status: EvaluatedBracketSlot['status']

    if (A.kind === 'pending' || B.kind === 'pending') status = 'waiting'
    else if (A.kind === 'bye' || B.kind === 'bye') {
      status = 'bye'
      winnerSide = A.kind === 'entrant' ? 'A' : B.kind === 'entrant' ? 'B' : null
    } else status = winnerSide === null ? 'ready' : 'completed'

    const winner: ResolvedSlotSide = winnerSide
      ? sides[winnerSide]
      : status === 'bye'
        ? A
        : { kind: 'pending', fromSlot: slotNumber, outcome: 'winner' }

    const loser: ResolvedSlotSide = winnerSide
      ? sides[opponentOf(winnerSide)]
      : status === 'bye'
        ? B
        : { kind: 'pending', fromSlot: slotNumber, outcome: 'loser' }

    route(winnerTo, winner)
    route(loserTo, loser)

    return {
      ...slot,
      sides,
      status,
      winnerSide,
      winnerEntrantId: winner.kind === 'entrant' ? winner.entrantId : null,
      loserEntrantId: loser.kind === 'entrant' ? loser.entrantId : null,
    }
  })

  standings.sort((a, b) => a.place.from - b.place.from || a.seed - b.seed)

  return {
    format,
    slots,
    standings,
    isComplete: slots.every((s) => s.status === 'completed' || s.status === 'bye'),
  }
}

export function findDownstreamSlots(format: BracketFormatKey, slotNumber: number): readonly number[] {
  const reachable = new Set<number>()

  for (const slot of getBracketTemplate(format).slots) {
    if (slot.slotNumber !== slotNumber && !reachable.has(slot.slotNumber)) continue

    for (const target of [slot.winnerTo, slot.loserTo]) if (target.kind === 'slot') reachable.add(target.slot)
  }

  return [...reachable].sort((a, b) => a - b)
}

/** Guards winner flips and clears, not score edits that preserve the winner. */
export function canChangeSlotOutcome(
  format: BracketFormatKey,
  seeds: BracketSeedAssignments,
  outcomes: readonly RecordedSlotOutcome[],
  activeSlotNumbers: Iterable<number>,
  slotNumber: number,
): boolean {
  const { slots } = evaluateBracket(format, seeds, outcomes)

  const active = new Set(activeSlotNumbers)

  if (active.has(slotNumber) || slots[slotNumber - 1]?.status !== 'completed') return false

  return findDownstreamSlots(format, slotNumber).every(
    (n) => !active.has(n) && slots[n - 1]?.status !== 'completed',
  )
}

/** Longest remaining path through either result, counting this slot and the Final. */
export function slotCriticalDepth(format: BracketFormatKey, slotNumber: number): number {
  const slot = getBracketTemplate(format).slots[slotNumber - 1]

  if (!slot) throw new InvalidBracketError(`Unknown slot ${slotNumber} in ${format}`)

  function depth(target: SlotDestination): number {
    return target.kind === 'slot' ? slotCriticalDepth(format, target.slot) : 0
  }

  return 1 + Math.max(depth(slot.winnerTo), depth(slot.loserTo))
}

export function sortReadySlotsForDispatch(
  format: BracketFormatKey,
  evaluated: EvaluatedBracket,
): readonly EvaluatedBracketSlot[] {
  if (format !== evaluated.format) throw new InvalidBracketError('Mismatched dispatch format')

  return evaluated.slots
    .filter((slot) => slot.status === 'ready')
    .sort(
      (a, b) =>
        slotCriticalDepth(format, b.slotNumber) - slotCriticalDepth(format, a.slotNumber) ||
        Number(b.section === 'lower') - Number(a.section === 'lower') ||
        a.slotNumber - b.slotNumber,
    )
}

function validateEntrants(template: BracketTemplate, ids: readonly TournamentEntrantId[]) {
  if (
    ids.length < template.minEntrants ||
    ids.length > template.maxEntrants ||
    new Set(ids).size !== ids.length
  )
    throw new InvalidBracketError(
      `Expected ${template.minEntrants}–${template.maxEntrants} unique entrants for ${template.key}`,
    )
}
