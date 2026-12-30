import { completesTournament, decideTournamentCommand } from '@ks/competition'
import {
  BracketSeedAssignments,
  createBracketDraw,
  evaluateTournament,
  getBracketTemplate,
  InvalidBracketError,
  MatchCreationDefinition,
} from '@ks/competition/definitions'
import {
  type Clock,
  type MatchCommand,
  type MatchId,
  newTournamentId,
  newTournamentParticipantId,
  type Seat,
  type TournamentId,
  type TournamentParticipantId,
  type UnixEpochMilliseconds,
} from '@ks/core'
import { type GameKey, isPointsRace, registry } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'
import * as v from 'valibot'

import { type MatchCatalog, MatchFinalizationError, type MatchLifecycle } from '../match/contract'
import type { MatchRoomArchiveTransfer } from '../match/match-room'
import { presentName, splitGuestDisplayName } from '../player/participant'
import {
  AddTournamentParticipantInput,
  beforePlay,
  CreateTournamentInput,
  defaultParticipantDisplayName,
  FinishSlotInput,
  GenerateTournamentDrawInput,
  type ManualFrames,
  ParticipantDisplayName,
  type PublicTournamentListEntry,
  type PublicTournamentView,
  RecordManualSlotResultInput,
  type RoundTargets,
  SaveSlotScoreInput,
  StartSlotConsoleMatchInput,
  StartSlotLiveMatchInput,
  TableLabel,
  type TournamentLink,
  type TournamentListEntry,
  type TournamentView,
  UpdateTournamentSettingsInput,
} from './contract'
import { projectTournament, savedScore, targets } from './projections'
import { type LiveScore, projectPublicRegistration, projectPublicTournament } from './public-projection'
import type { ParticipantRecord, SlotRecord, TournamentSnapshot } from './storage/records'
import type { TournamentStorage } from './storage/tournament-storage'

type Storage = Pick<TournamentStorage, keyof TournamentStorage>

const ok = { ok: true } as const

const missing = fail('unknown-tournament')

const invalid = fail('invalid-input')

const locked = fail('invalid-status')

const changed = fail('tournament-changed')

const emptySlotFields = {
  liveMatchId: null,
  startedAt: null,
  endedAt: null,
  resultSource: null,
  winnerSide: null,
  framesWonA: null,
  framesWonB: null,
  manualFrames: null,
  targetFramesOverride: null,
  frameTargetsOverride: null,
}

export type TournamentDependencies = {
  clock: Clock
  newMatchId(): MatchId
  newControlSecret(): string
  lifecycle: MatchLifecycle
}

