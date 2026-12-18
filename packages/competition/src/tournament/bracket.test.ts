import { expect, test } from 'bun:test'

import { newTournamentEntrantId } from '@ks/core'
import * as v from 'valibot'

import {
  BracketTemplate,
  canChangeSlotOutcome,
  compatibleBracketFormats,
  createBracketDraw,
  evaluateBracket,
  EvaluatedBracket,
  findDownstreamSlots,
  getBracketTemplate,
  InvalidBracketError,
  listBracketTemplates,
  type RecordedSlotOutcome,
  slotCriticalDepth,
  type SlotDestination,
  sortReadySlotsForDispatch,
} from '../definitions'

const entrants = Array.from({ length: 32 }, () => newTournamentEntrantId())

const manualDraw = { mode: 'manual' } as const

test('format boundaries and TournamentService numbering', () => {
  expect(listBracketTemplates().map((t) => [t.key, t.slots.length])).toEqual([
    ['s8', 7],
    ['s16', 15],
    ['s32', 31],
    ['8-4', 13],
    ['16-4', 29],
    ['16-8', 27],
    ['32-8', 59],
    ['32-16', 55],
  ])
  expect(compatibleBracketFormats(8)).toEqual(['s8', '8-4'])
  expect(compatibleBracketFormats(9)).toEqual(['s16', '16-4', '16-8'])
  expect(compatibleBracketFormats(33)).toEqual([])
  expect(getBracketTemplate('s32').slots.flatMap((s) => s.initialSeeds ?? [])).toEqual([
    1, 32, 17, 16, 9, 24, 25, 8, 5, 28, 21, 12, 13, 20, 29, 4, 3, 30, 19, 14, 11, 22, 27, 6, 7, 26, 23, 10, 15,
    18, 31, 2,
  ])
})

// TournamentService chart order, one winner/loser pair per slot. Rows separate rounds.
const opening16 = 'A9/A13 B9/B13 A10/A14 B10/B14 A11/A15 B11/B15 A12/A16 B12/B16'

const opening32 = `A17/A25 B17/B25 A18/A26 B18/B26 A19/A27 B19/B27 A20/A28 B20/B28
 A21/A29 B21/B29 A22/A30 B22/B30 A23/A31 B23/B31 A24/A32 B24/B32`

const charts = {
  '8-4': `A5/A7 B5/B7 A6/A8 B6/B8
 A11/B10 A12/B9
 A9/7-8 A10/7-8
 B11/5-6 B12/5-6
 A13/3-4 B13/3-4
 1-1/2-2`,
  '16-4': `${opening16}
 A21/B20 B21/B19 A22/B18 B22/B17
 A17/13-16 A18/13-16 A19/13-16 A20/13-16
 A23/9-12 B23/9-12 A24/9-12 B24/9-12
 A27/B25 A28/B26
 A25/7-8 A26/7-8
 B28/5-6 B27/5-6
 A29/3-4 B29/3-4
 1-1/2-2`,
  '16-8': `${opening16}
 A21/B20 A22/B19 A23/B18 A24/B17
 A17/13-16 A18/13-16 A19/13-16 A20/13-16
 B22/9-12 B21/9-12 B24/9-12 B23/9-12
 A25/5-8 B25/5-8 A26/5-8 B26/5-8
 A27/3-4 B27/3-4
 1-1/2-2`,
  '32-8': `${opening32}
 A41/B40 B41/B39 A42/B38 B42/B37 A43/B36 B43/B35 A44/B34 B44/B33
 A33/25-32 A34/25-32 A35/25-32 A36/25-32 A37/25-32 A38/25-32 A39/25-32 A40/25-32
 A45/17-24 B45/17-24 A46/17-24 B46/17-24 A47/17-24 B47/17-24 A48/17-24 B48/17-24
 A53/B50 A54/B49 A55/B52 A56/B51
 A49/13-16 A50/13-16 A51/13-16 A52/13-16
 B55/9-12 B56/9-12 B53/9-12 B54/9-12
 A57/5-8 B57/5-8 A58/5-8 B58/5-8
 A59/3-4 B59/3-4
 1-1/2-2`,
  '32-16': `${opening32}
 A41/B40 A42/B39 A43/B38 A44/B37 A45/B36 A46/B35 A47/B34 A48/B33
 A33/25-32 A34/25-32 A35/25-32 A36/25-32 A37/25-32 A38/25-32 A39/25-32 A40/25-32
 B44/17-24 B43/17-24 B42/17-24 B41/17-24 B48/17-24 B47/17-24 B46/17-24 B45/17-24
 A49/9-16 B49/9-16 A50/9-16 B50/9-16 A51/9-16 B51/9-16 A52/9-16 B52/9-16
 A53/5-8 B53/5-8 A54/5-8 B54/5-8
 A55/3-4 B55/3-4
 1-1/2-2`,
}

