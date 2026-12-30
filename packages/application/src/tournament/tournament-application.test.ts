import { expect, test } from 'bun:test'

import { projectMatchScore } from '@ks/competition/definitions'
import { type Clock, FixedClock, type MatchId, newCommandId, newMatchId, type TournamentId } from '@ks/core'

import { createMatchLifecycle } from '../match/match-lifecycle'
import { createdAt, selectedClient, transfer } from '../match/match.fixtures'
import { defaultParticipantDisplayName, type FinishSlotInput, type SaveSlotScoreInput } from './contract'
import type { SlotRecord, TournamentMatchRecord, TournamentSnapshot } from './storage/records'
import type { TournamentStorage } from './storage/tournament-storage'
import { createTournamentApplication, type TournamentDependencies } from './tournament-application'

const win = { framesWonA: 3, framesWonB: 1 } as const

const flip = { framesWonA: 2, framesWonB: 3 } as const

test('pair labels join surnames in registration order', () => {
  expect(defaultParticipantDisplayName(['Олександр Раковець', 'Ігор Ткаченко'])).toBe('Раковець + Ткаченко')
})

test('the public read carries no organizer-only fields', async () => {
  const { app, tournamentId, start } = await setup()
  await end(app, tournamentId, 1, win, { liveMatchId: await start(1) })
  await start(2)
  const result = await app.readPublicTournament(tournamentId, 'en')

  if (!result.ok || result.tournament.status === 'registration') throw new Error('Expected a drawn read')
  const { tournament } = result
  expect(tournament.slots[1]?.liveScore).not.toBeNull()

  for (const field of ['dispatchQueue', 'readySlotNumbers', 'drawSeeds'])
    expect(tournament).not.toHaveProperty(field)

  for (const slot of tournament.slots)
    for (const field of [
      'canChangeOutcome',
      'effectiveTargets',
      'criticalDepth',
      'unblocksWaitingSlot',
      'waitMsBySeat',
      'savedScore',
      'finish',
    ])
      expect(slot).not.toHaveProperty(field)
})

test('a published registration shows only its participants and keeps draft edits until play starts', async () => {
  const { read } = await setup(undefined, async (app, tournamentId) => {
    expect(await app.readPublicTournament(tournamentId, 'en')).toEqual({
      ok: false,
      reason: 'unknown-tournament',
    })
    expect((await app.publishRegistration(tournamentId)).ok).toBe(true)
    expect(await app.publishRegistration(tournamentId)).toEqual({ ok: false, reason: 'invalid-status' })

    // Participants and the provisional format stay editable.
    expect((await app.addParticipant(tournamentId, { memberNames: ['Petro Newcomer'] })).ok).toBe(true)
    expect((await app.updateTournamentSettings(tournamentId, { bracketFormat: '16-8' })).ok).toBe(true)

    // Neither the provisional format nor a prepared draw leaves the server.
    expect((await app.generateDraw(tournamentId, { mode: 'manual' })).ok).toBe(true)
    const names = [...Array.from({ length: 8 }, (_, i) => `Player${i + 1}`), 'Newcomer']
    const view = { tournamentId, title: 'Cup', gameKey: 'free-pyramid', gameTitle: 'Free Pyramid' } as const

    expect(await app.readPublicTournament(tournamentId, 'en')).toEqual({
      ok: true,
      tournament: {
        ...view,
        status: 'registration',
        revision: 0,
        participantMode: 'singles',
        participants: names.map((displayName, i) => ({
          participantId: expect.any(String),
          displayName,
          memberNames: [i < 8 ? `Ivan ${displayName}` : `Petro ${displayName}`],
        })),
      },
    })
    expect(await app.listPublicTournaments('en')).toEqual([
      {
        ...view,
        status: 'registration',
        participantMode: 'singles',
        createdAt: expect.any(Number),
        startedAt: null,
        endedAt: null,
        participantCount: 9,
      },
    ])
    expect(await app.recordManualSlotResult(tournamentId, 1, win)).toEqual({
      ok: false,
      reason: 'invalid-status',
    })
  })

  expect((await read()).status).toBe('active')
})

