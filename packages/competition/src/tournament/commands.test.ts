import { expect, test } from 'bun:test'

import {
  type MatchId,
  newMatchId,
  newTournamentParticipantId,
  type Seat,
  UnixEpochMilliseconds,
} from '@ks/core'
import * as v from 'valibot'

import { createBracketDraw, evaluateBracket } from './bracket'
import {
  canChangeSlotOutcome,
  completesTournament,
  decideTournamentCommand,
  type TournamentCommand,
} from './commands'
import { evaluateTournament, type TournamentFacts } from './lifecycle'
import { InvalidBracketError, listBracketTemplates } from './templates'

const participants = Array.from({ length: 32 }, () => newTournamentParticipantId())

const liveMatchId = newMatchId()

const startedAt = v.parse(UnixEpochMilliseconds, 1000)

const restartedAt = v.parse(UnixEpochMilliseconds, 2000)

// Nine participants leave BYEs in the lower bracket, so results advance through automatic slots.
function facts(
  won: ReadonlyArray<number>,
  live: Readonly<Record<number, MatchId>> = {},
  status: TournamentFacts['status'] = 'active',
  console: ReadonlyArray<number> = [],
): TournamentFacts {
  return {
    status,
    bracketFormat: '16-4',
    drawSeeds: createBracketDraw('16-4', participants.slice(0, 9), { mode: 'manual' }),
    roundTargets: { R1: 3, WB1: 3, LB2: 3 },
    matches: [
      ...won.map((slotNumber) => ({ slotNumber, winnerSide: 'A' as const, liveMatchId: null, startedAt })),
      ...Object.entries(live).map(([slot, id]) => ({
        slotNumber: Number(slot),
        winnerSide: null,
        liveMatchId: id,
        startedAt,
      })),
      ...console.map((slotNumber) => ({ slotNumber, winnerSide: null, liveMatchId: null, startedAt })),
    ],
  }
}

const scoreFor = (winner: Seat) => (winner === 'A' ? { A: 3, B: 1 } : { A: 1, B: 3 })

const savedAs = (framesWonBySeat: { A: number; B: number }) => {
  const saved = { framesWonBySeat, manualFrames: null }

  return { saved, seen: saved }
}

const evaluate = (...args: Parameters<typeof facts>) => evaluateTournament(facts(...args))

test('each slot is waiting, a bye, ready, playing or completed', () => {
  const { slots } = evaluate([2], { 9: liveMatchId })

  expect(slots[1]).toEqual({ phase: 'completed', winnerSide: 'A' })
  expect(slots[8]).toEqual({ phase: 'playing', mode: 'live', liveMatchId })
  expect(slots[15]).toEqual({ phase: 'bye' })
  expect(slots[23]).toEqual({ phase: 'waiting' })
  expect(evaluate([2]).slots[8]).toEqual({
    phase: 'ready',
    participants: { A: participants[0]!, B: participants[8]! },
  })
  expect(() => evaluate([], { 9: liveMatchId })).toThrow(InvalidBracketError)
  expect(evaluate([2], {}, 'active', [9]).slots[8]).toEqual({ phase: 'playing', mode: 'console', startedAt })
  expect(() => evaluate([], {}, 'active', [9])).toThrow(InvalidBracketError)
  expect(evaluateTournament({ ...facts([]), drawSeeds: null }).slots).toEqual([])
})

