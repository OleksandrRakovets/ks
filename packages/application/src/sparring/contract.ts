import { MatchCreationDefinition, MatchScoreProjection } from '@ks/competition/definitions'
import {
  type HydratedMatchParticipants,
  type InstantPresentation,
  type MatchCommand,
  MatchId,
  NonNegativeInteger,
  UnixEpochMilliseconds,
} from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'
import * as v from 'valibot'

import type {
  DiscardMatchResult,
  MatchLiveAdmission,
  ReadMatchFailure,
  ReadMatchProtocolResult,
  ReadMatchResult,
  SubmitMatchCommandResult,
} from '../match/contract'
import { DisplayName } from '../player/contract'
import type { TournamentLink } from '../tournament/contract'

export type { HydratedMatchParticipants } from '@ks/core'

export const CreateSparringMatchInput = v.pipe(
  v.intersect([
    MatchCreationDefinition,
    v.object({
      playerNames: v.pipe(v.object({ A: DisplayName, B: DisplayName }), v.readonly()),
    }),
  ]),
  v.check((value) => value.playerNames.A !== value.playerNames.B, 'Players must have different display names'),
  v.readonly(),
)

export type CreateSparringMatchInput = v.InferOutput<typeof CreateSparringMatchInput>

export type CreateSparringMatchResult =
  | { readonly ok: true; readonly matchId: MatchId }
  | { readonly ok: false; readonly reason: 'invalid-input' | 'initialization-conflict' }

type MatchListEntryIdentity = {
  tournament?: TournamentLink
  matchId: MatchId
  gameKey: GameKey
  shortGameTitle: string
  createdAtIso: string
  createdAtLabel: string
  createdAtDate: InstantPresentation['date']
  createdAtIsToday: boolean
  participants: HydratedMatchParticipants
  latestSeq: NonNegativeInteger
  score: MatchScoreProjection
  hasCustomFrameTarget: boolean
}

export type MatchListEntry = Readonly<
  MatchListEntryIdentity &
    ({ status: 'active'; endedAt: null } | { status: 'finished'; endedAt: UnixEpochMilliseconds })
>

export const MatchListDay = v.pipe(
  v.string(),
  v.regex(/^\d{4}-\d{2}-\d{2}$/),
  v.check((day) => {
    const instant = Date.parse(`${day}T00:00:00Z`)

    return Number.isFinite(instant) && instant >= 0 && new Date(instant).toISOString().slice(0, 10) === day
  }),
)

export type MatchListDay = v.InferOutput<typeof MatchListDay>

export type LiveMatchListPage = Readonly<{
  scope: 'live'
  matches: ReadonlyArray<MatchListEntry>
}>

export type FinishedMatchListPage = Readonly<{
  scope: 'finished'
  matches: ReadonlyArray<MatchListEntry>
  day: MatchListDay
  previousDay: MatchListDay | null
  nextDay: MatchListDay | null
  isToday: boolean
}>

export type MatchListPage = LiveMatchListPage | FinishedMatchListPage

export const MatchScorePollEntry = v.pipe(
  v.intersect([
    v.object({
      matchId: MatchId,
      latestSeq: NonNegativeInteger,
      score: MatchScoreProjection,
    }),
    v.variant('status', [
      v.object({ status: v.literal('active'), endedAt: v.null() }),
      v.object({ status: v.literal('finished'), endedAt: UnixEpochMilliseconds }),
    ]),
  ]),
  v.readonly(),
)

export type MatchScorePollEntry = v.InferOutput<typeof MatchScorePollEntry>

export const MatchScorePollResponse = v.pipe(
  v.object({
    matches: v.pipe(v.array(MatchScorePollEntry), v.readonly()),
  }),
  v.readonly(),
)

export type MatchScorePollResponse = v.InferOutput<typeof MatchScorePollResponse>

export type ReadMatchScoresResult =
  | { readonly ok: true; readonly matches: ReadonlyArray<MatchScorePollEntry> }
  | ReadMatchFailure

export type SparringApplication = {
  createMatch(input: CreateSparringMatchInput): Promise<CreateSparringMatchResult>
  discardMatch(matchId: MatchId, expectedGameKey: GameKey): Promise<DiscardMatchResult>
  listLiveMatches(locale: SupportedLocale): Promise<LiveMatchListPage>
  latestFinishedMatchDay(): Promise<MatchListDay>
  listFinishedMatches(locale: SupportedLocale, day: MatchListDay): Promise<FinishedMatchListPage>
  readMatchScores(matchIds: ReadonlyArray<MatchId>): Promise<ReadMatchScoresResult>
  readMatch<K extends GameKey>(
    matchId: MatchId,
    locale: SupportedLocale,
    expectedGameKey: K,
  ): Promise<ReadMatchResult<K>>
  submitMatchCommand(
    matchId: MatchId,
    command: MatchCommand,
    expectedGameKey: GameKey,
  ): Promise<SubmitMatchCommandResult>
  readMatchProtocol<K extends GameKey>(
    matchId: MatchId,
    locale: SupportedLocale,
    expectedGameKey: K,
  ): Promise<ReadMatchProtocolResult<K>>
  admitMatchLive(matchId: MatchId): Promise<MatchLiveAdmission>
}