test('a waiting opponent changes dispatch priority hints; downstream play locks only the outcome', async () => {
  const { app, tournamentId, read, start } = await setup()
  expect(await app.recordManualSlotResult(tournamentId, 1, win)).toMatchObject({ reason: 'no-live-match' })
  expect(
    await app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '  ' }),
  ).toMatchObject({ reason: 'invalid-input' })
  expect((await read()).dispatchQueue.every((slot) => !slot.unblocksWaitingSlot)).toBe(true)

  const manualFrames = [
    { A: 8, B: 6 },
    { A: 8, B: 0 },
  ]

  expect(
    await end(
      app,
      tournamentId,
      1,
      { framesWonA: 3, framesWonB: 0, manualFrames },
      { liveMatchId: await start(1) },
    ),
  ).toEqual({ ok: true })
  const after = await read()
  expect(after.slots[0]?.manualFrames).toEqual(manualFrames)
  expect(after.dispatchQueue[0]).toMatchObject({ slotNumber: 2, unblocksWaitingSlot: true, criticalDepth: 3 })
  expect((await app.updateTournamentSettings(tournamentId, { roundTargets: { SF: 5 } })).ok).toBe(true)
  expect(await app.updateTournamentSettings(tournamentId, { roundTargets: { R1: 4 } })).toMatchObject({
    reason: 'round-started',
  })
  await end(app, tournamentId, 2, win, { liveMatchId: await start(2) })
  expect((await read()).slots[4]?.effectiveTargets.matchTargetFrames).toBe(5)
  expect(
    (await end(app, tournamentId, 5, { framesWonA: 5, framesWonB: 1 }, { liveMatchId: await start(5) })).ok,
  ).toBe(true)
  expect(await app.recordManualSlotResult(tournamentId, 1, flip)).toEqual({
    ok: false,
    reason: 'downstream-locked',
  })
  expect((await app.recordManualSlotResult(tournamentId, 1, win)).ok).toBe(true)
  expect((await app.clearSlotResult(tournamentId, 5)).ok).toBe(true)
  expect((await app.recordManualSlotResult(tournamentId, 1, flip)).ok).toBe(true)
})

test('discard restores readiness without awarding a result', async () => {
  const { app, tournamentId, read, start } = await setup()

  for (let slotNumber = 1; slotNumber < 7; slotNumber++)
    expect((await end(app, tournamentId, slotNumber, win, { liveMatchId: await start(slotNumber) })).ok).toBe(
      true,
    )
  // Table labels are capped at six characters after whitespace normalization.
  expect(
    (await app.startSlotLiveMatch(tournamentId, 7, { firstBreakerSeat: 'A', tableLabel: 'VIP 123' })).ok,
  ).toBe(false)

  const live = await app.startSlotLiveMatch(tournamentId, 7, {
    firstBreakerSeat: 'A',
    matchTargetFrames: 1,
    tableLabel: ' VIP  12 ',
  })

  if (!live.ok) throw new Error(live.reason)
  expect(await app.updateTournamentSettings(tournamentId, { roundTargets: { F: 4 } })).toMatchObject({
    reason: 'round-started',
  })
  expect(
    await end(app, tournamentId, 7, { framesWonA: 1, framesWonB: 0 }, { liveMatchId: newMatchId() }),
  ).toEqual({
    ok: false,
    reason: 'slot-changed',
  })
  // A stale tab names the match it saw; a slot now holding another match must stay live.
  expect(await app.discardSlotLiveMatch(tournamentId, 7, newMatchId())).toEqual({
    ok: false,
    reason: 'slot-changed',
  })
  expect((await read()).slots[6]).toMatchObject({ liveMatchId: live.matchId, tableLabel: 'VIP 12' })
  expect((await app.discardSlotLiveMatch(tournamentId, 7, live.matchId)).ok).toBe(true)
  expect((await read()).dispatchQueue[0]).toMatchObject({ slotNumber: 7, startedAt: null, liveMatchId: null })
})

