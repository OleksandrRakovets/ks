import { FixedClock, newCommandId, newTournamentId } from '@ks/core'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { afterEach, expect, test, vi } from 'vitest'

import { createApplication } from '../../src/server'
import { TournamentStorage } from '../../src/tournament/storage/tournament-storage'

/** These tests observe D1; publication has its own test. */
const ignore = () => {}

afterEach(() => {
  vi.restoreAllMocks()
})

test('D1 links a pairs draw to its own Matches through discard, restart, archive and a manual correction', async () => {
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  const clock = new FixedClock(new Date('2026-10-12T12:00:00Z'), 'Europe/Kyiv')
  const bindings = { DB: env.DB, MATCH_ROOM: exports.MatchRoom, TOURNAMENT_LIVE: exports.TournamentLive }
  const { tournaments: app, sparring } = createApplication(bindings, clock, ignore)

  const created = await app.createTournament({
    title: 'Cup',
    gameKey: 'free-pyramid',
    bracketFormat: 's8',
    participantMode: 'pairs',
    defaultMatchTargetFrames: 1,
  })

  if (!created.ok) throw new Error(created.reason)
  const tournamentId = created.tournamentId

  for (let teamNumber = 1; teamNumber <= 8; teamNumber++)
    expect(
      (await app.addParticipant(tournamentId, { memberNames: [`Ivan Team${teamNumber}`, 'Petro Partner'] }))
        .ok,
    ).toBe(true)
  expect(await app.listPublicTournaments('en')).toEqual([])
  expect(await app.readPublicTournament(tournamentId, 'en')).toEqual({
    ok: false,
    reason: 'unknown-tournament',
  })
  const draft = await app.readAdminTournament(tournamentId, 'en')

  if (!draft.ok) throw new Error(draft.reason)
  vi.spyOn(TournamentStorage.prototype, 'publish').mockImplementationOnce(async function (
    this: TournamentStorage,
    ...args
  ) {
    expect((await app.updateTournamentSettings(tournamentId, { title: 'Cup' })).ok).toBe(true)

    return this.publish(...args)
  })
  expect(await app.publishRegistration(tournamentId)).toEqual({ ok: false, reason: 'tournament-changed' })
  expect(await app.readTournamentHead(tournamentId)).toBeNull()
  expect((await app.publishRegistration(tournamentId)).ok).toBe(true)
  expect(await app.readTournamentHead(tournamentId)).toEqual({
    status: 'registration',
    revision: draft.tournament.revision + 2,
  })
  expect((await app.generateDraw(tournamentId, { mode: 'manual' })).ok).toBe(true)
  expect((await app.startTournament(tournamentId)).ok).toBe(true)
  expect(await app.listPublicTournaments('en')).toMatchObject([{ participantCount: 8, status: 'active' }])

  const starts = await Promise.all([
    app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'B', tableLabel: '1' }),
    app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '2' }),
  ])

  const started = starts.find((result) => result.ok)

  if (!started) throw new Error('No live match started')
  expect(starts.filter((result) => result.ok)).toHaveLength(1)
  expect((await app.discardSlotLiveMatch(tournamentId, 1, started.matchId)).ok).toBe(true)
  const live = await app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: ' VIP1 ' })

  if (!live.ok) throw new Error(live.reason)
  const { matchId } = live
  // Tournament Matches stay off sparring's lists and pages.
  expect((await sparring.listLiveMatches('en')).matches).toEqual([])
  expect(await sparring.readMatch(matchId, 'en', 'free-pyramid')).toEqual({
    ok: false,
    reason: 'unknown-match',
  })
  expect(await app.admitMatchLive(matchId)).toEqual({ _tag: 'admitted' })
  expect(await sparring.admitMatchLive(matchId)).toEqual({ _tag: 'unknown' })
  expect(await app.readLiveScores(tournamentId)).toMatchObject({
    ok: true,
    scores: [{ matchId, latestSeq: 0 }],
  })
  expect(await app.readMatch(tournamentId, matchId, 'en', 'free-pyramid')).toMatchObject({
    lifecycle: 'active',
    participants: { A: { shortDisplayName: 'Team1 + Partner' } },
  })
  // Interleave a real edit after the finish read its snapshot, before its one guarded write.
  vi.spyOn(TournamentStorage.prototype, 'finishMatch').mockImplementationOnce(async function (
    this: TournamentStorage,
    ...args
  ) {
    expect((await app.updateSlotTableLabel(tournamentId, 1, ' VIP   2 ')).ok).toBe(true)

    return this.finishMatch(...args)
  })

  for (const command of [
    { type: 'frame.commence', seat: 'A' },
    { type: 'frame.concede', seat: 'B' },
  ] as const) {
    expect(
      (
        await app.submitMatchCommand(
          tournamentId,
          matchId,
          { commandId: newCommandId(), source: 'match', command },
          'free-pyramid',
        )
      ).ok,
    ).toBe(true)
  }

  const tournament = { tournamentId, slotNumber: 1, roundKey: 'R1', title: 'Cup', tableLabel: 'VIP 2' }
  expect(await app.readMatch(tournamentId, matchId, 'en', 'free-pyramid')).toMatchObject({
    tournament,
    lifecycle: 'finished',
  })
  expect(await app.admitMatchLive(matchId)).toEqual({ _tag: 'finished' })
  // Names follow the participant, even on a finished Match.
  const team1 = draft.tournament.participants[0]!
  expect(
    (
      await app.updateParticipant(tournamentId, team1.participantId, {
        memberNames: ['Ivan Team1', 'Petro Partner'],
        displayName: 'Renamed',
      })
    ).ok,
  ).toBe(true)
  expect(await app.readMatch(tournamentId, matchId, 'en', 'free-pyramid')).toMatchObject({
    participants: { A: { displayName: 'Renamed' } },
  })
  expect(await app.readMatch(newTournamentId(), matchId, 'en', 'free-pyramid')).toEqual({
    ok: false,
    reason: 'unknown-match',
  })
  const restored = createApplication(bindings, clock, ignore).tournaments
  const score = { framesWonA: 0, framesWonB: 1 } as const
  expect(await restored.finishSlot(tournamentId, 1, { liveMatchId: matchId })).toEqual({
    ok: false,
    reason: 'no-live-match',
  })
  const read = await restored.readPublicTournament(tournamentId, 'en')

  if (!read.ok || read.tournament.status === 'registration') throw new Error('Expected a drawn read')
  expect(read.tournament.slots[0]).toMatchObject({
    status: 'completed',
    resultSource: 'live',
    framesWonBySeat: { A: 1, B: 0 },
    // Its stored score has the one frame's points, but only a points race shows them.
    points: null,
  })
  expect((await restored.recordManualSlotResult(tournamentId, 1, { framesWonA: 1, framesWonB: 0 })).ok).toBe(
    true,
  )

  const start = { firstBreakerSeat: 'A', tableLabel: '1' } as const
  expect(await restored.startSlotLiveMatch(tournamentId, 2, { ...start, tableLabel: '' })).toMatchObject({
    reason: 'invalid-input',
  })
  expect(await restored.recordManualSlotResult(tournamentId, 2, score)).toMatchObject({
    reason: 'no-live-match',
  })

  // Console play round-trips through D1 as a started slot with no Live Match.
  expect((await restored.startSlotConsoleMatch(tournamentId, 2, { tableLabel: '3' })).ok).toBe(true)
  const consoleStartedAt = clock.nowMs()
  const playing = await restored.readPublicTournament(tournamentId, 'en')

  if (!playing.ok || playing.tournament.status === 'registration') throw new Error('Expected a drawn read')
  expect(playing.tournament.slots[1]).toMatchObject({
    startedAt: consoleStartedAt,
    liveMatchId: null,
    liveScore: null,
    tableLabel: '3',
  })
  expect((await restored.cancelSlotConsoleMatch(tournamentId, 2, consoleStartedAt)).ok).toBe(true)

  for (let slotNumber = 2; slotNumber <= 6; slotNumber++) {
    const startedAt = clock.nowMs()
    const room = await restored.startSlotLiveMatch(tournamentId, slotNumber, start)

    if (!room.ok) throw new Error(room.reason)
    clock.fixedDate.setTime(startedAt + 60_000)
    // Round targets default to three frames; a forfeit ends play without them.
    const seen = { liveMatchId: room.matchId }
    const forfeit = { framesWonA: -1, framesWonB: 0, ...seen }
    expect(await restored.saveSlotScore(tournamentId, slotNumber, forfeit)).toEqual({ ok: true })
    expect(
      await restored.finishSlot(tournamentId, slotNumber, {
        ...seen,
        seenScore: { framesWonA: -1, framesWonB: 0 },
      }),
    ).toEqual({ ok: true })
    const after = await restored.readAdminTournament(tournamentId, 'en')

    if (!after.ok) throw new Error(after.reason)
    expect(after.tournament.slots[slotNumber - 1]).toMatchObject({
      startedAt,
      endedAt: clock.nowMs(),
      liveMatchId: null,
      resultSource: 'manual',
    })
  }

  expect((await sparring.listFinishedMatches('en', '2026-10-12')).matches).toEqual([])
  const final = await restored.startSlotLiveMatch(tournamentId, 7, start)

  if (!final.ok) throw new Error(final.reason)

  vi.spyOn(TournamentStorage.prototype, 'updateSettings').mockImplementationOnce(async function (
    this: TournamentStorage,
    ...args
  ) {
    const seen = { liveMatchId: final.matchId }
    expect(
      (await restored.saveSlotScore(tournamentId, 7, { framesWonA: -1, framesWonB: 0, ...seen })).ok,
    ).toBe(true)
    const seenScore = { framesWonA: -1, framesWonB: 0 }
    expect((await restored.finishSlot(tournamentId, 7, { ...seen, seenScore })).ok).toBe(true)

    return this.updateSettings(...args)
  })
  expect(await restored.updateTournamentSettings(tournamentId, { title: 'Stale' })).toEqual({
    ok: false,
    reason: 'tournament-changed',
  })
  expect(await restored.listPublicTournaments('en')).toMatchObject([
    { title: 'Cup', status: 'finished', endedAt: clock.nowMs() },
  ])
  expect((await restored.clearSlotResult(tournamentId, 7)).ok).toBe(true)
  expect(await restored.listPublicTournaments('en')).toMatchObject([{ status: 'active', endedAt: null }])
  vi.spyOn(TournamentStorage.prototype, 'startMatch').mockImplementationOnce(async function (
    this: TournamentStorage,
    ...args
  ) {
    expect((await restored.clearSlotResult(tournamentId, 5)).ok).toBe(true)

    return this.startMatch(...args)
  })
  expect(await restored.startSlotLiveMatch(tournamentId, 7, start)).toEqual({
    ok: false,
    reason: 'slot-changed',
  })
  const after = await restored.readAdminTournament(tournamentId, 'en')

  if (!after.ok) throw new Error(after.reason)
  expect(after.tournament.slots[6]).toMatchObject({ status: 'waiting', liveMatchId: null })
  expect(await restored.readLiveScores(tournamentId)).toEqual({ ok: true, scores: [] })
})