test('only a ready slot of an active tournament starts, and only an existing slot takes a table', () => {
  const tournament = evaluate([2], { 9: liveMatchId })
  const start = (slotNumber: number) => decideTournamentCommand(tournament, { type: 'start', slotNumber })

  expect(start(2)).toEqual({ ok: false, reason: 'slot-not-ready' })
  expect(start(9)).toEqual({ ok: false, reason: 'live-match-active' })
  expect(start(16)).toEqual({ ok: false, reason: 'slot-not-ready' })
  expect(start(30)).toEqual({ ok: false, reason: 'slot-not-ready' })
  expect(decideTournamentCommand(evaluate([2]), { type: 'start', slotNumber: 9 })).toMatchObject({ ok: true })

  for (const status of ['draft', 'finished'] as const)
    for (const type of ['start', 'edit-table'] as const)
      expect(decideTournamentCommand(evaluate([], {}, status), { type, slotNumber: 1 })).toEqual({
        ok: false,
        reason: 'invalid-status',
      })

  expect(decideTournamentCommand(tournament, { type: 'edit-table', slotNumber: 29 })).toEqual({ ok: true })
  expect(decideTournamentCommand(tournament, { type: 'edit-table', slotNumber: 30 })).toEqual({
    ok: false,
    reason: 'invalid-input',
  })
})

test('a result clears or flips only while every downstream slot is unplayed', () => {
  const clear = (won: ReadonlyArray<number>, live: Record<number, MatchId> = {}) =>
    decideTournamentCommand(evaluate(won, live), { type: 'clear-result', slotNumber: 9 })

  const flip = (won: ReadonlyArray<number>, winnerSide: Seat) =>
    decideTournamentCommand(evaluate(won), {
      type: 'manual-result',
      slotNumber: 9,
      matchTargetFrames: 3,
      score: scoreFor(winnerSide),
    })

  // Slot 9's winner meets slot 10's in 21; its loser drops through the BYE in 20 to 24. Both are ready.
  expect(clear([2, 9, 10])).toEqual({ ok: true })
  expect(clear([2, 9, 10], { 11: liveMatchId })).toEqual({ ok: true })
  expect(flip([2, 9, 10], 'B')).toMatchObject({ ok: true })

  // Either path locks the result, whether its slot is live or completed.
  for (const downstream of [21, 24]) {
    expect(clear([2, 9, 10], { [downstream]: liveMatchId })).toEqual({
      ok: false,
      reason: 'downstream-locked',
    })
    expect(clear([2, 9, 10, downstream])).toEqual({ ok: false, reason: 'downstream-locked' })
    expect(flip([2, 9, 10, downstream], 'B')).toEqual({ ok: false, reason: 'downstream-locked' })
    expect(flip([2, 9, 10, downstream], 'A')).toMatchObject({ ok: true })
  }

  expect(clear([2])).toEqual({ ok: false, reason: 'no-result' })
  expect(clear([2], { 9: liveMatchId })).toEqual({ ok: false, reason: 'live-match-active' })
  expect(canChangeSlotOutcome(evaluate([2]), 20)).toBe(false)
})

test('a manual result or discard applies only to the Live Match the organizer saw', () => {
  const tournament = evaluate([2], { 9: liveMatchId })
  const stale = newMatchId()

  const manual = (slotNumber: number, id?: MatchId) =>
    decideTournamentCommand(tournament, {
      type: 'finish',
      slotNumber,
      ...savedAs(scoreFor('B')),
      matchTargetFrames: 3,
      liveMatchId: id,
    })

  const discard = (slotNumber: number, id: MatchId) =>
    decideTournamentCommand(tournament, { type: 'discard', slotNumber, liveMatchId: id })

  expect(manual(9, liveMatchId)).toEqual({ ok: true, winnerSide: 'B', completesTournament: false })
  expect(manual(9, stale)).toEqual({ ok: false, reason: 'slot-changed' })
  expect(manual(2, liveMatchId)).toEqual({ ok: false, reason: 'no-live-match' })
  expect(manual(9)).toEqual({ ok: false, reason: 'slot-changed' })
  expect(manual(3)).toEqual({ ok: false, reason: 'no-live-match' })
  // Editing a result never ends play.
  expect(
    decideTournamentCommand(tournament, {
      type: 'manual-result',
      slotNumber: 9,
      score: scoreFor('B'),
      matchTargetFrames: 3,
    }),
  ).toEqual({ ok: false, reason: 'slot-changed' })
  expect(discard(9, liveMatchId)).toEqual({ ok: true })
  expect(discard(9, stale)).toEqual({ ok: false, reason: 'slot-changed' })
  expect(discard(2, liveMatchId)).toEqual({ ok: false, reason: 'no-live-match' })
  expect(
    decideTournamentCommand(evaluate([], {}, 'draft'), {
      type: 'manual-result',
      slotNumber: 1,
      score: scoreFor('A'),
      matchTargetFrames: 3,
    }),
  ).toEqual({ ok: false, reason: 'invalid-status' })
})