function edge(d: SlotDestination) {
  return d.kind === 'slot' ? `${d.side}${d.slot}` : `${d.place.from}-${d.place.to}`
}

for (const format of ['8-4', '16-4', '16-8', '32-8', '32-16'] as const) {
  test(`${format}: winner and loser routes match TournamentService`, () => {
    expect(getBracketTemplate(format).slots.map((s) => `${edge(s.winnerTo)}/${edge(s.loserTo)}`)).toEqual(
      charts[format].split(/\s+/),
    )
  })
}

for (const template of listBracketTemplates()) {
  const { key, size, slots } = template
  test(`${key}: every seed, feeder and placement has exactly one destination`, () => {
    expect(v.is(BracketTemplate, template)).toBe(true)
    const feeds: string[] = []
    const required: string[] = []
    const places: { readonly from: number; readonly to: number }[] = []

    for (const [i, s] of slots.entries()) {
      expect(s.slotNumber).toBe(i + 1)

      if (s.roundKey !== 'R1') required.push(`${i + 1}A`, `${i + 1}B`)

      for (const d of [s.winnerTo, s.loserTo]) {
        if (d.kind === 'slot') {
          expect(d.slot).toBeGreaterThan(s.slotNumber)
          feeds.push(`${d.slot}${d.side}`)
        } else places.push(d.place)
      }
    }

    expect(feeds.sort((a, b) => a.localeCompare(b))).toEqual(required.sort((a, b) => a.localeCompare(b)))
    expect(places).toHaveLength(size)

    for (const { from, to } of places)
      expect(places.filter((p) => p.from === from && p.to === to)).toHaveLength(to - from + 1)
    expect(slots.flatMap((s) => s.initialSeeds ?? []).sort((a, b) => a - b)).toEqual(
      Array.from({ length: size }, (_, i) => i + 1),
    )
  })

  for (let count = size / 2 + 1; count <= size; count++) {
    const ids = entrants.slice(0, count)
    test(`${key}: ${count} entrants finish without self matches or phantom placements`, () => {
      const seeds = createBracketDraw(key, ids, manualDraw)
      const outcomes: RecordedSlotOutcome[] = []
      let bracket = evaluateBracket(key, seeds, outcomes)

      while (!bracket.isComplete) {
        const ready = bracket.slots.filter((s) => s.status === 'ready')
        expect(ready.length).toBeGreaterThan(0)

        for (const {
          slotNumber,
          sides: { A, B },
        } of ready) {
          if (A.kind !== 'entrant' || B.kind !== 'entrant') throw new Error('Missing participant')
          expect(A.entrantId).not.toBe(B.entrantId)
          outcomes.unshift({ slotNumber, winnerSide: A.seed < B.seed ? 'A' : 'B' })
        }

        bracket = evaluateBracket(key, seeds, outcomes)
      }

      expect(v.is(EvaluatedBracket, bracket)).toBe(true)
      expect(bracket.standings).toHaveLength(ids.length)
      expect(new Set(bracket.standings.map((s) => s.entrantId))).toEqual(new Set(ids))
      expect(bracket.standings[0]).toEqual({ entrantId: ids[0]!, seed: 1, place: { from: 1, to: 1 } })
      expect(bracket.standings).toEqual(
        [...bracket.standings].sort((a, b) => a.place.from - b.place.from || a.seed - b.seed),
      )
    })
  }
}

test('shuffle only unseeded entrants, leaving BYEs last', () => {
  const ids = entrants.slice(0, 5)
  const tail = [null, null, null]
  expect(createBracketDraw('s8', ids, { mode: 'random', random: () => 0 })).toEqual([
    ...ids.slice(1),
    ids[0]!,
    ...tail,
  ])

  const draw = (seededCount: number) =>
    createBracketDraw('s8', ids, { mode: 'seeded', seededCount, random: () => 0 })

  expect(draw(0)).toEqual([...ids.slice(1), ids[0]!, ...tail])
  expect(draw(2)).toEqual([...ids.slice(0, 2), ...ids.slice(3), ids[2]!, ...tail])
  expect(draw(5)).toEqual([...ids, ...tail])

  for (const count of [-1, 1.5, 6]) expect(() => draw(count)).toThrow(InvalidBracketError)
  // @ts-expect-error Exercise an invalid mode from an untyped caller.
  expect(() => createBracketDraw('s8', ids, { mode: 'other' })).toThrow(InvalidBracketError)
  const manual = [...ids].reverse()
  expect(createBracketDraw('s8', manual, { mode: 'manual' })).toEqual([...manual, ...tail])

  for (const invalid of [ids.slice(1), [...ids, ids[0]!], entrants.slice(0, 9)])
    expect(() => createBracketDraw('s8', invalid, manualDraw)).toThrow(InvalidBracketError)
})