test('an entered score never ends a match, and only Finish records it', async () => {
  const { app, tournamentId, read } = await setup()
  expect((await app.startSlotConsoleMatch(tournamentId, 1, { tableLabel: '1' })).ok).toBe(true)
  const consoleStartedAt = (await read()).slots[0]!.startedAt!
  const seen = { consoleStartedAt }
  expect((await read()).slots[0]).toMatchObject({
    savedScore: null,
    finish: { ok: false, reason: 'no-score' },
  })

  const points = (A: number) => ({ framesWonA: 1, framesWonB: 0, manualFrames: [{ A, B: 0 }] })

  // Free pyramid's create form allows targets up to 15 balls.
  for (const bad of [points(16), points(-1), { framesWonA: 4, framesWonB: 0 }])
    expect((await app.saveSlotScore(tournamentId, 1, { ...bad, ...seen })).ok).toBe(false)

  expect(await app.saveSlotScore(tournamentId, 1, { ...points(15), ...seen })).toEqual({ ok: true })
  expect((await read()).slots[0]).toMatchObject({
    status: 'ready',
    resultSource: null,
    savedScore: { framesWonBySeat: { A: 1, B: 0 }, manualFrames: [{ A: 15, B: 0 }] },
    finish: { ok: false, reason: 'target-not-reached' },
  })
  expect(await app.finishSlot(tournamentId, 1, { ...seen, seenScore: points(15) })).toEqual({
    ok: false,
    reason: 'target-not-reached',
  })
  const playing = await app.readPublicTournament(tournamentId, 'en')

  if (!playing.ok || playing.tournament.status === 'registration') throw new Error('Expected a drawn read')
  expect(playing.tournament.slots[0]).toMatchObject({ framesWonBySeat: { A: 1, B: 0 }, winnerSide: null })

  // Reaching the target still waits for Finish.
  expect((await app.saveSlotScore(tournamentId, 1, { ...win, ...seen })).ok).toBe(true)
  expect((await read()).slots[0]).toMatchObject({ resultSource: null, finish: { ok: true } })
  expect(await app.finishSlot(tournamentId, 1, { ...seen, seenScore: win })).toEqual({ ok: true })
  expect((await read()).slots[0]).toMatchObject({
    status: 'completed',
    resultSource: 'manual',
    winnerSide: 'A',
    framesWonBySeat: { A: 3, B: 1 },
    finish: null,
  })
  expect(await app.recordManualSlotResult(tournamentId, 1, { framesWonA: 1, framesWonB: 0 })).toEqual({
    ok: false,
    reason: 'target-not-reached',
  })
})

test('Finish refuses a score that changed since the organizer read it', async () => {
  const { app, tournamentId, read, start, roomState } = await setup()
  const liveMatchId = await start(1)
  expect((await app.saveSlotScore(tournamentId, 1, { ...win, liveMatchId })).ok).toBe(true)
  const shown = (await read()).slots[0]!.savedScore!.framesWonBySeat
  expect((await app.saveSlotScore(tournamentId, 1, { framesWonA: 0, framesWonB: 3, liveMatchId })).ok).toBe(
    true,
  )

  const seenScore = { framesWonA: shown.A, framesWonB: shown.B }
  expect(await app.finishSlot(tournamentId, 1, { liveMatchId, seenScore })).toEqual({
    ok: false,
    reason: 'score-changed',
  })
  expect(roomState.status).toBe('active')
  expect((await read()).slots[0]).toMatchObject({ liveMatchId, resultSource: null })
})

