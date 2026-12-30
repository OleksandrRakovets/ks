import {
  BracketFormatKey,
  BracketSeedAssignments,
  getBracketTemplate,
  MatchScoreProjection,
} from '@ks/competition/definitions'
import {
  GameConfiguration,
  Integer,
  MatchId,
  NonNegativeInteger,
  PositiveInteger,
  Seat,
  TournamentId,
  TournamentParticipantId,
  UnixEpochMilliseconds,
} from '@ks/core'
import { GameKey, isPointsRace } from '@ks/gameplay/definitions'
import * as v from 'valibot'

import type {
  tournamentMatches,
  tournamentMatchResults,
  tournamentParticipants,
  tournaments,
  tournamentSlots,
} from '../../d1/schema'
import {
  beforePlay,
  FrameTargets,
  ManualFrames,
  MemberNames,
  ParticipantDisplayName,
  RoundTargets,
  TableLabel,
  TournamentParticipantMode,
  TournamentStatus,
  TournamentTitle,
} from '../contract'

const times = { startedAt: v.nullable(UnixEpochMilliseconds), endedAt: v.nullable(UnixEpochMilliseconds) }

/**
 * A tournament row as storage may hold it. The check rejects field combinations no workflow writes,
 * so a corrupt or hand-edited row fails at the read instead of misleading a projection. Read it one
 * conjunct at a time:
 *
 * 1. Every round of the bracket format has a target, so a format change cannot leave a round
 *    without one.
 * 2. Once play has started (active or finished), the draw exists. Before play it may be absent.
 * 3. A start time exists exactly when play has started.
 * 4. An end time exists exactly when the tournament is finished.
 * 5. Long pyramid is one frame scored in points: it needs a rack rollover rule, and every round's
 *    target is one frame.
 */
export const TournamentRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    revision: NonNegativeInteger,
    title: TournamentTitle,
    gameKey: GameKey,
    bracketFormat: BracketFormatKey,
    participantMode: TournamentParticipantMode,
    status: TournamentStatus,
    defaultFrameTargetPoints: PositiveInteger,
    roundTargets: RoundTargets,
    gameConfiguration: v.nullable(GameConfiguration),
    drawSeeds: v.nullable(BracketSeedAssignments),
    createdAt: UnixEpochMilliseconds,
    ...times,
  }),
  v.check(
    (tournament) =>
      getBracketTemplate(tournament.bracketFormat).rounds.every(
        (round) => tournament.roundTargets[round.roundKey] !== undefined,
      ) &&
      (beforePlay(tournament.status) || tournament.drawSeeds !== null) &&
      beforePlay(tournament.status) === (tournament.startedAt === null) &&
      (tournament.status === 'finished') === (tournament.endedAt !== null) &&
      (tournament.gameKey !== 'free-pyramid-long' ||
        tournament.gameConfiguration?.rackRollover !== undefined) &&
      (!isPointsRace(tournament.gameKey) ||
        Object.values(tournament.roundTargets).every((targetFrames) => targetFrames === 1)),
  ),
  v.readonly(),
)

export type TournamentRecord = v.InferOutput<typeof TournamentRecord>

export const ParticipantRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    participantId: TournamentParticipantId,
    displayName: ParticipantDisplayName,
    memberNames: MemberNames,
    seedOrder: PositiveInteger,
    createdAt: UnixEpochMilliseconds,
  }),
  v.readonly(),
)

export type ParticipantRecord = v.InferOutput<typeof ParticipantRecord>

export const SlotRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    slotNumber: PositiveInteger,
    tableLabel: v.nullable(TableLabel),
    liveMatchId: v.nullable(MatchId),
    resultSource: v.nullable(v.picklist(['live', 'manual'])),
    winnerSide: v.nullable(Seat),
    framesWonA: v.nullable(v.pipe(Integer, v.minValue(-1))),
    framesWonB: v.nullable(v.pipe(Integer, v.minValue(-1))),
    manualFrames: v.nullable(ManualFrames),
    targetFramesOverride: v.nullable(PositiveInteger),
    frameTargetsOverride: v.nullable(FrameTargets),
    ...times,
    updatedAt: UnixEpochMilliseconds,
  }),
  v.check((slot) => {
    const scored = slot.framesWonA !== null

    if ((slot.framesWonB !== null) !== scored) return false

    if (slot.winnerSide === null) {
      return (
        slot.resultSource === null &&
        slot.endedAt === null &&
        // The console saves the score of play before it finishes.
        (scored || slot.manualFrames === null) &&
        // A started slot without a Live Match is scored in the console.
        ((slot.liveMatchId === null && !scored) || slot.startedAt !== null)
      )
    }

    if (slot.resultSource === null || slot.framesWonA === null || slot.framesWonB === null) return false

    if (slot.endedAt === null || slot.startedAt === null) return false

    if (slot.resultSource === 'live' && slot.liveMatchId === null) return false

    return slot.winnerSide === 'A' ? slot.framesWonA > slot.framesWonB : slot.framesWonB > slot.framesWonA
  }),
  v.readonly(),
)

