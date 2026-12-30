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
  type MatchId,
  newTournamentId,
  newTournamentParticipantId,
  type Seat,
  type TournamentId,
  type TournamentParticipantId,
  type UnixEpochMilliseconds,
} from '@ks/core'
import { isPointsRace, registry } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'
import * as v from 'valibot'

import { splitGuestDisplayName } from '../player/participant'
import { initializeMatch } from '../sparring/create-match'
import { sparringCatalog, type SparringDependencies } from '../sparring/sparring-application'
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
  type TournamentListEntry,
  type TournamentView,
  UpdateTournamentSettingsInput,
} from './contract'
import { projectTournament, savedScore, targets } from './projections'
import { type LiveScore, projectPublicRegistration, projectPublicTournament } from './public-projection'
import { participantRecord, type SlotRecord, type TournamentSnapshot } from './storage/records'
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

export function createTournamentApplication(store: Storage, deps: SparringDependencies) {
  const { clock } = deps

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

      const name = (participantId: TournamentParticipantId) => {
        const { displayName } = participantRecord(tournament, participantId)

        return tournament.participantMode === 'singles'
          ? splitGuestDisplayName(displayName)
          : { firstName: '', lastName: displayName }
      }

      const result = await initializeMatch(
        deps,
        definition.output,
        name(decision.participants.A),
        name(decision.participants.B),
        tournamentId,
      )

      if (!result.ok) return result

      // Freeze the room's actual targets even when the referee used the round defaults.
      try {
        const linked = await store.saveSlot(tournament, {
          ...row,
          liveMatchId: result.matchId,
          tableLabel,
          startedAt: now,
          targetFramesOverride: effective.matchTargetFrames,
          frameTargetsOverride: effective.frameTargetPointsBySeat,
        })

        if (linked) return result
      } catch (error) {
        try {
          await deps.lifecycle.discard(sparringCatalog(deps), result.matchId, tournament.gameKey)
        } catch (cleanupError) {
          console.error({ event: 'tournament.cleanup-failed', matchId: result.matchId, cleanupError })
        }

        throw error
      }

      await deps.lifecycle.discard(sparringCatalog(deps), result.matchId, tournament.gameKey)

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

      return deps.lifecycle.discard(sparringCatalog(deps), liveMatchId, tournament.gameKey)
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
        // The guarded result write replaces the usual discard hook, which clears the start time.
        const withoutReset = { ...deps }
        delete withoutReset.onMatchDiscarded

        const discarded = await deps.lifecycle.discard(
          sparringCatalog(withoutReset),
          liveMatchId,
          tournament.gameKey,
        )

        if (!discarded.ok) return fail('slot-changed')

        // The room arbitrates against the referee first. The match can no longer change, so retry the
        // D1 write when another edit wins the revision.
        for (let attempt = 0; attempt < 3; attempt++) {
          const latest = await linked(store, liveMatchId)

          if (!latest) break
          const approved = { ...latest.row, framesWonA, framesWonB, manualFrames }
          const current = decide(latest.tournament, approved)

          if (!current.ok) break
          const settled = { ...decided(approved, current.winnerSide), liveMatchId: null }

          if (await finish(store, latest.tournament, current.completesTournament, settled)) return ok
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
  }

  async function liveScores(snapshot: TournamentSnapshot) {
    const scores = new Map<MatchId, LiveScore>()
    await Promise.all(
      snapshot.matches.map(async (row) => {
        if (row.liveMatchId === null || row.resultSource) return
        const room = await deps.lifecycle.readScore(row.liveMatchId)

        if (room._tag !== 'discarded')
          scores.set(row.liveMatchId, { score: room.score, latestSeq: room.latestSeq })
      }),
    )

    return scores
  }
}

export function tournamentHooks(
  store: Storage,
  clock: Clock,
): Required<Pick<SparringDependencies, 'tournamentLinks' | 'onMatchFinished' | 'onMatchDiscarded'>> {
  async function sync(
    matchId: MatchId,
    save: (tournament: TournamentSnapshot, row: SlotRecord) => Promise<boolean>,
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await linked(store, matchId)

      if (!current || (await save(current.tournament, current.row))) return
    }

    if (await linked(store, matchId))
      throw new Error(`Tournament changed repeatedly during sync of ${matchId}`)
  }

  return {
    tournamentLinks: (matchIds) => store.links(matchIds),

    onMatchDiscarded: (matchId) =>
      sync(matchId, (tournament, row) =>
        store.saveSlot(tournament, { ...row, ...emptySlotFields, updatedAt: clock.nowMs() }),
      ),

    onMatchFinished: (matchId, state, endedAt) =>
      sync(matchId, (tournament, row) => {
        const evaluated = evaluateTournament(tournament)

        if (tournament.status !== 'active' || evaluated.slots[row.slotNumber - 1]?.phase !== 'playing')
          throw new Error(`Unplayable linked slot ${row.slotNumber} for ${matchId}`)

        return finish(store, tournament, completesTournament(evaluated, row.slotNumber), {
          ...row,
          updatedAt: clock.nowMs(),
          endedAt,
          resultSource: 'live',
          winnerSide: state.winnerSeat,
          framesWonA: state.framesWonBySeat.A,
          framesWonB: state.framesWonBySeat.B,
          // Points the console saved during play do not describe the referee's result.
          manualFrames: null,
        })
      }),
  }
}

/** The slot still awaiting this Match's result. */
async function linked(store: Storage, matchId: MatchId) {
  const link = (await store.links([matchId])).get(matchId)

  if (!link) return null
  const tournament = await store.find(link.tournamentId)
  const row = tournament?.matches.find((match) => match.liveMatchId === matchId && !match.resultSource)

  return tournament && row ? { tournament, row } : null
}

function finish(store: Storage, tournament: TournamentSnapshot, complete: boolean, row: SlotRecord) {
  if (!complete) return store.saveSlot(tournament, row, 'active', null)

  return store.saveSlot(tournament, row, 'finished', tournament.endedAt ?? row.endedAt)
}

function slotRecord(
  tournament: TournamentSnapshot,
  slotNumber: number,
  updatedAt: UnixEpochMilliseconds,
): SlotRecord {
  const existing = tournament.matches.find((match) => match.slotNumber === slotNumber)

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
