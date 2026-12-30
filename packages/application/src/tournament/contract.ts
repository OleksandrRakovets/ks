import { BracketFormatKey, BracketRoundKey } from '@ks/competition/definitions'
import {
  BySeatNumber,
  GameConfiguration,
  Integer,
  MatchId,
  NonNegativeInteger,
  PositiveInteger,
  Seat,
  type TournamentId,
  UnixEpochMilliseconds,
} from '@ks/core'
import { GameKey, isPointsRace } from '@ks/gameplay/definitions'
import { ScoreUpdate } from '@ks/tournament-live/contract'
import * as v from 'valibot'

import type { projectTournament } from './projections'
import type { projectPublicRegistration, projectPublicTournament } from './public-projection'
import type { createTournamentApplication } from './tournament-application'

export type TournamentApplication = ReturnType<typeof createTournamentApplication>

type Projected<Projection> = {
  readonly [K in keyof Projection]: Projection[K] extends Array<infer Item>
    ? ReadonlyArray<Item>
    : Projection[K]
}

/** The organizer's read: the public one plus targets, undo eligibility and the dispatch queue. */
export type TournamentView = Projected<ReturnType<typeof projectTournament>>

/** A drawn tournament's public read: its bracket, schedule, participants by seed and standings. */
export type PublicDrawnView = Omit<Projected<ReturnType<typeof projectPublicTournament>>, 'status'> &
  Readonly<{ status: 'active' | 'finished' }>

/** A published registration's public read: its participants and nothing that can change before the draw. */
export type PublicRegistrationView = Projected<ReturnType<typeof projectPublicRegistration>>

/** What anyone with the link reads; pages narrow on `status`. */
export type PublicTournamentView = PublicDrawnView | PublicRegistrationView

/** The public list's entry; a registration has no format yet. */
export type PublicTournamentListEntry =
  | (Omit<TournamentListEntry, 'status'> & Readonly<{ status: 'active' | 'finished' }>)
  | (Omit<TournamentListEntry, 'status' | 'bracketFormat'> & Readonly<{ status: 'registration' }>)

/** The organizer console's list entry, provisional format included. */
export type TournamentListEntry = Pick<
  TournamentView,
  | 'tournamentId'
  | 'title'
  | 'gameKey'
  | 'gameTitle'
  | 'participantMode'
  | 'bracketFormat'
  | 'status'
  | 'createdAt'
  | 'startedAt'
  | 'endedAt'
> &
  Readonly<{ participantCount: NonNegativeInteger }>

export type TournamentLink = Readonly<{
  tournamentId: TournamentId
  title: string
  slotNumber: PositiveInteger
  roundKey: BracketRoundKey
  tableLabel: string | null
}>

function label(limit: number) {
  return v.pipe(
    v.string(),
    v.trim(),
    v.transform((value) => value.replaceAll(/\s+/g, ' ')),
    v.minLength(1),
    v.maxLength(limit),
  )
}

export const TournamentTitle = label(80)

export type TournamentTitle = v.InferOutput<typeof TournamentTitle>

export const ParticipantDisplayName = label(80)

export type ParticipantDisplayName = v.InferOutput<typeof ParticipantDisplayName>

/** The label a participant gets without a display name: each member's surname (last word), as in `Раковець + Ткаченко`. */
export function defaultParticipantDisplayName(memberNames: ReadonlyArray<string>) {
  return memberNames.map((name) => name.trim().split(/\s+/).at(-1) ?? '').join(' + ')
}

export const ParticipantMemberName = label(40)

export type ParticipantMemberName = v.InferOutput<typeof ParticipantMemberName>

/** Short table names such as `VIP1` or `3`, so badges stay one line on bracket cards. */
export const TableLabel = label(6)

export type TableLabel = v.InferOutput<typeof TableLabel>

export const TournamentParticipantMode = v.picklist(['singles', 'pairs'])

export type TournamentParticipantMode = v.InferOutput<typeof TournamentParticipantMode>

/** Draft is private; registration is published and takes participants until play starts. */
export const TournamentStatus = v.picklist(['draft', 'registration', 'active', 'finished'])

export type TournamentStatus = v.InferOutput<typeof TournamentStatus>

/** Before play starts, the organizer may change participants, settings and the draw. */
export function beforePlay(status: TournamentStatus): status is 'draft' | 'registration' {
  return status === 'draft' || status === 'registration'
}

/** The revision check's response: a live page reloads the tournament only when this moves. */
export const TournamentRevision = v.pipe(v.object({ revision: NonNegativeInteger }), v.readonly())

export type TournamentRevision = v.InferOutput<typeof TournamentRevision>

/** The score check's response: each Match still in play; a missing one has finished or been discarded. */
export const TournamentScores = v.pipe(
  v.object({ scores: v.pipe(v.array(ScoreUpdate), v.readonly()) }),
  v.readonly(),
)

export type TournamentScores = v.InferOutput<typeof TournamentScores>

/** What the server needs to know without loading a published tournament: whether it changed or ended. */
export const TournamentHead = v.pipe(
  v.object({ status: v.picklist(['registration', 'active', 'finished']), revision: NonNegativeInteger }),
  v.readonly(),
)