test('a console-scored slot plays, locks and ends like a live one, named by its start time', () => {
  const tournament = evaluate([2], {}, 'active', [9])

  const decide = <Type extends 'start' | 'edit-table' | 'clear-result'>(type: Type) =>
    decideTournamentCommand(tournament, { type, slotNumber: 9 })

  const manual = (seen: Readonly<{ liveMatchId?: MatchId; consoleStartedAt?: typeof startedAt }>) =>
    decideTournamentCommand(tournament, {
      type: 'finish',
      slotNumber: 9,
      ...savedAs(scoreFor('B')),
      matchTargetFrames: 3,
      ...seen,
    })

  const discard = (seen: Readonly<{ liveMatchId?: MatchId; consoleStartedAt?: typeof startedAt }>) =>
    decideTournamentCommand(tournament, { type: 'discard', slotNumber: 9, ...seen })

  expect(decide('start')).toEqual({ ok: false, reason: 'live-match-active' })
  expect(decide('edit-table')).toEqual({ ok: true })
  expect(decide('clear-result')).toEqual({ ok: false, reason: 'live-match-active' })
  expect(manual({ consoleStartedAt: startedAt })).toEqual({
    ok: true,
    winnerSide: 'B',
    completesTournament: false,
  })
  expect(discard({ consoleStartedAt: startedAt })).toEqual({ ok: true })

  // A form opened for an earlier start, for a Live Match, or for editing a result changes nothing.
  for (const seen of [{ consoleStartedAt: restartedAt }, { liveMatchId }, {}]) {
    expect(manual(seen)).toEqual({ ok: false, reason: 'slot-changed' })
    expect(discard(seen)).toEqual({ ok: false, reason: 'slot-changed' })
  }

  const live = evaluate([2], { 9: liveMatchId })
  expect(
    decideTournamentCommand(live, { type: 'discard', slotNumber: 9, consoleStartedAt: startedAt }),
  ).toEqual({ ok: false, reason: 'slot-changed' })

  // Naming both kinds of play matches neither mode, even when one identifier is right.
  const both = { slotNumber: 9, liveMatchId, consoleStartedAt: startedAt }

  for (const playing of [live, tournament]) {
    expect(decideTournamentCommand(playing, { type: 'discard', ...both })).toEqual({
      ok: false,
      reason: 'slot-changed',
    })
    expect(
      decideTournamentCommand(playing, {
        type: 'finish',
        ...savedAs(scoreFor('B')),
        matchTargetFrames: 3,
        ...both,
      }),
    ).toEqual({
      ok: false,
      reason: 'slot-changed',
    })
  }

  const downstream = evaluate([2, 9, 10], {}, 'active', [21])
  expect(decideTournamentCommand(downstream, { type: 'clear-result', slotNumber: 9 })).toEqual({
    ok: false,
    reason: 'downstream-locked',
  })
})