export function createTournamentApplication(store: Storage, deps: TournamentDependencies) {
  const { clock } = deps

  /** The tournament's Matches for the shared lifecycle; a page's catalog sees only its own tournament's. */
  function catalog(tournamentId?: TournamentId): MatchCatalog {
    return {
      find: async (matchId) => {
        const match = await store.findMatch(matchId)

        // A Match whose slot was never linked stays unknown to every read.
        if (
          !match ||
          match.status === 'creating' ||
          (tournamentId !== undefined && match.tournamentId !== tournamentId)
        )
          return null

        return {
          ...match,
          // Names follow the participant, so a corrected typo shows on every page.
          participants: async () => {
            const participants = await store.listParticipants(match.tournamentId)

            return {
              A: seat(participants, match.participantIds.A),
              B: seat(participants, match.participantIds.B),
            }
          },
        }
      },
      finish: finishMatch,
      discard: discardMatch,
    }
  }

  /**
   * Records the room's result in one batch, retrying while other edits win the revision. A repeat
   * confirms the result already recorded.
   */
  async function finishMatch(transfer: MatchRoomArchiveTransfer) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { match, tournament, row } = await linked(transfer.matchId)

      if (match.status === 'finished') return store.confirmFinish(transfer)

      if (match.status !== 'active')
        throw new MatchFinalizationError(`Tournament Match ${match.matchId} is ${match.status}`)
      const evaluated = evaluateTournament(tournament)

      // The snapshot was read with the Match, and an active Match's slot stays linked and in play.
      if (
        row.liveMatchId !== match.matchId ||
        tournament.status !== 'active' ||
        evaluated.slots[row.slotNumber - 1]?.phase !== 'playing'
      )
        throw new MatchFinalizationError(`Unplayable slot ${row.slotNumber} for ${match.matchId}`)

      const settled: SlotRecord = {
        ...row,
        updatedAt: clock.nowMs(),
        endedAt: transfer.endedAt,
        resultSource: 'live',
        winnerSide: transfer.finalState.winnerSeat,
        framesWonA: transfer.finalState.framesWonBySeat.A,
        framesWonB: transfer.finalState.framesWonBySeat.B,
        // Points the console saved during play do not describe the referee's result.
        manualFrames: null,
      }

      const complete = completion(tournament, completesTournament(evaluated, row.slotNumber), settled)

      if (await store.finishMatch(tournament, transfer, settled, ...complete)) return
    }

    throw new Error(`Tournament changed repeatedly while finishing ${transfer.matchId}`)
  }

  /** Completes a room-first discard: the Match is discarded and its slot returns to the queue. */
  async function discardMatch(matchId: MatchId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { match, tournament, row } = await linked(matchId)

      if (match.status === 'discarded') return

      if (match.status !== 'active' || row.liveMatchId !== matchId || row.resultSource)
        throw new Error(`Tournament Match ${matchId} cannot be discarded`)

      if (
        await store.discardMatch(tournament, matchId, { ...row, ...emptySlotFields, updatedAt: clock.nowMs() })
      )
        return
    }

    throw new Error(`Tournament changed repeatedly while discarding ${matchId}`)
  }

  /** A Match with its tournament and the slot that started it, as one consistent read. */
  async function linked(matchId: MatchId) {
    const found = await store.findMatchInTournament(matchId)

    if (!found) throw new Error(`Unknown Tournament Match ${matchId}`)
    const { match, tournament } = found
    const row = tournament.slots.find((slot) => slot.slotNumber === match.slotNumber)

    if (!row) throw new Error(`Missing slot ${match.slotNumber} for ${matchId}`)

    return { match, tournament, row }
  }

  async function list(locale: SupportedLocale, admin: boolean): Promise<ReadonlyArray<TournamentListEntry>> {
    const records = await store.list(admin)

    return records.map(
      ({
        tournamentId,
        title,
        gameKey,
        participantMode,
        bracketFormat,
        status,
        createdAt,
        startedAt,
        endedAt,
        participantCount,
      }) =>
        ({
          tournamentId,
          title,
          gameKey,
          gameTitle: registry[gameKey].meta.title[locale],
          participantMode,
          bracketFormat,
          status,
          createdAt,
          startedAt,
          endedAt,
          participantCount,
        }) as const,
    )
  }

  async function listPublic(locale: SupportedLocale): Promise<ReadonlyArray<PublicTournamentListEntry>> {
    const entries = await list(locale, false)

    return entries.map(({ bracketFormat, status, ...entry }) => {
      if (status === 'draft') throw new Error(`Draft ${entry.tournamentId} in the public list`)

      // The format can still change until the draw.
      return status === 'registration' ? { ...entry, status } : { ...entry, status, bracketFormat }
    })
  }

  async function saveParticipant(
    tournamentId: TournamentId,
    input: AddTournamentParticipantInput,
    editedParticipantId?: TournamentParticipantId,
  ) {
    const tournament = await store.find(tournamentId)

    if (!tournament) return missing

    if (
      tournament.status === 'finished' ||
      (editedParticipantId === undefined && !beforePlay(tournament.status))
    )
      return locked

    const existing = tournament.participants.find(
      (participant) => participant.participantId === editedParticipantId,
    )

    if (editedParticipantId !== undefined && !existing) return fail('unknown-participant')
    const parsed = v.safeParse(AddTournamentParticipantInput, input)

    if (!parsed.success) return invalid
    const { memberNames } = parsed.output
    const displayName = parsed.output.displayName ?? defaultParticipantDisplayName(memberNames)

    const expectedMembers = tournament.participantMode === 'pairs' ? 2 : 1

    if (memberNames.length !== expectedMembers || !v.is(ParticipantDisplayName, displayName)) return invalid

    if (
      tournament.participants.some(
        (participant) =>
          participant.participantId !== editedParticipantId &&
          participant.displayName.toLowerCase() === displayName.toLowerCase(),
      )
    )
      return fail('duplicate-display-name')
    const participantId = existing?.participantId ?? newTournamentParticipantId()

    const saved = await store.saveParticipant(
      tournament,
      {
        tournamentId,
        participantId,
        memberNames,
        displayName,
        createdAt: existing?.createdAt ?? clock.nowMs(),
        seedOrder: existing?.seedOrder ?? (tournament.participants.at(-1)?.seedOrder ?? 0) + 1,
      },
      !existing,
    )

    if (!saved) return changed

    return { ...ok, participantId } as const
  }

  async function saveDraw(
    tournamentId: TournamentId,
    request: { generate: GenerateTournamentDrawInput } | { manual: BracketSeedAssignments } | { start: true },
  ) {
    const tournament = await store.find(tournamentId)

    if (!tournament) return missing

    if (!beforePlay(tournament.status)) return locked
    let drawSeeds = tournament.drawSeeds

    if ('generate' in request) {
      const parsed = v.safeParse(GenerateTournamentDrawInput, request.generate)

      if (!parsed.success) return invalid

      try {
        drawSeeds = createBracketDraw(
          tournament.bracketFormat,
          tournament.participants.map((participant) => participant.participantId),
          parsed.output,
        )
      } catch (error) {
        if (error instanceof InvalidBracketError) return fail('invalid-draw')
        throw error
      }
    }

    if ('manual' in request) drawSeeds = request.manual
    const format = getBracketTemplate(tournament.bracketFormat)

    if (
      !v.is(BracketSeedAssignments, drawSeeds) ||
      drawSeeds.length !== format.size ||
      tournament.participants.length < format.minParticipants ||
      drawSeeds.filter(Boolean).length !== tournament.participants.length ||
      !tournament.participants.every((participant) => drawSeeds.includes(participant.participantId))
    )
      return fail('invalid-draw')

    const saved = await store.saveDraw(
      'start' in request
        ? { ...tournament, drawSeeds, status: 'active', startedAt: clock.nowMs() }
        : { ...tournament, drawSeeds },
    )

    if (!saved) return changed

    return { ...ok, drawSeeds } as const
  }

  return {
    async createTournament(input: CreateTournamentInput) {
      const parsed = v.safeParse(CreateTournamentInput, input)

      if (!parsed.success) return invalid

      const {
        title,
        gameKey,
        participantMode,
        bracketFormat,
        gameConfiguration,
        defaultFrameTargetPoints,
        defaultMatchTargetFrames,
        roundTargets,
      } = parsed.output

      const tournamentId = newTournamentId()
      await store.create({
        revision: 0,
        tournamentId,
        title,
        gameKey,
        participantMode,
        bracketFormat,
        status: 'draft',
        drawSeeds: null,
        createdAt: clock.nowMs(),
        startedAt: null,
        endedAt: null,
        gameConfiguration: gameConfiguration ?? null,
        defaultFrameTargetPoints:
          defaultFrameTargetPoints ?? registry[gameKey].meta.defaultFrameTargetPointsBySeat.A,
        roundTargets: rounds(
          bracketFormat,
          roundTargets,
          defaultMatchTargetFrames ?? (isPointsRace(gameKey) ? 1 : 3),
        ),
      })

      return { ...ok, tournamentId } as const
    },

    async updateTournamentSettings(tournamentId: TournamentId, input: UpdateTournamentSettingsInput) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing
      const parsed = v.safeParse(UpdateTournamentSettingsInput, input)

      if (!parsed.success) return invalid
      const settings = parsed.output

      if (tournament.status === 'finished' && Object.keys(settings).some((field) => field !== 'title'))
        return locked

      if (
        !beforePlay(tournament.status) &&
        (settings.bracketFormat || settings.participantMode || settings.gameConfiguration)
      )
        return locked

      if (
        settings.participantMode &&
        settings.participantMode !== tournament.participantMode &&
        tournament.participants.length
      )
        return fail('participants-present')
      const bracketFormat = settings.bracketFormat ?? tournament.bracketFormat
      const gameConfiguration = settings.gameConfiguration ?? tournament.gameConfiguration
      const pointsRace = isPointsRace(tournament.gameKey)

      if (settings.roundTargets) {
        const decision = decideTournamentCommand(evaluateTournament(tournament), {
          type: 'change-targets',
          roundTargets: settings.roundTargets,
        })

        if (!decision.ok) return decision
      }

      if (
        (tournament.gameKey === 'free-pyramid-long' && !gameConfiguration?.rackRollover) ||
        (pointsRace && Object.values(settings.roundTargets ?? {}).some((targetFrames) => targetFrames !== 1))
      )
        return invalid

      const resized =
        getBracketTemplate(bracketFormat).size !== getBracketTemplate(tournament.bracketFormat).size

      const saved = await store.updateSettings(
        {
          ...tournament,
          title: settings.title ?? tournament.title,
          participantMode: settings.participantMode ?? tournament.participantMode,
          defaultFrameTargetPoints: settings.defaultFrameTargetPoints ?? tournament.defaultFrameTargetPoints,
          gameConfiguration,
          bracketFormat,
          roundTargets: rounds(
            bracketFormat,
            { ...tournament.roundTargets, ...settings.roundTargets },
            pointsRace ? 1 : 3,
          ),
        },
        resized,
      )

      return saved ? ok : changed
    },

    /** Publishes a draft's registration: its page lists participants while the organizer keeps adding them. */
    async publishRegistration(tournamentId: TournamentId) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      if (tournament.status !== 'draft') return locked

      return (await store.publish({ ...tournament, status: 'registration' })) ? ok : changed
    },

    async deleteTournament(tournamentId: TournamentId) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      if (tournament.status !== 'draft') return locked

      return (await store.delete(tournament)) ? ok : changed
    },

    addParticipant: (tournamentId: TournamentId, input: AddTournamentParticipantInput) =>
      saveParticipant(tournamentId, input),

    updateParticipant: (
      tournamentId: TournamentId,
      participantId: TournamentParticipantId,
      input: AddTournamentParticipantInput,
    ) => saveParticipant(tournamentId, input, participantId),

    async removeParticipant(tournamentId: TournamentId, participantId: TournamentParticipantId) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      if (!beforePlay(tournament.status)) return locked

      if (!tournament.participants.some((participant) => participant.participantId === participantId))
        return fail('unknown-participant')

      return (await store.removeParticipant(tournament, participantId)) ? ok : changed
    },

    generateDraw: (tournamentId: TournamentId, input: GenerateTournamentDrawInput) =>
      saveDraw(tournamentId, { generate: input }),

    setManualDraw: (tournamentId: TournamentId, seeds: BracketSeedAssignments) =>
      saveDraw(tournamentId, { manual: seeds }),

    startTournament: (tournamentId: TournamentId) => saveDraw(tournamentId, { start: true }),

    async startSlotLiveMatch(tournamentId: TournamentId, slotNumber: number, input: StartSlotLiveMatchInput) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), { type: 'start', slotNumber })

      if (!decision.ok) return decision
      const now = clock.nowMs()
      const row = slotRecord(tournament, slotNumber, now)
      const parsed = v.safeParse(StartSlotLiveMatchInput, input)

      if (!parsed.success) return invalid

      const { tableLabel, firstBreakerSeat, matchTargetFrames, frameTargetPointsBySeat } = parsed.output

      const defaults = targets(tournament, slotNumber)

      const effective = {
        matchTargetFrames: matchTargetFrames ?? defaults.matchTargetFrames,
        frameTargetPointsBySeat: frameTargetPointsBySeat ?? defaults.frameTargetPointsBySeat,
      }

      const definition = v.safeParse(MatchCreationDefinition, {
        gameKey: tournament.gameKey,
        gameConfiguration: tournament.gameConfiguration ?? undefined,
        firstBreakerSeat,
        targets: effective,
      })

      if (!definition.success) return invalid
      const matchId = deps.newMatchId()

      await store.beginMatch({
        matchId,
        tournamentId,
        slotNumber,
        gameKey: tournament.gameKey,
        participantIds: decision.participants,
        createdAt: now,
      })

      const room = await deps.lifecycle.createRoom({
        ...definition.output,
        matchId,
        controlSecret: deps.newControlSecret(),
        createdAt: now,
        tournamentId,
      })

      if (room === 'conflict') return fail('initialization-conflict')

      // Freeze the room's actual targets even when the referee used the round defaults. A Match
      // whose slot was not linked stays creating, which no read shows.
      try {
        const started = await store.startMatch(tournament, matchId, {
          ...row,
          liveMatchId: matchId,
          tableLabel,
          startedAt: now,
          targetFramesOverride: effective.matchTargetFrames,
          frameTargetsOverride: effective.frameTargetPointsBySeat,
        })

        if (started) return { ...ok, matchId } as const
      } catch (error) {
        try {
          await deps.lifecycle.lockForDiscard(matchId)
        } catch (cleanupError) {
          console.error({ event: 'tournament.cleanup-failed', matchId, cleanupError })
        }

        throw error
      }

      await deps.lifecycle.lockForDiscard(matchId)

      return fail('slot-changed')
    },

    /** Starts play that is scored only in the console: no MatchRoom, so no Live Match link. */
    async startSlotConsoleMatch(
      tournamentId: TournamentId,
      slotNumber: number,
      input: StartSlotConsoleMatchInput,
    ) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), { type: 'start', slotNumber })

      if (!decision.ok) return decision
      const parsed = v.safeParse(StartSlotConsoleMatchInput, input)

      if (!parsed.success) return invalid
      const { tableLabel, matchTargetFrames } = parsed.output

      if (isPointsRace(tournament.gameKey) && (matchTargetFrames ?? 1) !== 1) return invalid
      const now = clock.nowMs()

      const saved = await store.saveSlot(tournament, {
        ...slotRecord(tournament, slotNumber, now),
        tableLabel,
        startedAt: now,
        targetFramesOverride: matchTargetFrames ?? targets(tournament, slotNumber).matchTargetFrames,
      })

      return saved ? ok : fail('slot-changed')
    },

    /** Undoes a console start. Takes the start time the caller saw, so a stale request cannot undo a later one. */
    async cancelSlotConsoleMatch(
      tournamentId: TournamentId,
      slotNumber: number,
      startedAt: UnixEpochMilliseconds,
    ) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'discard',
        slotNumber,
        consoleStartedAt: startedAt,
      })

      if (!decision.ok) return decision
      const row = slotRecord(tournament, slotNumber, clock.nowMs())
      const saved = await store.saveSlot(tournament, { ...row, ...emptySlotFields })

      return saved ? ok : fail('slot-changed')
    },

    async updateSlotTableLabel(tournamentId: TournamentId, slotNumber: number, label: string | null) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'edit-table',
        slotNumber,
      })

      if (!decision.ok) return decision
      const parsed = v.safeParse(v.nullable(TableLabel), label)

      if (!parsed.success) return invalid

      const saved = await store.saveSlot(tournament, {
        ...slotRecord(tournament, slotNumber, clock.nowMs()),
        tableLabel: parsed.output,
      })

      return saved ? ok : fail('slot-changed')
    },

    /** Takes the Live Match the caller saw, so a stale request cannot discard its replacement. */
    async discardSlotLiveMatch(tournamentId: TournamentId, slotNumber: number, liveMatchId: MatchId) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'discard',
        slotNumber,
        liveMatchId,
      })

      if (!decision.ok) return decision

      return deps.lifecycle.discard(catalog(tournamentId), liveMatchId, tournament.gameKey)
    },

    /** Saves the current score of a playing slot; only `finishSlot` turns it into a result. */
    async saveSlotScore(tournamentId: TournamentId, slotNumber: number, input: SaveSlotScoreInput) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing
      const parsed = v.safeParse(SaveSlotScoreInput, input)

      if (
        !parsed.success ||
        !hasSlot(tournament, slotNumber) ||
        !areFramePointsValid(tournament, parsed.output.manualFrames)
      )
        return invalid
      const { liveMatchId, consoleStartedAt, framesWonA, framesWonB, manualFrames } = parsed.output
      const row = slotRecord(tournament, slotNumber, clock.nowMs())

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'enter-score',
        slotNumber,
        liveMatchId,
        consoleStartedAt,
        score: { A: framesWonA, B: framesWonB },
        matchTargetFrames: targets(tournament, slotNumber, row).matchTargetFrames,
      })

      if (!decision.ok) return decision

      const saved = await store.saveSlot(tournament, {
        ...row,
        framesWonA,
        framesWonB,
        manualFrames: manualFrames ?? null,
      })

      return saved ? ok : fail('slot-changed')
    },

    /** Records the saved score as the result of a playing slot, ending its Live Match if it has one. */
    async finishSlot(tournamentId: TournamentId, slotNumber: number, input: FinishSlotInput) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing
      const parsed = v.safeParse(FinishSlotInput, input)

      if (!parsed.success || !hasSlot(tournament, slotNumber)) return invalid
      const { liveMatchId, consoleStartedAt, seenScore } = parsed.output

      const seen = seenScore
        ? {
            framesWonBySeat: { A: seenScore.framesWonA, B: seenScore.framesWonB },
            manualFrames: seenScore.manualFrames ?? null,
          }
        : null

      const now = clock.nowMs()

      const decide = (current: TournamentSnapshot, row: SlotRecord) =>
        decideTournamentCommand(evaluateTournament(current), {
          type: 'finish',
          slotNumber,
          liveMatchId,
          consoleStartedAt,
          saved: savedScore(row),
          seen,
          matchTargetFrames: targets(current, slotNumber, row).matchTargetFrames,
        })

      const decided = (current: SlotRecord, winnerSide: Seat): SlotRecord => ({
        ...current,
        resultSource: 'manual',
        winnerSide,
        endedAt: now,
        updatedAt: now,
      })

      const row = slotRecord(tournament, slotNumber, now)
      const decision = decide(tournament, row)

      if (!decision.ok) return decision
      // What the organizer approved; a later save cannot replace it once the room is gone.
      const { framesWonA, framesWonB, manualFrames } = row

      if (liveMatchId !== undefined) {
        // The room arbitrates against the referee first. The match can no longer change, so retry the
        // one D1 write of the discard and the result when another edit wins the revision.
        if ((await deps.lifecycle.lockForDiscard(liveMatchId))._tag === 'finalizing')
          return fail('slot-changed')

        for (let attempt = 0; attempt < 3; attempt++) {
          const latest = await linked(liveMatchId)

          if (latest.match.status !== 'active' || latest.row.liveMatchId !== liveMatchId) break
          const approved = { ...latest.row, framesWonA, framesWonB, manualFrames }
          const current = decide(latest.tournament, approved)

          if (!current.ok) break
          const settled = { ...decided(approved, current.winnerSide), liveMatchId: null }

          if (
            await store.discardMatch(
              latest.tournament,
              liveMatchId,
              settled,
              ...completion(latest.tournament, current.completesTournament, settled),
            )
          )
            return ok
        }

        return fail('slot-changed')
      }

      const saved = await finish(
        store,
        tournament,
        decision.completesTournament,
        decided(row, decision.winnerSide),
      )

      return saved ? ok : fail('slot-changed')
    },

    /** Edits a recorded result; the new score must name a winner, like a finish. */
    async recordManualSlotResult(
      tournamentId: TournamentId,
      slotNumber: number,
      input: RecordManualSlotResultInput,
    ) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      if (beforePlay(tournament.status)) return locked
      const parsed = v.safeParse(RecordManualSlotResultInput, input)

      if (
        !parsed.success ||
        !hasSlot(tournament, slotNumber) ||
        !areFramePointsValid(tournament, parsed.output.manualFrames)
      )
        return invalid
      const { framesWonA, framesWonB, manualFrames, tableLabel } = parsed.output
      const now = clock.nowMs()
      const row = slotRecord(tournament, slotNumber, now)

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'manual-result',
        slotNumber,
        score: { A: framesWonA, B: framesWonB },
        matchTargetFrames: targets(tournament, slotNumber, row).matchTargetFrames,
      })

      if (!decision.ok) return decision

      const saved = await finish(store, tournament, decision.completesTournament, {
        ...row,
        resultSource: 'manual',
        tableLabel: tableLabel === undefined ? row.tableLabel : tableLabel,
        winnerSide: decision.winnerSide,
        framesWonA,
        framesWonB,
        manualFrames: manualFrames ?? null,
        endedAt: row.endedAt ?? now,
        updatedAt: now,
      })

      return saved ? ok : fail('slot-changed')
    },

    async clearSlotResult(tournamentId: TournamentId, slotNumber: number) {
      const tournament = await store.find(tournamentId)

      if (!tournament) return missing

      const decision = decideTournamentCommand(evaluateTournament(tournament), {
        type: 'clear-result',
        slotNumber,
      })

      if (!decision.ok) return decision
      const row = slotRecord(tournament, slotNumber, clock.nowMs())
      const saved = await store.saveSlot(tournament, { ...row, ...emptySlotFields }, 'active', null)

      return saved ? ok : fail('slot-changed')
    },

    /** Null for a draft or unknown tournament, which has no public page. */
    readTournamentHead: (tournamentId: TournamentId) => store.readHead(tournamentId),

    listAdminTournaments: (locale: SupportedLocale) => list(locale, true),
    listPublicTournaments: listPublic,

    async readPublicTournament(tournamentId: TournamentId, locale: SupportedLocale) {
      const snapshot = await store.find(tournamentId)

      if (!snapshot || snapshot.status === 'draft') return missing

      if (snapshot.status === 'registration') {
        const tournament: PublicTournamentView = projectPublicRegistration(snapshot, locale)

        return { ...ok, tournament } as const
      }

      const scores = await liveScores(snapshot)

      const tournament: PublicTournamentView = {
        ...projectPublicTournament(snapshot, evaluateTournament(snapshot), locale, scores),
        status: snapshot.status,
      }

      return { ...ok, tournament } as const
    },

    async readAdminTournament(tournamentId: TournamentId, locale: SupportedLocale) {
      const snapshot = await store.find(tournamentId)

      if (!snapshot) return missing
      const scores = await liveScores(snapshot)
      const tournament: TournamentView = projectTournament(snapshot, locale, clock.nowMs(), scores)

      return { ...ok, tournament } as const
    },

    /** The scores of the published tournament's Matches still in play, for pages without a socket. */
    async readLiveScores(tournamentId: TournamentId) {
      const snapshot = await store.find(tournamentId)

      if (!snapshot || snapshot.status === 'draft') return missing

      const scores = await Promise.all(
        snapshot.slots.map(async ({ liveMatchId, resultSource }) => {
          if (liveMatchId === null || resultSource) return []
          const room = await deps.lifecycle.readScore(liveMatchId)

          return room._tag === 'active'
            ? [{ matchId: liveMatchId, latestSeq: room.latestSeq, score: room.score }]
            : []
        }),
      )

      return { ...ok, scores: scores.flat() } as const
    },

    /** The Match page's read; a finished Match also links back to its slot. */
    async readMatch<K extends GameKey>(
      tournamentId: TournamentId,
      matchId: MatchId,
      locale: SupportedLocale,
      expectedGameKey: K,
    ) {
      const result = await deps.lifecycle.readMatch(catalog(tournamentId), matchId, locale, expectedGameKey)

      if (!result.ok || result.lifecycle !== 'finished') return result
      const { tournament, row } = await linked(matchId)
      const slot = getBracketTemplate(tournament.bracketFormat).slots[row.slotNumber - 1]

      if (!slot) throw new Error(`Invalid slot ${row.slotNumber} for ${tournamentId}`)

      const link: TournamentLink = {
        tournamentId,
        title: tournament.title,
        slotNumber: row.slotNumber,
        roundKey: slot.roundKey,
        tableLabel: row.tableLabel,
      }

      return { ...result, tournament: link }
    },

    readMatchProtocol: <K extends GameKey>(
      tournamentId: TournamentId,
      matchId: MatchId,
      locale: SupportedLocale,
      expectedGameKey: K,
    ) => deps.lifecycle.readProtocol(catalog(tournamentId), matchId, locale, expectedGameKey),

    submitMatchCommand: (
      tournamentId: TournamentId,
      matchId: MatchId,
      command: MatchCommand,
      expectedGameKey: GameKey,
    ) => deps.lifecycle.submitCommand(catalog(tournamentId), matchId, command, expectedGameKey),

    discardMatch: (tournamentId: TournamentId, matchId: MatchId, expectedGameKey: GameKey) =>
      deps.lifecycle.discard(catalog(tournamentId), matchId, expectedGameKey),

    admitMatchLive: (matchId: MatchId) => deps.lifecycle.admit(catalog(), matchId),
  }

  async function liveScores(snapshot: TournamentSnapshot) {
    const scores = new Map<MatchId, LiveScore>()
    await Promise.all(
      snapshot.slots.map(async (row) => {
        if (row.liveMatchId === null || row.resultSource) return
        const room = await deps.lifecycle.readScore(row.liveMatchId)

        if (room._tag !== 'discarded')
          scores.set(row.liveMatchId, { score: room.score, latestSeq: room.latestSeq })
      }),
    )

    return scores
  }
}

