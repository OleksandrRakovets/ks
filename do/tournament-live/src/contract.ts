/** Browser-safe messages one tournament's live feed sends; the browser never sends anything but a ping. */

import { MatchScoreProjection } from '@ks/competition/definitions'
import { MatchId, NonNegativeInteger } from '@ks/core'
import * as v from 'valibot'

/** Answered by the runtime without waking the object, so a page can tell a silent socket from a dead one. */
export const TOURNAMENT_LIVE_PING = 'ping'

export const TOURNAMENT_LIVE_PONG = 'pong'

/** A Live Match's whole compact score as of one Accepted Command, never a delta. */
export const ScoreUpdate = v.pipe(
  v.object({ matchId: MatchId, latestSeq: NonNegativeInteger, score: MatchScoreProjection }),
  v.readonly(),
)

export type ScoreUpdate = v.InferOutput<typeof ScoreUpdate>

const contractVersion = v.literal(1)

export const TournamentLiveMessage = v.variant('type', [
  v.pipe(v.object({ contractVersion, type: v.literal('ready') }), v.readonly()),
  v.pipe(v.object({ contractVersion, type: v.literal('score'), update: ScoreUpdate }), v.readonly()),
  v.pipe(
    v.object({ contractVersion, type: v.literal('bracket-changed'), revision: NonNegativeInteger }),
    v.readonly(),
  ),
])

export type TournamentLiveMessage = v.InferOutput<typeof TournamentLiveMessage>
