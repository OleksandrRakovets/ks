import { expect, test } from 'bun:test'

import { listBracketTemplates } from '@ks/application'
import { newTournamentParticipantId, UnixEpochMilliseconds } from '@ks/core'
import * as v from 'valibot'

import {
  bracketPath,
  scoreFor,
  SHEET,
  sheetLayout,
  sideCandidates,
  type SlotSide,
  type TournamentSlot,
} from '@/features/tournament/presentation'

test('every bracket format lays out each slot on the sheet without two cards overlapping', () => {
  const templates = listBracketTemplates()

  expect(templates.map((t) => t.key)).toHaveLength(8)

  for (const template of templates) {
    const { width, height, boxes } = sheetLayout(template)

    expect([...boxes.keys()].sort((a, b) => a - b)).toEqual(template.slots.map((s) => s.slotNumber))

    const placed = [...boxes]

    const outside = placed.flatMap(([n, b]) =>
      b.x < 0 || b.y < 0 || b.x + SHEET.cardWidth > width || b.y + SHEET.pitch > height
        ? [`${template.key} #${n}`]
        : [],
    )

    expect(outside).toEqual([])

    // A card block is the number line, the card and the route line: one first-round pitch tall.
    const overlapping = placed.flatMap(([n, a], i) =>
      placed
        .slice(i + 1)
        .flatMap(([m, b]) =>
          a.x < b.x + SHEET.cardWidth &&
          b.x < a.x + SHEET.cardWidth &&
          a.y < b.y + SHEET.pitch &&
          b.y < a.y + SHEET.pitch
            ? [`${template.key} #${n}/#${m}`]
            : [],
        ),
    )

    expect(overlapping).toEqual([])
  }
})

const [e1, e2, e3, e4, e5] = Array.from({ length: 5 }, () => newTournamentParticipantId())

const participant = (participantId: typeof e1, seed: number): SlotSide => ({
  kind: 'participant',
  participantId,
  seed,
})

const from = (fromSlot: number, outcome: 'winner' | 'loser'): SlotSide => ({
  kind: 'pending',
  fromSlot,
  outcome,
})

const started = v.parse(UnixEpochMilliseconds, 1_700_000_000_000)

type Fixture = Pick<TournamentSlot, 'slotNumber' | 'sides' | 'status' | 'startedAt' | 'resultSource'>

// #1 is decided, #2 is a bye, #3 is on a table (still `ready` until it records a result), #4 waits for
// #3's winner, #5 holds a bye on one side, and #6 and #7 wait on #4 and #5.
const slots: ReadonlyArray<Fixture> = [
  {
    slotNumber: 1,
    sides: { A: participant(e1, 1), B: participant(e2, 4) },
    status: 'completed',
    startedAt: started,
    resultSource: 'live',
  },
  {
    slotNumber: 2,
    sides: { A: participant(e3, 2), B: { kind: 'bye' } },
    status: 'bye',
    startedAt: null,
    resultSource: null,
  },
  {
    slotNumber: 3,
    sides: { A: participant(e4, 3), B: participant(e5, 5) },
    status: 'ready',
    startedAt: started,
    resultSource: null,
  },
  {
    slotNumber: 4,
    sides: { A: participant(e1, 1), B: from(3, 'winner') },
    status: 'waiting',
    startedAt: null,
    resultSource: null,
  },
  {
    slotNumber: 5,
    sides: { A: from(3, 'loser'), B: { kind: 'bye' } },
    status: 'waiting',
    startedAt: null,
    resultSource: null,
  },
  {
    slotNumber: 6,
    sides: { A: from(4, 'winner'), B: from(5, 'loser') },
    status: 'waiting',
    startedAt: null,
    resultSource: null,
  },
  {
    slotNumber: 7,
    sides: { A: from(5, 'winner'), B: from(4, 'loser') },
    status: 'waiting',
    startedAt: null,
    resultSource: null,
  },
]