export type TournamentHead = v.InferOutput<typeof TournamentHead>

export const RoundTargets = v.pipe(v.record(BracketRoundKey, PositiveInteger), v.readonly())

export type RoundTargets = v.InferOutput<typeof RoundTargets>

const settings = v.strictObject({
  title: TournamentTitle,
  participantMode: TournamentParticipantMode,
  bracketFormat: BracketFormatKey,
  defaultFrameTargetPoints: v.exactOptional(PositiveInteger),
  roundTargets: v.exactOptional(RoundTargets),
  gameConfiguration: v.exactOptional(GameConfiguration),
})

export const CreateTournamentInput = v.pipe(
  v.strictObject({
    ...settings.entries,
    gameKey: GameKey,
    defaultMatchTargetFrames: v.exactOptional(PositiveInteger),
  }),
  v.check(
    (input) =>
      (input.gameKey !== 'free-pyramid-long' || input.gameConfiguration?.rackRollover !== undefined) &&
      (!isPointsRace(input.gameKey) ||
        ((input.defaultMatchTargetFrames ?? 1) === 1 &&
          Object.values(input.roundTargets ?? {}).every((targetFrames) => targetFrames === 1))),
  ),
  v.readonly(),
)

export type CreateTournamentInput = v.InferOutput<typeof CreateTournamentInput>

export const UpdateTournamentSettingsInput = v.pipe(v.partial(settings), v.readonly())

export type UpdateTournamentSettingsInput = v.InferOutput<typeof UpdateTournamentSettingsInput>

export const MemberNames = v.pipe(
  v.union([
    v.strictTuple([ParticipantMemberName]),
    v.strictTuple([ParticipantMemberName, ParticipantMemberName]),
  ]),
  v.readonly(),
)

export type MemberNames = v.InferOutput<typeof MemberNames>

export const AddTournamentParticipantInput = v.pipe(
  v.strictObject({ memberNames: MemberNames, displayName: v.exactOptional(ParticipantDisplayName) }),
  v.readonly(),
)

export type AddTournamentParticipantInput = v.InferOutput<typeof AddTournamentParticipantInput>

export const GenerateTournamentDrawInput = v.pipe(
  v.variant('mode', [
    v.strictObject({ mode: v.literal('random') }),
    v.strictObject({ mode: v.literal('manual') }),
    v.strictObject({ mode: v.literal('seeded'), seededCount: v.pipe(v.number(), v.integer(), v.minValue(0)) }),
  ]),
  v.readonly(),
)

export type GenerateTournamentDrawInput = v.InferOutput<typeof GenerateTournamentDrawInput>

export const FrameTargets = v.pipe(v.strictObject({ A: PositiveInteger, B: PositiveInteger }), v.readonly())

export type FrameTargets = v.InferOutput<typeof FrameTargets>

export const StartSlotLiveMatchInput = v.pipe(
  v.strictObject({
    firstBreakerSeat: Seat,
    tableLabel: TableLabel,
    matchTargetFrames: v.exactOptional(PositiveInteger),
    frameTargetPointsBySeat: v.exactOptional(FrameTargets),
  }),
  v.readonly(),
)

export type StartSlotLiveMatchInput = v.InferOutput<typeof StartSlotLiveMatchInput>

export const StartSlotConsoleMatchInput = v.pipe(
  v.strictObject({ tableLabel: TableLabel, matchTargetFrames: v.exactOptional(PositiveInteger) }),
  v.readonly(),
)

export type StartSlotConsoleMatchInput = v.InferOutput<typeof StartSlotConsoleMatchInput>

export const ManualFrames = v.pipe(v.array(BySeatNumber), v.maxLength(50), v.readonly())

export type ManualFrames = v.InferOutput<typeof ManualFrames>

/** -1 marks a forfeit; competition bounds the score by the match's frame target. */
const FramesWon = v.pipe(Integer, v.minValue(-1))

const scoreFields = {
  framesWonA: FramesWon,
  framesWonB: FramesWon,
  manualFrames: v.exactOptional(ManualFrames),
}

/** Names the play the organizer saw: the Live Match, or the start time of a console-scored slot. */
const seenPlayFields = {
  liveMatchId: v.exactOptional(MatchId),
  consoleStartedAt: v.exactOptional(UnixEpochMilliseconds),
}

export const SaveSlotScoreInput = v.pipe(v.strictObject({ ...scoreFields, ...seenPlayFields }), v.readonly())

export type SaveSlotScoreInput = v.InferOutput<typeof SaveSlotScoreInput>

export const FinishSlotInput = v.pipe(
  v.strictObject({
    ...seenPlayFields,
    /** The saved score the organizer was shown; Finish records only that one. */
    seenScore: v.exactOptional(v.pipe(v.strictObject(scoreFields), v.readonly())),
  }),
  v.readonly(),
)

export type FinishSlotInput = v.InferOutput<typeof FinishSlotInput>

export const RecordManualSlotResultInput = v.pipe(
  v.strictObject({ ...scoreFields, tableLabel: v.exactOptional(v.nullable(TableLabel)) }),
  v.readonly(),
)

export type RecordManualSlotResultInput = v.InferOutput<typeof RecordManualSlotResultInput>