test('a long pyramid slot shows its stored Match points until a manual result corrects them', async () => {
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  const clock = new FixedClock(new Date('2026-10-12T12:00:00Z'), 'Europe/Kyiv')
  const bindings = { DB: env.DB, MATCH_ROOM: exports.MatchRoom, TOURNAMENT_LIVE: exports.TournamentLive }
  const { tournaments: app } = createApplication(bindings, clock, ignore)

  const created = await app.createTournament({
    title: 'Long Cup',
    gameKey: 'free-pyramid-long',
    bracketFormat: 's8',
    participantMode: 'singles',
    defaultFrameTargetPoints: 2,
    gameConfiguration: { rackRollover: 14 },
  })

  if (!created.ok) throw new Error(created.reason)
  const { tournamentId } = created

  for (let player = 1; player <= 8; player++)
    await app.addParticipant(tournamentId, { memberNames: [`Ivan Player${player}`] })
  await app.generateDraw(tournamentId, { mode: 'manual' })
  await app.startTournament(tournamentId)
  const started = await app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '1' })

  if (!started.ok) throw new Error(started.reason)
  const { matchId } = started

  for (const [source, command] of [
    ['match', { type: 'frame.commence', seat: 'A' }],
    ['game', { type: 'pot.record', seat: 'B', pottedBallCount: 1 }],
    ['game', { type: 'pot.record', seat: 'A', pottedBallCount: 2 }],
    ['game', { type: 'frame.award', seat: 'A' }],
  ] as const)
    expect(
      (
        await app.submitMatchCommand(
          tournamentId,
          matchId,
          { commandId: newCommandId(), source, command },
          'free-pyramid-long',
        )
      ).ok,
    ).toBe(true)

  const slot = async () => {
    const read = await app.readPublicTournament(tournamentId, 'en')

    if (!read.ok || read.tournament.status === 'registration') throw new Error('Expected a drawn read')

    return read.tournament.slots[0]
  }

  expect(await slot()).toMatchObject({
    resultSource: 'live',
    liveMatchId: matchId,
    framesWonBySeat: { A: 1, B: 0 },
    points: { A: 2, B: 1 },
  })
  const correction = { framesWonA: 1, framesWonB: 0, manualFrames: [{ A: 2, B: 0 }] }
  expect((await app.recordManualSlotResult(tournamentId, 1, correction)).ok).toBe(true)
  expect(await slot()).toMatchObject({ resultSource: 'manual', liveMatchId: matchId, points: { A: 2, B: 0 } })
})