test('a finish that fails after discarding the room leaves a slot Cancel can clear', async () => {
  const { app, tournamentId, read, start, store, roomState } = await setup()
  const liveMatchId = await start(1)
  expect((await app.saveSlotScore(tournamentId, 1, { ...win, liveMatchId })).ok).toBe(true)
  const { discardMatch } = store
  store.discardMatch = async () => {
    store.discardMatch = discardMatch
    throw new Error('D1 unavailable')
  }

  await expect(app.finishSlot(tournamentId, 1, { liveMatchId, seenScore: win })).rejects.toThrow(
    'D1 unavailable',
  )
  expect(roomState.status).toBe('discarded')
  expect((await app.discardSlotLiveMatch(tournamentId, 1, liveMatchId)).ok).toBe(true)
  expect((await read()).slots[0]).toMatchObject({ liveMatchId: null, startedAt: null, savedScore: null })
})

test('scoring a slot outside the bracket is refused, not thrown', async () => {
  const { app, tournamentId } = await setup()

  for (const result of [
    app.saveSlotScore(tournamentId, 999, win),
    app.finishSlot(tournamentId, 999, {}),
    app.recordManualSlotResult(tournamentId, 999, win),
  ])
    expect(await result).toEqual({ ok: false, reason: 'invalid-input' })
})

test('console play holds a table without a room until a result or a cancel ends it', async () => {
  const clock = new FixedClock(new Date(createdAt), 'Europe/Kyiv')
  const { app, tournamentId, read, deps } = await setup(clock)

  const unexpected = async (): Promise<never> => {
    throw new Error('Console play selects no MatchRoom')
  }

  deps.lifecycle = {
    createRoom: unexpected,
    lockForDiscard: unexpected,
    discard: unexpected,
    submitCommand: unexpected,
    readMatch: unexpected,
    readProtocol: unexpected,
    readScore: unexpected,
    admit: unexpected,
  }

  const start = async (slotNumber: number) => {
    expect(await app.startSlotConsoleMatch(tournamentId, slotNumber, { tableLabel: ' VIP  1 ' })).toEqual({
      ok: true,
    })

    return (await read()).slots[slotNumber - 1]!.startedAt!
  }

  const startedAt = await start(1)
  const playing = await read()
  expect(playing.slots[0]).toMatchObject({ liveMatchId: null, liveScore: null, tableLabel: 'VIP 1' })
  expect(playing.dispatchQueue.map((slot) => slot.slotNumber)).not.toContain(1)
  expect(await app.startSlotConsoleMatch(tournamentId, 1, { tableLabel: '2' })).toEqual({
    ok: false,
    reason: 'live-match-active',
  })
  expect(await app.updateTournamentSettings(tournamentId, { roundTargets: { R1: 4 } })).toMatchObject({
    reason: 'round-started',
  })

  // A form that does not name this start, such as one for editing a result, cannot finish it.
  expect(await app.recordManualSlotResult(tournamentId, 1, win)).toMatchObject({ reason: 'slot-changed' })
  expect(await app.finishSlot(tournamentId, 1, {})).toMatchObject({ reason: 'slot-changed' })
  expect((await app.cancelSlotConsoleMatch(tournamentId, 1, startedAt)).ok).toBe(true)
  expect((await read()).slots[0]).toMatchObject({ startedAt: null, tableLabel: 'VIP 1' })
  expect((await read()).dispatchQueue.map((slot) => slot.slotNumber)).toContain(1)

  clock.fixedDate.setTime(createdAt + 60_000)
  const restartedAt = await start(1)
  clock.fixedDate.setTime(createdAt + 180_000)
  const stale = { consoleStartedAt: startedAt }
  expect(await end(app, tournamentId, 1, win, stale)).toMatchObject({ reason: 'slot-changed' })
  expect((await end(app, tournamentId, 1, win, { consoleStartedAt: restartedAt })).ok).toBe(true)
  expect((await read()).slots[0]).toMatchObject({
    resultSource: 'manual',
    startedAt: createdAt + 60_000,
    endedAt: createdAt + 180_000,
    tableLabel: 'VIP 1',
  })
})

