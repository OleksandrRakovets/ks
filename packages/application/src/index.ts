/** Browser/server shared application contracts; server adapters are exported from @ks/application/server. */
import type { SparringApplication } from './sparring/contract'
import type { TournamentApplication } from './tournament/contract'

export * from './tournament/contract'

export {
  ScoreUpdate,
  TOURNAMENT_LIVE_PING,
  TOURNAMENT_LIVE_PONG,
  TournamentLiveMessage,
} from '@ks/tournament-live/contract'

/** Browser-safe bracket format metadata for organizer forms. */
export { BracketFormatKey, compatibleBracketFormats, listBracketTemplates } from '@ks/competition/definitions'

export type Application = { sparring: SparringApplication; tournaments: TournamentApplication }

export type { HydratedMatchParticipants, MatchListEntry, MatchListPage } from './sparring/contract'

export type { MatchReadFacts, ReadMatchResult, ReadMatchProtocolResult } from './match/contract'

export { DisplayName } from './player/contract'

export {
  CreateSparringMatchInput,
  MatchListDay,
  MatchScorePollEntry,
  MatchScorePollResponse,
} from './sparring/contract'

export type { LastCommandPresentation } from './match/last-command-projection'

export type { ProtocolMessage, ProtocolRow } from './match/protocol-projection'
