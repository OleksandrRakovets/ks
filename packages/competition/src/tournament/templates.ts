import type {
  BracketFormatKey,
  BracketRoundKey,
  BracketRoundTemplate,
  BracketSection,
  BracketSlotTemplate,
  BracketTemplate,
  SlotDestination,
} from './contracts'

export class InvalidBracketError extends Error {
  override name = 'InvalidBracketError'
}

export function getBracketTemplate(key: BracketFormatKey): BracketTemplate {
  const template = templates.find((t) => t.key === key)

  if (!template) throw new InvalidBracketError(`Unknown format ${key}`)

  return template
}

/** Reads one slot, by its number, from a list that holds slot i + 1 at index i. */
export function slotAt<Slot>(slots: ReadonlyArray<Slot>, slotNumber: number): Slot {
  const slot = slots[slotNumber - 1]

  if (slot === undefined) throw new InvalidBracketError(`Unknown slot ${slotNumber} of ${slots.length}`)

  return slot
}

export function listBracketTemplates(): ReadonlyArray<BracketTemplate> {
  return templates
}

export function compatibleBracketFormats(participantCount: number): ReadonlyArray<BracketFormatKey> {
  return templates.flatMap((t) =>
    Number.isInteger(participantCount) &&
    participantCount >= t.minParticipants &&
    participantCount <= t.maxParticipants
      ? [t.key]
      : [],
  )
}

function place(from: number, to = from): SlotDestination {
  return { kind: 'place', place: { from, to } }
}

function paired(first: number, index: number): SlotDestination {
  return { kind: 'slot', slot: first + Math.floor(index / 2), side: index % 2 === 0 ? 'A' : 'B' }
}

function build(
  key: BracketFormatKey,
  size: BracketTemplate['size'],
  playoffSize: BracketTemplate['playoffSize'],
  crossovers: ReadonlyArray<number> = [],
): BracketTemplate {
  const slots: Array<BracketSlotTemplate> = []
  const rounds: Array<BracketRoundTemplate> = []
  const half = size / 2
  let firstSeeds = [1]

  for (let step = 2; step <= half; step *= 2) firstSeeds = firstSeeds.flatMap((seed) => [seed, seed + step])

  function crossover(index: number): SlotDestination {
    const slot = crossovers[index]

    if (slot === undefined) throw new InvalidBracketError(`Missing crossover ${index} for ${key}`)

    return { kind: 'slot', slot, side: 'B' }
  }

  function round(
    section: BracketSection,
    roundKey: BracketRoundKey,
    count: number,
    win: (index: number) => SlotDestination,
    lose: (index: number) => SlotDestination,
  ) {
    const fields = { section, roundKey, roundOrder: rounds.length + 1 }
    const slotNumbers = Array.from({ length: count }, (_, i) => slots.length + i + 1)
    rounds.push({ ...fields, slotNumbers })

    for (const [i, slotNumber] of slotNumbers.entries()) {
      const slot = { ...fields, slotNumber, positionInRound: i + 1, winnerTo: win(i), loserTo: lose(i) }

      if (roundKey === 'R1') {
        const seed = firstSeeds[i]

        if (seed === undefined) throw new InvalidBracketError(`Missing first-round seed ${i} for ${key}`)
        slots.push({ ...slot, initialSeeds: [seed, size + 1 - seed] })
      } else slots.push(slot)
    }
  }

  round(
    playoffSize === null ? 'playoff' : 'upper',
    'R1',
    half,
    (i) => paired(half + 1, i),
    (i) => (playoffSize === null ? place(half + 1, size) : paired(half + size / 4 + 1, i)),
  )

  if (playoffSize !== null) {
    const count = size / 4
    const lb2 = size + 1
    const next = lb2 + count
    const second = playoffSize === count
    round(
      'upper',
      'WB1',
      count,
      (i) => (second ? paired(next, i) : { kind: 'slot', slot: next + i, side: 'A' }),
      (i) => ({ kind: 'slot', slot: next - 1 - i, side: 'B' }),
    )
    round(
      'lower',
      'LB1',
      count,
      (i) => ({ kind: 'slot', slot: lb2 + i, side: 'A' }),
      () => place(size - count + 1, size),
    )
    round(
      'lower',
      'LB2',
      count,
      (i) => (second ? paired(next + count / 2, i) : crossover(i)),
      () => place(half + 1, size - count),
    )

    if (second) {
      const lb4 = next + count
      const playoff = lb4 + count / 2
      // WB2 drops cross adjacent pairs only in the 32-player draw.
      round(
        'upper',
        'WB2',
        count / 2,
        (i) => ({ kind: 'slot', slot: playoff + i, side: 'A' }),
        (i) => ({ kind: 'slot', slot: lb4 + (size === 32 ? i ^ 1 : i), side: 'B' }),
      )
      round(
        'lower',
        'LB3',
        count / 2,
        (i) => ({ kind: 'slot', slot: lb4 + i, side: 'A' }),
        () => place(half - count / 2 + 1, half),
      )
      round('lower', 'LB4', count / 2, crossover, () => place(count + 1, half - count / 2))
    }
  }

  for (let count = (playoffSize ?? half) / 2; count >= 1; count /= 2) {
    const next = slots.length + count + 1
    round(
      'playoff',
      count === 8 ? 'R16' : count === 4 ? 'QF' : count === 2 ? 'SF' : 'F',
      count,
      (i) => (count === 1 ? place(1) : paired(next, i)),
      () => place(count + 1, count * 2),
    )
  }

  return {
    key,
    size,
    playoffSize,
    elimination: playoffSize === null ? 'single' : 'double',
    minParticipants: half + 1,
    maxParticipants: size,
    slots,
    rounds,
  }
}

// Each crossover lists the playoff slots fed on side B in lower-bracket order.
const templates = [
  build('s8', 8, null),
  build('s16', 16, null),
  build('s32', 32, null),
  build('8-4', 8, 4, [11, 12]),
  build('16-4', 16, 4, [28, 27]),
  build('16-8', 16, 8, [22, 21, 24, 23]),
  build('32-8', 32, 8, [55, 56, 53, 54]),
  build('32-16', 32, 16, [44, 43, 42, 41, 48, 47, 46, 45]),
]