test('each pair waits from its own last match, or from the start when a bye was all it had', async () => {
  const clock = new FixedClock(new Date(createdAt), 'Europe/Kyiv')
  const { app, tournamentId, read } = await setup(clock, undefined, 7)
  const at = (minutes: number) => clock.fixedDate.setTime(createdAt + minutes * 60_000)

  const play = async (slotNumber: number, endsAt: number, score: SaveSlotScoreInput = win) => {
    await app.startSlotConsoleMatch(tournamentId, slotNumber, { tableLabel: '1' })
    const consoleStartedAt = (await read()).slots[slotNumber - 1]!.startedAt!
    at(endsAt)
    expect((await end(app, tournamentId, slotNumber, score, { consoleStartedAt })).ok).toBe(true)
  }

  // Seven pairs in a bracket of eight: #1 is a bye, so its pair meets the winner of #2 in #5.
  await play(2, 10)
  await play(3, 12)
  await play(4, 20)
  at(25)

  const waits = async () =>
    (await read()).dispatchQueue.map(({ slotNumber, waitMsBySeat }) => ({ slotNumber, waitMsBySeat }))

  expect(await waits()).toEqual([
    { slotNumber: 5, waitMsBySeat: { A: 25 * 60_000, B: 15 * 60_000 } },
    { slotNumber: 6, waitMsBySeat: { A: 13 * 60_000, B: 5 * 60_000 } },
  ])

  // Both finalists have now played twice; each waits from the later match.
  await play(6, 32)
  await play(5, 40, flip)
  at(45)
  expect(await waits()).toEqual([{ slotNumber: 7, waitMsBySeat: { A: 5 * 60_000, B: 13 * 60_000 } }])
})

test('a manual result survives concurrent edits that win the revision', async () => {
  const { app, tournamentId, read, start, store, roomState, matches } = await setup()
  const liveMatchId = await start(1)
  expect((await app.saveSlotScore(tournamentId, 1, { ...win, liveMatchId })).ok).toBe(true)
  const { discardMatch } = store
  // Both edits land after the request read the tournament and before its one write.
  store.discardMatch = async (...args) => {
    store.discardMatch = discardMatch
    await app.updateSlotTableLabel(tournamentId, 1, 'VIP 1')
    await app.updateSlotTableLabel(tournamentId, 2, 'VIP 2')

    return discardMatch(...args)
  }

  expect(await app.finishSlot(tournamentId, 1, { liveMatchId, seenScore: win })).toEqual({ ok: true })
  expect((await read()).slots.slice(0, 2)).toMatchObject([
    { resultSource: 'manual', winnerSide: 'A', liveMatchId: null, tableLabel: 'VIP 1' },
    { tableLabel: 'VIP 2' },
  ])
  expect(roomState.status).toBe('discarded')
  expect(matches.get(liveMatchId)?.status).toBe('discarded')
})

test("the referee's finish survives concurrent edits that win the revision", async () => {
  const { app, tournamentId, read, start, store, matches } = await setup()
  const liveMatchId = await start(1)
  const { finishMatch } = store
  // The edit lands after the finish read the tournament and before its one write.
  store.finishMatch = async (...args) => {
    store.finishMatch = finishMatch
    await app.updateSlotTableLabel(tournamentId, 1, 'VIP 1')

    return finishMatch(...args)
  }

  const command = {
    source: 'match',
    commandId: newCommandId(),
    command: { type: 'frame.concede', seat: 'B' },
  } as const

  // The room finalizes, so the request reports the Match locked once its finish is recorded.
  expect(await app.submitMatchCommand(tournamentId, liveMatchId, command, 'free-pyramid')).toEqual({
    ok: false,
    reason: 'match-locked',
  })
  expect((await read()).slots[0]).toMatchObject({
    resultSource: 'live',
    winnerSide: 'A',
    liveMatchId,
    tableLabel: 'VIP 1',
  })
  expect(matches.get(liveMatchId)).toMatchObject({ status: 'finished', endedAt: transfer.endedAt })
})

