import { BracketFormatKey, BracketSeedAssignments, getBracketTemplate } from '@ks/competition/definitions'
import {
  GameConfiguration,
  MatchId,
  NonNegativeInteger,
  PositiveInteger,
  Seat,
  TournamentEntrantId,
  TournamentId,
  UnixEpochMilliseconds,
} from '@ks/core'
import { GameKey } from '@ks/gameplay/definitions'
import * as v from 'valibot'

import type { tournamentEntrants, tournamentMatches, tournaments } from '../../d1/schema'
import {
  beforePlay,
  EntrantDisplayName,
  FrameTargets,
  ManualFrames,
  MemberNames,
  RoundTargets,
  TableLabel,
  TournamentEntrantMode,
  TournamentStatus,
  TournamentTitle,
} from '../contract'

const times = { startedAt: v.nullable(UnixEpochMilliseconds), endedAt: v.nullable(UnixEpochMilliseconds) }

export const TournamentRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    revision: NonNegativeInteger,
    title: TournamentTitle,
    gameKey: GameKey,
    bracketFormat: BracketFormatKey,
    entrantMode: TournamentEntrantMode,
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
        (tournament.gameConfiguration?.rackRollover !== undefined &&
          Object.values(tournament.roundTargets).every((targetFrames) => targetFrames === 1))),
  ),
  v.readonly(),
)

export type TournamentRecord = v.InferOutput<typeof TournamentRecord>

export const EntrantRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    entrantId: TournamentEntrantId,
    displayName: EntrantDisplayName,
    memberNames: MemberNames,
    seedOrder: PositiveInteger,
    createdAt: UnixEpochMilliseconds,
  }),
  v.readonly(),
)

export type EntrantRecord = v.InferOutput<typeof EntrantRecord>

export const SlotRecord = v.pipe(
  v.strictObject({
    tournamentId: TournamentId,
    slotNumber: PositiveInteger,
    tableLabel: v.nullable(TableLabel),
    liveMatchId: v.nullable(MatchId),
    resultSource: v.nullable(v.picklist(['live', 'manual'])),
    winnerSide: v.nullable(Seat),
    framesWonA: v.nullable(NonNegativeInteger),
    framesWonB: v.nullable(NonNegativeInteger),
    manualFrames: v.nullable(ManualFrames),
    targetFramesOverride: v.nullable(PositiveInteger),
    frameTargetsOverride: v.nullable(FrameTargets),
    ...times,
    updatedAt: UnixEpochMilliseconds,
  }),
  v.check((slot) => {
    if (slot.winnerSide === null) {
      return (
        slot.resultSource === null &&
        slot.framesWonA === null &&
        slot.framesWonB === null &&
        slot.endedAt === null &&
        slot.manualFrames === null &&
        // A started slot without a Live Match is scored in the console.
        (slot.liveMatchId === null || slot.startedAt !== null)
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
  Readonly<{ entrants: ReadonlyArray<EntrantRecord>; matches: ReadonlyArray<SlotRecord> }>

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

export function entrantFromRow({ memberNamesJson, ...row }: typeof tournamentEntrants.$inferSelect) {
  return v.parse(EntrantRecord, { ...row, memberNames: json(memberNamesJson) })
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
