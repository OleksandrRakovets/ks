import { BracketFormatKey, BracketSeedAssignments, getBracketTemplate } from '@ks/competition/definitions'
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

import type { tournamentMatches, tournamentParticipants, tournaments } from '../../d1/schema'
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

export type TournamentSnapshot = TournamentRecord &
  Readonly<{ participants: ReadonlyArray<ParticipantRecord>; matches: ReadonlyArray<SlotRecord> }>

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
}: typeof tournamentMatches.$inferSelect) {
  return v.parse(SlotRecord, {
    ...row,
    manualFrames: json(manualFramesJson),
    frameTargetsOverride: json(frameTargetsOverrideJson),
  })
}