test('a finish another request committed first is confirmed, not recorded twice', async () => {
  const { app, tournamentId, read, start, store } = await setup()
  const liveMatchId = await start(1)
  const { finishMatch, confirmFinish } = store
  const confirmed: Array<MatchId> = []

  // The competing request commits between this finish's read and its write.
  store.finishMatch = async (...args) => {
    store.finishMatch = finishMatch
    await finishMatch(...args)

    return false
  }

  store.confirmFinish = async (finished) => {
    confirmed.push(finished.matchId)

    return confirmFinish(finished)
  }

  const command = {
    source: 'match',
    commandId: newCommandId(),
    command: { type: 'frame.concede', seat: 'B' },
  } as const

  expect(await app.submitMatchCommand(tournamentId, liveMatchId, command, 'free-pyramid')).toMatchObject({
    reason: 'match-locked',
  })
  expect(confirmed).toEqual([liveMatchId])
  expect((await read()).slots[0]).toMatchObject({ resultSource: 'live', winnerSide: 'A' })
})

test('a match the referee finished first rejects a manual result', async () => {
  const { app, tournamentId, read, start, roomState } = await setup()
  const liveMatchId = await start(1)
  expect((await app.saveSlotScore(tournamentId, 1, { ...win, liveMatchId })).ok).toBe(true)
  const before = (await read()).slots[0]
  roomState.status = 'finalizing'

  expect(await app.finishSlot(tournamentId, 1, { liveMatchId, seenScore: win })).toEqual({
    ok: false,
    reason: 'slot-changed',
  })
  expect((await read()).slots[0]).toEqual(before)
  expect(roomState.status).toBe('finalizing')
})

test('a finalizing room stays read-only until archive, and a final can be corrected or reopened', async () => {
  const { app, tournamentId, read, start } = await setup()

  for (let slotNumber = 1; slotNumber < 7; slotNumber++)
    expect((await end(app, tournamentId, slotNumber, win, { liveMatchId: await start(slotNumber) })).ok).toBe(
      true,
    )

  const live = await app.startSlotLiveMatch(tournamentId, 7, {
    firstBreakerSeat: 'A',
    tableLabel: '1',
    matchTargetFrames: 1,
  })

  if (!live.ok) throw new Error(live.reason)
  const { matchId } = live
  expect((await read()).slots[6]).toMatchObject({ liveScore: { winnerSeat: 'A' }, resultSource: null })
  // Points the console saved during play give way to the referee's result.
  const saved = { framesWonA: 0, framesWonB: 1, manualFrames: [{ A: 3, B: 8 }] }
  expect((await app.saveSlotScore(tournamentId, 7, { ...saved, liveMatchId: matchId })).ok).toBe(true)
  await app.submitMatchCommand(
    tournamentId,
    matchId,
    { source: 'match', commandId: newCommandId(), command: { type: 'frame.concede', seat: 'B' } },
    'free-pyramid',
  )
  const final = await read()
  expect(final.status).toBe('finished')
  expect(final.slots[6]).toMatchObject({ resultSource: 'live', manualFrames: null })
  expect(await app.finishSlot(tournamentId, 7, { liveMatchId: matchId })).toMatchObject({
    reason: 'no-live-match',
  })
  expect(final.standings[0]).toMatchObject({ displayName: 'Player1', memberNames: ['Ivan Player1'] })
  expect((await app.recordManualSlotResult(tournamentId, 7, { framesWonA: 0, framesWonB: 1 })).ok).toBe(true)
  expect((await read()).slots[6]).toMatchObject({
    resultSource: 'manual',
    liveMatchId: matchId,
    winnerSide: 'B',
  })
  expect((await app.clearSlotResult(tournamentId, 7)).ok).toBe(true)
  expect(await read()).toMatchObject({ status: 'active', endedAt: null })
})

