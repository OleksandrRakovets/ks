import { PositiveInteger, Seat, TournamentParticipantId } from '@ks/core'
import * as v from 'valibot'

export const BracketFormatKey = v.picklist(['s8', 's16', 's32', '8-4', '16-4', '16-8', '32-8', '32-16'])

export type BracketFormatKey = v.InferOutput<typeof BracketFormatKey>

export const BracketSection = v.picklist(['upper', 'lower', 'playoff'])

export type BracketSection = v.InferOutput<typeof BracketSection>

export const BracketRoundKey = v.picklist([
  'R1',
  'WB1',
  'WB2',
  'LB1',
  'LB2',
  'LB3',
  'LB4',
  'R16',
  'QF',
  'SF',
  'F',
])

export type BracketRoundKey = v.InferOutput<typeof BracketRoundKey>

export const PlaceRange = v.pipe(
  v.strictObject({ from: PositiveInteger, to: PositiveInteger }),
  v.check(({ from, to }) => from <= to),
  v.readonly(),
)

export type PlaceRange = v.InferOutput<typeof PlaceRange>

export const SlotDestination = v.pipe(
  v.variant('kind', [
    v.strictObject({ kind: v.literal('slot'), slot: PositiveInteger, side: Seat }),
    v.strictObject({ kind: v.literal('place'), place: PlaceRange }),
  ]),
  v.readonly(),
)

export type SlotDestination = v.InferOutput<typeof SlotDestination>

const roundFields = { section: BracketSection, roundKey: BracketRoundKey, roundOrder: PositiveInteger }

const slotFields = { ...roundFields, slotNumber: PositiveInteger, positionInRound: PositiveInteger }

export const BracketSlotTemplate = v.pipe(
  v.strictObject({
    ...slotFields,
    initialSeeds: v.exactOptional(v.pipe(v.strictTuple([PositiveInteger, PositiveInteger]), v.readonly())),
    winnerTo: SlotDestination,
    loserTo: SlotDestination,
  }),
  v.readonly(),
)

export type BracketSlotTemplate = v.InferOutput<typeof BracketSlotTemplate>

export const BracketRoundTemplate = v.pipe(
  v.strictObject({ ...roundFields, slotNumbers: v.pipe(v.array(PositiveInteger), v.readonly()) }),
  v.readonly(),
)

export type BracketRoundTemplate = v.InferOutput<typeof BracketRoundTemplate>

const size = v.picklist([8, 16, 32])

export const BracketTemplate = v.pipe(
  v.strictObject({
    key: BracketFormatKey,
    size,
    elimination: v.picklist(['single', 'double']),
    playoffSize: v.nullable(v.picklist([4, 8, 16])),
    minParticipants: PositiveInteger,
    maxParticipants: size,
    slots: v.pipe(v.array(BracketSlotTemplate), v.readonly()),
    rounds: v.pipe(v.array(BracketRoundTemplate), v.readonly()),
  }),
  v.readonly(),
)

export type BracketTemplate = v.InferOutput<typeof BracketTemplate>

/** Index i holds seed i + 1; null represents a BYE. */
export const BracketSeedAssignments = v.pipe(v.array(v.nullable(TournamentParticipantId)), v.readonly())

export type BracketSeedAssignments = v.InferOutput<typeof BracketSeedAssignments>

export const RecordedSlotOutcome = v.pipe(
  v.strictObject({ slotNumber: PositiveInteger, winnerSide: Seat }),
  v.readonly(),
)

export type RecordedSlotOutcome = v.InferOutput<typeof RecordedSlotOutcome>

const participantFields = { participantId: TournamentParticipantId, seed: PositiveInteger }

export const ResolvedSlotSide = v.pipe(
  v.variant('kind', [
    v.strictObject({ kind: v.literal('participant'), ...participantFields }),
    v.strictObject({ kind: v.literal('bye') }),
    v.strictObject({
      kind: v.literal('pending'),
      fromSlot: PositiveInteger,
      outcome: v.picklist(['winner', 'loser']),
    }),
  ]),
  v.readonly(),
)

export type ResolvedSlotSide = v.InferOutput<typeof ResolvedSlotSide>

export const EvaluatedBracketSlot = v.pipe(
  v.strictObject({
    ...slotFields,
    sides: v.pipe(v.strictObject({ A: ResolvedSlotSide, B: ResolvedSlotSide }), v.readonly()),
    status: v.picklist(['waiting', 'ready', 'bye', 'completed']),
    winnerSide: v.nullable(Seat),
    winnerParticipantId: v.nullable(TournamentParticipantId),
    loserParticipantId: v.nullable(TournamentParticipantId),
  }),
  v.readonly(),
)

export type EvaluatedBracketSlot = v.InferOutput<typeof EvaluatedBracketSlot>

export const TournamentStanding = v.pipe(
  v.strictObject({ ...participantFields, place: PlaceRange }),
  v.readonly(),
)

export type TournamentStanding = v.InferOutput<typeof TournamentStanding>

export const EvaluatedBracket = v.pipe(
  v.strictObject({
    format: BracketFormatKey,
    slots: v.pipe(v.array(EvaluatedBracketSlot), v.readonly()),
    standings: v.pipe(v.array(TournamentStanding), v.readonly()),
    isComplete: v.boolean(),
  }),
  v.readonly(),
)

export type EvaluatedBracket = v.InferOutput<typeof EvaluatedBracket>
