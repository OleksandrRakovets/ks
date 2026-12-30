import type { MatchReadFacts, ReadMatchProtocolResult, ReadMatchResult, TournamentLink } from '@ks/application'
import type { GameKey } from '@ks/gameplay/definitions'
import type { keys } from '@ks/i18n'

type MatchData<K extends GameKey = GameKey> = Extract<ReadMatchResult<K>, { ok: true }> & {
  readonly gameTitle: string
  /** The slot a finished Tournament Match was played in, linked from its Result page. */
  readonly tournament?: TournamentLink
}

type ProtocolData<K extends GameKey> = Extract<ReadMatchProtocolResult<K>, { ok: true }> & {
  readonly gameTitle: string
}

/** Where a Match page leads, chosen by the Match's owner in its loader. */
export type MatchPageLinks = Readonly<{
  match: string
  protocol: string
  /** The live socket path, without its query. */
  live: string
  /** The ✕ of active pages. */
  exit: string
  /** A new Match with the same players and targets, offered on a finished Match page; null otherwise. */
  rematch: string | null
}>

export type MatchPageDecision<Data extends { lifecycle: 'active' | 'finished' }> = (
  | { readonly page: 'control'; readonly match: Extract<Data, { lifecycle: 'active' }> }
  | { readonly page: 'result'; readonly match: Extract<Data, { lifecycle: 'finished' }> }
) & { readonly links: MatchPageLinks }

export type MatchPageData<K extends GameKey> = MatchPageDecision<MatchData<K>>

export type ProtocolPageData<K extends GameKey> = MatchPageDecision<ProtocolData<K>>

export type ControlActionData =
  | { ok: true }
  | {
      ok: false
      errorKey:
        | typeof keys.match.control.invalidCommandPayload
        | typeof keys.match.control.commandRejectedByRules
        | typeof keys.match.control.unknownMatch
        | typeof keys.match.control.matchLocked
        | typeof keys.match.control.correctionUnavailable
    }

export type ActiveMatchData<K extends GameKey = GameKey> = Extract<MatchData<K>, { lifecycle: 'active' }>

export type FinishedMatchData<K extends GameKey = GameKey> = Extract<MatchData<K>, { lifecycle: 'finished' }>

export type ActiveProtocolData<K extends GameKey = GameKey> = Extract<ProtocolData<K>, { lifecycle: 'active' }>

/** @internal Used to construct finished Protocol fixtures in presentation tests. */
export type FinishedProtocolData<K extends GameKey = GameKey> = Extract<
  ProtocolData<K>,
  { lifecycle: 'finished' }
>

export type FinishedSurfaceData = Extract<MatchReadFacts, { lifecycle: 'finished' }> & {
  readonly gameTitle: string
}