test('a match finishes only when the score names exactly one winner', () => {
  const tournament = evaluate([2], {}, 'active', [9])
  const seen = { slotNumber: 9, consoleStartedAt: startedAt, matchTargetFrames: 3 }

  const finish = (A: number, B: number) =>
    decideTournamentCommand(tournament, { type: 'finish', ...seen, ...savedAs({ A, B }) })

  for (const [A, B, winnerSide] of [
    [3, 2, 'A'],
    [0, 3, 'B'],
    // A forfeit wins whether or not the other side reached the target.
    [-1, 0, 'B'],
    [1, -1, 'A'],
    [-1, 3, 'B'],
  ] as const)
    expect(finish(A, B)).toMatchObject({ ok: true, winnerSide })

  for (const [A, B, reason] of [
    [1, 0, 'target-not-reached'],
    [2, 2, 'target-not-reached'],
    [3, 3, 'both-at-target'],
    [-1, -1, 'both-forfeited'],
  ] as const)
    expect(finish(A, B)).toEqual({ ok: false, reason })

  type Saved = Extract<TournamentCommand<'finish'>, { type: 'finish' }>['saved']

  const decide = (saved: Saved, shown: Saved) =>
    decideTournamentCommand(tournament, { type: 'finish', ...seen, saved, seen: shown })

  const { saved } = savedAs({ A: 3, B: 1 })
  expect(decide(null, null)).toEqual({ ok: false, reason: 'no-score' })

  // Finish records only the score the organizer was shown, frame details included.
  for (const shown of [null, savedAs({ A: 1, B: 3 }).saved, { ...saved, manualFrames: [{ A: 8, B: 0 }] }])
    expect(decide(saved, shown)).toEqual({ ok: false, reason: 'score-changed' })

  // A stored score beyond the match's target never finishes it.
  expect(finish(4, 1)).toEqual({ ok: false, reason: 'score-out-of-range' })

  // Any score in range can be saved while the match is played; only its range is checked.
  const enter = (A: number, B: number) =>
    decideTournamentCommand(tournament, { type: 'enter-score', ...seen, score: { A, B } })

  for (const [A, B] of [
    [0, 0],
    [3, 3],
    [-1, -1],
  ] as const)
    expect(enter(A, B)).toEqual({ ok: true })

  for (const [A, B] of [
    [4, 0],
    [0, -2],
  ] as const)
    expect(enter(A, B)).toEqual({ ok: false, reason: 'score-out-of-range' })
})

test('a round keeps its target once one of its slots has started', () => {
  const change = (tournament: ReturnType<typeof evaluate>, roundTargets: TournamentFacts['roundTargets']) =>
    decideTournamentCommand(tournament, { type: 'change-targets', roundTargets })

  const locked = { ok: false, reason: 'round-started' } as const

  expect(change(evaluate([2]), { R1: 4 })).toEqual(locked)
  expect(change(evaluate([2], { 9: liveMatchId }), { WB1: 4 })).toEqual(locked)
  expect(change(evaluate([2]), { R1: 3, WB1: 4 })).toEqual({ ok: true })
})

test('completion predicted from the state before a result matches the evaluator', () => {
  for (const { key, size } of listBracketTemplates())
    for (let count = size / 2 + 1; count <= size; count++) {
      const drawSeeds = createBracketDraw(key, participants.slice(0, count), { mode: 'manual' })

      const matches: Array<{
        slotNumber: number
        winnerSide: Seat
        liveMatchId: null
        startedAt: typeof startedAt
      }> = []

      let tournament = evaluateTournament({ ...facts([]), bracketFormat: key, drawSeeds, matches })

      while (!tournament.bracket!.isComplete) {
        const slotNumber = tournament.slots.findIndex((slot) => slot.phase === 'ready') + 1
        const predicted = completesTournament(tournament, slotNumber)
        matches.push({ slotNumber, winnerSide: 'B', liveMatchId: null, startedAt })
        const outcomes = matches.map(({ slotNumber, winnerSide }) => ({ slotNumber, winnerSide }))
        expect(predicted).toBe(evaluateBracket(key, drawSeeds, outcomes).isComplete)
        tournament = evaluateTournament({ ...facts([]), bracketFormat: key, drawSeeds, matches })
      }

      // Editing any played result of a finished bracket leaves it finished.
      expect(completesTournament(tournament, matches[0]!.slotNumber)).toBe(true)
    }
})