test('a finish that fails midway commits nothing, and a later command records it', async () => {
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  const clock = new FixedClock(new Date('2026-10-12T12:00:00Z'), 'Europe/Kyiv')
  const bindings = { DB: env.DB, MATCH_ROOM: exports.MatchRoom, TOURNAMENT_LIVE: exports.TournamentLive }
  const { tournaments: app } = createApplication(bindings, clock, ignore)

  const created = await app.createTournament({
    title: 'Cup',
    gameKey: 'free-pyramid',
    bracketFormat: 's8',
    participantMode: 'singles',
    defaultMatchTargetFrames: 1,
  })

  if (!created.ok) throw new Error(created.reason)
  const { tournamentId } = created

  for (let player = 1; player <= 8; player++)
    await app.addParticipant(tournamentId, { memberNames: [`Ivan Player${player}`] })
  await app.generateDraw(tournamentId, { mode: 'manual' })
  await app.startTournament(tournamentId)
  const started = await app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '1' })

  if (!started.ok) throw new Error(started.reason)
  const { matchId } = started

  const submit = (type: string, seat: 'A' | 'B') =>
    app.submitMatchCommand(
      tournamentId,
      matchId,
      { commandId: newCommandId(), source: 'match', command: { type, seat } },
      'free-pyramid',
    )

  expect((await submit('frame.commence', 'A')).ok).toBe(true)
  // An archive the batch does not expect fails its insert, after the revision, Match and slot steps.
  await env.DB.prepare(
    "INSERT INTO match_archives (match_id, source_latest_seq, protocol_version, rows_json, state_json, created_at) VALUES (?, 1, 1, '[]', '{}', 1)",
  )
    .bind(matchId)
    .run()

  const slot = () => env.DB.prepare('SELECT * FROM tournament_slots WHERE slot_number = 1').first()
  const slotBefore = await slot()
  const before = await app.readAdminTournament(tournamentId, 'en')

  if (!before.ok) throw new Error(before.reason)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await expect(submit('frame.concede', 'B')).rejects.toThrow('UNIQUE constraint failed')

  const rows = async () => ({
    match: await env.DB.prepare('SELECT status FROM tournament_matches WHERE match_id = ?')
      .bind(matchId)
      .first(),
    results: await env.DB.prepare('SELECT count(*) AS count FROM tournament_match_results').first(),
  })

  const after = await app.readAdminTournament(tournamentId, 'en')

  if (!after.ok) throw new Error(after.reason)
  expect(after.tournament.revision).toBe(before.tournament.revision)
  expect(await slot()).toEqual(slotBefore)
  expect(slotBefore).toMatchObject({ live_match_id: matchId, result_source: null })
  expect(await rows()).toEqual({ match: { status: 'active' }, results: { count: 0 } })

  // Once the stray archive is gone, the next command POST records the finished room.
  await env.DB.prepare('DELETE FROM match_archives WHERE match_id = ?').bind(matchId).run()
  expect(await submit('frame.commence', 'A')).toEqual({ ok: false, reason: 'match-locked' })
  expect(await rows()).toEqual({ match: { status: 'finished' }, results: { count: 1 } })
  const finished = await app.readAdminTournament(tournamentId, 'en')

  if (!finished.ok) throw new Error(finished.reason)
  expect(finished.tournament.revision).toBe(before.tournament.revision + 1)
  expect(finished.tournament.slots[0]).toMatchObject({ resultSource: 'live', winnerSide: 'A' })
})