export type SlotRecord = v.InferOutput<typeof SlotRecord>

const matchIdentity = {
  matchId: MatchId,
  tournamentId: TournamentId,
  slotNumber: PositiveInteger,
  gameKey: GameKey,
  participantIds: v.pipe(
    v.strictObject({ A: TournamentParticipantId, B: TournamentParticipantId }),
    v.check(({ A, B }) => A !== B),
    v.readonly(),
  ),
  createdAt: UnixEpochMilliseconds,
}

/** A Tournament Match; only a finished one has a result, which stores its compact final score. */
export const TournamentMatchRecord = v.pipe(
  v.variant('status', [
    v.strictObject({ ...matchIdentity, status: v.picklist(['creating', 'active', 'discarded']) }),
    v.strictObject({
      ...matchIdentity,
      status: v.literal('finished'),
      endedAt: UnixEpochMilliseconds,
      finalScore: MatchScoreProjection,
    }),
  ]),
  v.readonly(),
)

export type TournamentMatchRecord = v.InferOutput<typeof TournamentMatchRecord>

export type TournamentMatchCreation = Omit<Exclude<TournamentMatchRecord, { status: 'finished' }>, 'status'>

/** A tournament with its rows; `finalScores` holds the compact final score of each finished Match. */
export type TournamentSnapshot = TournamentRecord &
  Readonly<{
    participants: ReadonlyArray<ParticipantRecord>
    slots: ReadonlyArray<SlotRecord>
    finalScores: ReadonlyMap<MatchId, MatchScoreProjection>
  }>

export function participantRecord(
  { tournamentId, participants }: TournamentSnapshot,
  participantId: TournamentParticipantId,
): ParticipantRecord {
  const participant = participants.find((candidate) => candidate.participantId === participantId)

  if (!participant) throw new Error(`Missing participant ${participantId} in ${tournamentId}`)

  return participant
}

const json = v.parser(v.nullable(v.pipe(v.string(), v.parseJson())))

export function tournamentFromRow({
  roundTargetsJson,
  gameConfigurationJson,
  drawSeedsJson,
  ...row
}: typeof tournaments.$inferSelect) {
  return v.parse(TournamentRecord, {
    ...row,
    roundTargets: json(roundTargetsJson),
    gameConfiguration: json(gameConfigurationJson),
    drawSeeds: json(drawSeedsJson),
  })
}

export function participantFromRow({ memberNamesJson, ...row }: typeof tournamentParticipants.$inferSelect) {
  return v.parse(ParticipantRecord, { ...row, memberNames: json(memberNamesJson) })
}

export function slotFromRow({
  manualFramesJson,
  frameTargetsOverrideJson,
  ...row
}: typeof tournamentSlots.$inferSelect) {
  return v.parse(SlotRecord, {
    ...row,
    manualFrames: json(manualFramesJson),
    frameTargetsOverride: json(frameTargetsOverrideJson),
  })
}

export function finalScoreFromRow({
  matchId,
  finalScoreJson,
}: Pick<typeof tournamentMatchResults.$inferSelect, 'matchId' | 'finalScoreJson'>) {
  return [v.parse(MatchId, matchId), v.parse(MatchScoreProjection, json(finalScoreJson))] as const
}

/** Reads a Match left-joined to its result, whose columns are null when it has none. */
export function tournamentMatchFromRow({
  match: { seatAParticipantId, seatBParticipantId, ...match },
  endedAt,
  finalScoreJson,
}: {
  match: typeof tournamentMatches.$inferSelect
  endedAt: (typeof tournamentMatchResults.$inferSelect)['endedAt'] | null
  finalScoreJson: string | null
}) {
  const participantIds = { A: seatAParticipantId, B: seatBParticipantId }

  return v.parse(
    TournamentMatchRecord,
    endedAt === null && finalScoreJson === null
      ? { ...match, participantIds }
      : { ...match, participantIds, endedAt, finalScore: json(finalScoreJson) },
  )
}