test('open sides list everyone who can still arrive, and the loser of a slot with a bye brings no one', () => {
  expect(sideCandidates(slots, from(3, 'winner'))).toEqual([e4, e5])
  expect(sideCandidates(slots, from(4, 'winner'))).toEqual([e1, e4, e5])
  expect(sideCandidates(slots, from(4, 'loser'))).toEqual([e1, e4, e5])
  expect(sideCandidates(slots, from(5, 'winner'))).toEqual([e4, e5])
  expect(sideCandidates(slots, from(5, 'loser'))).toEqual([])

  // In 8-4 the Final's upper side is #11's winner: #5's winner meets #9's winner, and #9 holds #7's
  // winner, whose participants (#1 and #2's losers) are #5's participants too.
  const eightFour = listBracketTemplates().find((t) => t.key === '8-4')!
  const seeds = Array.from({ length: 8 }, () => newTournamentParticipantId())

  const feederOf = (slotNumber: number, seat: 'A' | 'B'): SlotSide => {
    const feeder = eightFour.slots.find((s) =>
      [s.winnerTo, s.loserTo].some((to) => to.kind === 'slot' && to.slot === slotNumber && to.side === seat),
    )!

    return from(
      feeder.slotNumber,
      feeder.winnerTo.kind === 'slot' && feeder.winnerTo.slot === slotNumber ? 'winner' : 'loser',
    )
  }

  const drawn = eightFour.slots.map((s) => ({
    sides: s.initialSeeds
      ? {
          A: participant(seeds[s.initialSeeds[0] - 1], s.initialSeeds[0]),
          B: participant(seeds[s.initialSeeds[1] - 1], s.initialSeeds[1]),
        }
      : { A: feederOf(s.slotNumber, 'A'), B: feederOf(s.slotNumber, 'B') },
  }))

  const bySeed = (...list: ReadonlyArray<number>) => list.map((seed) => seeds[seed - 1])

  expect(sideCandidates(drawn, from(11, 'winner'))).toEqual(bySeed(1, 8, 5, 4, 3, 6, 7, 2))
})

test('a participant path is its one undecided slot and its finished matches and byes', () => {
  // Playing now, though the slot still reads `ready`.
  expect(bracketPath(slots, e4)).toEqual({ open: slots[2], seat: 'A', played: [] })
  // Won #1, waiting for an opponent in #4.
  expect(bracketPath(slots, e1)).toEqual({ open: slots[3], seat: 'A', played: [slots[0]] })
  // Lost #1 with nowhere further on the sheet: out.
  expect(bracketPath(slots, e2)).toEqual({ open: null, seat: null, played: [slots[0]] })
  // A bye counts as played.
  expect(bracketPath(slots, e3)).toEqual({ open: null, seat: null, played: [slots[1]] })
})

test('a long pyramid shows its points while played and once completed, and a forfeit as frames', () => {
  const slot = (framesWonBySeat: { A: number; B: number }) =>
    ({ liveScore: null, framesWonBySeat, points: { A: 42, B: 37 } }) as const

  expect(scoreFor(slot({ A: 0, B: 0 }), 'live', 'free-pyramid-long')?.score).toEqual({ A: 42, B: 37 })
  expect(scoreFor(slot({ A: 1, B: 0 }), 'completed', 'free-pyramid-long')?.score).toEqual({ A: 42, B: 37 })
  // A race to one frame in another game keeps its frames.
  expect(scoreFor(slot({ A: 1, B: 0 }), 'completed', 'free-pyramid')?.score).toEqual({ A: 1, B: 0 })

  for (const phase of ['live', 'completed'] as const)
    for (const forfeit of [
      { A: -1, B: 0 },
      { A: 0, B: -1 },
    ])
      expect(scoreFor(slot(forfeit), phase, 'free-pyramid-long')?.score).toEqual(forfeit)
})