test('rejects corrupt assignments and duplicate, unknown, waiting or automatic outcomes', () => {
  const seeds = createBracketDraw('s8', entrants.slice(0, 5), manualDraw)

  for (const invalid of [seeds.slice(1), [null, ...seeds.slice(1)], [seeds[1]!, ...seeds.slice(1)]])
    expect(() => evaluateBracket('s8', invalid, [])).toThrow(InvalidBracketError)

  for (const numbers of [[2, 2], [8], [5], [1]])
    expect(() =>
      evaluateBracket(
        's8',
        seeds,
        numbers.map((slotNumber) => ({ slotNumber, winnerSide: 'A' })),
      ),
    ).toThrow(InvalidBracketError)
})

test('LB1 double BYE waits for WB1 loser in LB2; edits follow both paths through automatic advances', () => {
  const seeds = createBracketDraw('16-4', entrants.slice(0, 9), manualDraw)
  const initial = evaluateBracket('16-4', seeds, [])
  expect(initial.slots[15]).toMatchObject({
    status: 'bye',
    winnerSide: null,
    sides: { A: { kind: 'bye' }, B: { kind: 'bye' } },
  })
  expect(initial.slots[19]).toMatchObject({
    status: 'waiting',
    sides: { A: { kind: 'bye' }, B: { kind: 'pending', fromSlot: 9, outcome: 'loser' } },
  })
  const results: RecordedSlotOutcome[] = [2, 9, 10].map((slotNumber) => ({ slotNumber, winnerSide: 'A' }))
  const bracket = evaluateBracket('16-4', seeds, results)
  expect(bracket.slots[19]).toMatchObject({ status: 'bye', winnerEntrantId: seeds[8] })
  expect(bracket.slots[23]?.status).toBe('ready')
  expect(findDownstreamSlots('16-4', 9)).toEqual([20, 21, 24, 25, 26, 27, 28, 29])
  expect(canChangeSlotOutcome('16-4', seeds, results, [23], 9)).toBe(true)
  expect(canChangeSlotOutcome('16-4', seeds, results, [9], 9)).toBe(false)
  expect(canChangeSlotOutcome('16-4', seeds, results, [], 20)).toBe(false)

  for (const slotNumber of [21, 24]) {
    expect(canChangeSlotOutcome('16-4', seeds, results, [slotNumber], 9)).toBe(false)
    expect(canChangeSlotOutcome('16-4', seeds, [...results, { slotNumber, winnerSide: 'B' }], [], 9)).toBe(
      false,
    )
  }
})

test('manual BYEs at seeds 4 and 5 meet in R1 and feed both branches', () => {
  const seeds = [...entrants.slice(0, 3), null, null, ...entrants.slice(3, 6)]
  const bracket = evaluateBracket('8-4', seeds, [{ slotNumber: 1, winnerSide: 'B' }])
  expect(bracket.slots[1]).toMatchObject({ status: 'bye', winnerSide: null })
  expect(bracket.slots[4]).toMatchObject({ status: 'bye', winnerEntrantId: seeds[7] })
  expect(bracket.slots[6]).toMatchObject({ status: 'bye', winnerEntrantId: seeds[0] })
  expect(bracket.standings).toEqual([])
})

test('16-4 dispatch prioritizes R1 over WB1 and LB2 over WB2, breaking ties lower first', () => {
  function dispatch(numbers: number[]) {
    const results: RecordedSlotOutcome[] = numbers.map((slotNumber) => ({ slotNumber, winnerSide: 'A' }))
    const bracket = evaluateBracket('16-4', entrants.slice(0, 16), results)

    return sortReadySlotsForDispatch('16-4', bracket).map((s) => s.slotNumber)
  }

  expect(slotCriticalDepth('16-4', 29)).toBe(1)
  expect(slotCriticalDepth('16-4', 1)).toBe(7)
  expect(dispatch([1, 2])).toEqual([3, 4, 5, 6, 7, 8, 13, 9])
  expect(dispatch([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16])).toEqual([13, 14, 11, 12, 19, 20, 21])
})