/** The tournament's status and end time once this slot's result is recorded. */
function completion(
  tournament: TournamentSnapshot,
  complete: boolean,
  row: SlotRecord,
): [status: 'active' | 'finished', endedAt: UnixEpochMilliseconds | null] {
  return complete ? ['finished', tournament.endedAt ?? row.endedAt] : ['active', null]
}

function finish(store: Storage, tournament: TournamentSnapshot, complete: boolean, row: SlotRecord) {
  return store.saveSlot(tournament, row, ...completion(tournament, complete, row))
}

/** A seat's names; a pair's label is shown whole. */
function seat(participants: ReadonlyArray<ParticipantRecord>, participantId: TournamentParticipantId) {
  const participant = participants.find((candidate) => candidate.participantId === participantId)

  if (!participant) throw new Error(`Missing participant ${participantId}`)

  return presentName(
    participant.memberNames.length === 1
      ? splitGuestDisplayName(participant.displayName)
      : { firstName: '', lastName: participant.displayName },
  )
}

function slotRecord(
  tournament: TournamentSnapshot,
  slotNumber: number,
  updatedAt: UnixEpochMilliseconds,
): SlotRecord {
  const existing = tournament.slots.find((slot) => slot.slotNumber === slotNumber)

  return {
    ...emptySlotFields,
    tournamentId: tournament.tournamentId,
    slotNumber,
    tableLabel: null,
    ...existing,
    updatedAt,
  }
}

function hasSlot({ bracketFormat }: TournamentSnapshot, slotNumber: number) {
  return getBracketTemplate(bracketFormat).slots[slotNumber - 1] !== undefined
}

/** Balls have no limit beyond the largest target the match create form allows for the game. */
function areFramePointsValid({ gameKey }: TournamentSnapshot, manualFrames: ManualFrames | undefined) {
  const max = registry[gameKey].meta.maxFrameTargetPoints

  return (manualFrames ?? []).every(({ A, B }) => [A, B].every((points) => points >= 0 && points <= max))
}

function rounds(
  format: TournamentSnapshot['bracketFormat'],
  input: RoundTargets | undefined,
  fallback: number,
): RoundTargets {
  return Object.fromEntries(
    getBracketTemplate(format).rounds.map(({ roundKey }) => [roundKey, input?.[roundKey] ?? fallback]),
  )
}

function fail<R extends string>(reason: R) {
  return { ok: false, reason } as const
}