test('a failed slot link locks the new room, preserves the D1 error, and leaves the Match unseen', async () => {
  const { app, tournamentId, store, roomState, matches } = await setup()
  store.startMatch = async () => {
    throw new Error('D1 unavailable')
  }

  await expect(
    app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '1' }),
  ).rejects.toThrow('D1 unavailable')
  expect(roomState.status).toBe('discarded')
  const [unseen] = [...matches.values()]
  expect(unseen).toMatchObject({ status: 'creating' })
  expect(await app.admitMatchLive(unseen!.matchId)).toEqual({ _tag: 'unknown' })
})

/** Enters a score, then finishes with it. */
async function end(
  app: App,
  tournamentId: TournamentId,
  slotNumber: number,
  score: SaveSlotScoreInput,
  seen: FinishSlotInput,
) {
  const saved = await app.saveSlotScore(tournamentId, slotNumber, { ...score, ...seen })

  return saved.ok ? app.finishSlot(tournamentId, slotNumber, { ...seen, seenScore: score }) : saved
}

type RoomState = { status: 'active' | 'finalizing' | 'discarded' }

type App = ReturnType<typeof createTournamentApplication>

/** `beforeDraw` runs once the participants are in, before the draw starts play. */
async function setup(
  clock: Clock = new FixedClock(new Date(createdAt), 'Europe/Kyiv'),
  beforeDraw?: (app: App, tournamentId: TournamentId) => Promise<void>,
  participantCount = 8,
) {
  let snapshot: TournamentSnapshot
  const matches = new Map<MatchId, TournamentMatchRecord>()

  const unused = async (): Promise<never> => {
    throw new Error('Unexpected storage call')
  }

  /**
   * A guarded write: it succeeds only at the current revision, which it advances, and only while
   * the Match it moves is still in the status it moves from.
   */
  const write = (
    before: TournamentSnapshot,
    row: SlotRecord,
    status = before.status,
    endedAt = before.endedAt,
    match?: { from: TournamentMatchRecord['status']; to: TournamentMatchRecord },
  ) => {
    if (before.revision !== snapshot.revision) return false

    if (match && matches.get(match.to.matchId)?.status !== match.from) return false
    snapshot = {
      ...snapshot,
      revision: snapshot.revision + 1,
      status,
      endedAt,
      slots: [...snapshot.slots.filter((slot) => slot.slotNumber !== row.slotNumber), row],
    }

    if (match) matches.set(match.to.matchId, match.to)

    return true
  }

  const stored = (matchId: MatchId) => {
    const match = matches.get(matchId)

    if (!match) throw new Error(`Unknown Match ${matchId}`)

    return match
  }

  const store: Pick<TournamentStorage, keyof TournamentStorage> = {
    readHead: unused,
    create: async (record) => {
      snapshot = { ...record, participants: [], slots: [], finalScores: new Map() }
    },
    find: async () => snapshot,
    publish: async (record) => {
      snapshot = { ...snapshot, ...record }

      return true
    },
    saveDraw: async (record) => {
      snapshot = { ...snapshot, ...record }

      return true
    },
    updateSettings: async (record) => {
      snapshot = { ...snapshot, ...record }

      return true
    },
    saveParticipant: async (_, participant) => {
      snapshot = { ...snapshot, participants: [...snapshot.participants, participant], drawSeeds: null }

      return true
    },
    removeParticipant: unused,
    list: async (includeDrafts) =>
      includeDrafts || snapshot.status !== 'draft'
        ? [{ ...snapshot, participantCount: snapshot.participants.length }]
        : [],
    delete: unused,
    saveSlot: async (before, row, status, endedAt) => write(before, row, status, endedAt),
    findMatch: async (matchId) => matches.get(matchId) ?? null,
    findMatchInTournament: async (matchId) => {
      const match = matches.get(matchId)

      return match ? { match, tournament: snapshot } : null
    },
    listParticipants: async () => snapshot.participants,
    confirmFinish: async (finished) => {
      expect(stored(finished.matchId)).toMatchObject({ status: 'finished', endedAt: finished.endedAt })
    },
    beginMatch: async (match) => {
      matches.set(match.matchId, { ...match, status: 'creating' })
    },
    startMatch: async (before, matchId, row) =>
      write(before, row, before.status, before.endedAt, {
        from: 'creating',
        to: { ...stored(matchId), status: 'active' },
      }),
    finishMatch: async (before, finished, row, status, endedAt) => {
      const finalScore = projectMatchScore(finished.finalState)

      const saved = write(before, row, status, endedAt, {
        from: 'active',
        to: { ...stored(finished.matchId), status: 'finished', endedAt: finished.endedAt, finalScore },
      })

      if (saved)
        snapshot = {
          ...snapshot,
          finalScores: new Map([...snapshot.finalScores, [finished.matchId, finalScore]]),
        }

      return saved
    },
    discardMatch: async (before, matchId, row, status, endedAt) =>
      write(before, row, status, endedAt, { from: 'active', to: { ...stored(matchId), status: 'discarded' } }),
  }

  const roomState: RoomState = { status: 'active' }

  const deps: TournamentDependencies = {
    clock,
    newMatchId,
    newControlSecret: () => 'control-secret-1234567890',
    lifecycle: createMatchLifecycle({
      clock,
      archives: { findFinished: unused, findProtocol: unused },
      matchRoomClient: (matchId) =>
        selectedClient({
          initialize: async () => ({ _tag: 'initialized', matchId }),
          discard: async () => {
            if (roomState.status === 'finalizing') return { _tag: 'finalizing' }
            roomState.status = 'discarded'

            return { _tag: 'discarded', endedAt: transfer.endedAt }
          },
          getScore: async () => ({
            _tag: 'finalizing',
            latestSeq: 2,
            endedAt: transfer.endedAt,
            score: projectMatchScore(transfer.finalState),
          }),
          submitCommand: async () => ({ _tag: 'finalizing' }),
          prepareArchive: async () => ({ ...transfer, matchId }),
        }),
    }),
  }

  const app = createTournamentApplication(store, deps)

  const created = await app.createTournament({
    title: 'Cup',
    bracketFormat: 's8',
    gameKey: 'free-pyramid',
    participantMode: 'singles',
  })

  if (!created.ok) throw new Error(created.reason)
  const tournamentId = created.tournamentId
  expect((await app.startTournament(tournamentId)).ok).toBe(false)

  for (let playerNumber = 1; playerNumber <= participantCount; playerNumber++)
    await app.addParticipant(tournamentId, { memberNames: [`Ivan Player${playerNumber}`] })
  // The default label is the surname, so a different first name still collides.
  expect((await app.addParticipant(tournamentId, { memberNames: [' Petro  player1 '] })).ok).toBe(false)
  await beforeDraw?.(app, tournamentId)
  expect((await app.generateDraw(tournamentId, { mode: 'manual' })).ok).toBe(true)
  expect((await app.startTournament(tournamentId)).ok).toBe(true)

  async function read() {
    const result = await app.readAdminTournament(tournamentId, 'en')

    if (!result.ok) throw new Error(result.reason)

    return result.tournament
  }

  async function start(slotNumber: number) {
    const result = await app.startSlotLiveMatch(tournamentId, slotNumber, {
      firstBreakerSeat: 'A',
      tableLabel: '1',
    })

    if (!result.ok) throw new Error(result.reason)

    return result.matchId
  }

  return { app, tournamentId, read, start, store, roomState, matches, deps }
}