test('a tournament feed hears each commit once, and losing it fails no write', async () => {
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  const clock = new FixedClock(new Date('2026-10-12T12:00:00Z'), 'Europe/Kyiv')
  const bindings = { DB: env.DB, MATCH_ROOM: exports.MatchRoom, TOURNAMENT_LIVE: exports.TournamentLive }
  const scheduled: Array<Promise<void>> = []

  const { tournaments: app } = createApplication(bindings, clock, (work) => {
    scheduled.push(work)
  })

  const created = await app.createTournament({
    title: 'Cup',
    gameKey: 'free-pyramid',
    bracketFormat: 's8',
    participantMode: 'singles',
    defaultMatchTargetFrames: 1,
  })

  if (!created.ok) throw new Error(created.reason)
  const { tournamentId } = created

  for (let player = 1; player <= 8; player++)
    await app.addParticipant(tournamentId, { memberNames: [`Ivan Player${player}`] })
  await app.generateDraw(tournamentId, { mode: 'manual' })

  const upgrade = await exports.TournamentLive.getByName(tournamentId).fetch('https://tournament-live/', {
    headers: { Upgrade: 'websocket' },
  })

  const socket = upgrade.webSocket!
  const received: Array<unknown> = []
  socket.addEventListener('message', (event) => {
    received.push(JSON.parse(String(event.data)))
  })
  socket.accept()

  const revision = async () => (await app.readTournamentHead(tournamentId))!.revision

  const heard = async (count: number) => {
    await vi.waitFor(() => expect(received.length).toBeGreaterThanOrEqual(count))

    return received.slice(count - 1)
  }

  const bracketChanged = async () => ({
    contractVersion: 1,
    type: 'bracket-changed',
    revision: await revision(),
  })

  expect(await heard(1)).toEqual([{ contractVersion: 1, type: 'ready' }])
  // Draft edits stay quiet; publishing the draw announces itself.
  expect((await app.startTournament(tournamentId)).ok).toBe(true)
  expect(await heard(2)).toEqual([await bracketChanged()])
  const started = await app.startSlotLiveMatch(tournamentId, 1, { firstBreakerSeat: 'A', tableLabel: '1' })

  if (!started.ok) throw new Error(started.reason)
  const { matchId } = started
  expect(await heard(3)).toEqual([await bracketChanged()])

  const submit = async (commandId: ReturnType<typeof newCommandId>, type: string, seat: 'A' | 'B') =>
    app.submitMatchCommand(
      tournamentId,
      matchId,
      { commandId, source: 'match', command: { type, seat } },
      'free-pyramid',
    )

  const commence = newCommandId()
  expect(await submit(commence, 'frame.commence', 'A')).toMatchObject({ outcome: { _tag: 'accepted' } })
  expect(await heard(4)).toMatchObject([{ type: 'score', update: { matchId, latestSeq: 1 } }])

  // A stored retry and a rejection commit nothing new, so the next message is the table edit's.
  expect(await submit(commence, 'frame.commence', 'A')).toMatchObject({ outcome: { _tag: 'accepted' } })
  expect(await submit(newCommandId(), 'frame.commence', 'A')).toMatchObject({
    outcome: { _tag: 'rejected' },
  })
  expect((await app.updateSlotTableLabel(tournamentId, 1, '2')).ok).toBe(true)
  expect(await heard(5)).toEqual([await bracketChanged()])

  expect((await submit(newCommandId(), 'frame.concede', 'B')).ok).toBe(true)
  await heard(7)
  expect(received.slice(5)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'score', update: expect.objectContaining({ latestSeq: 2 }) }),
      await bracketChanged(),
    ]),
  )

  const hub = (bracketChanged: () => Promise<void>) => {
    const stub = Object.assign(exports.TournamentLive.getByName(tournamentId), { bracketChanged })

    return createApplication({ ...bindings, TOURNAMENT_LIVE: { getByName: () => stub } }, clock, (work) => {
      scheduled.push(work)
    }).tournaments
  }

  // A hub that never answers holds no write.
  const stalled = hub(() => new Promise<void>(() => {}))
  expect((await stalled.startSlotConsoleMatch(tournamentId, 2, { tableLabel: '3' })).ok).toBe(true)

  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

  const offline = hub(async () => {
    throw new Error('unreachable')
  })

  scheduled.length = 0
  expect((await offline.updateSlotTableLabel(tournamentId, 2, '4')).ok).toBe(true)
  await Promise.all(scheduled)
  expect(logged).toHaveBeenCalledWith(
    expect.objectContaining({ event: 'tournament-live.publish-failed', revision: await revision() }),
  )
  expect(received).toHaveLength(7)
  socket.close()
})
