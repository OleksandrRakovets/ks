import type { MatchRejection } from '@ks/competition'
import type {
  BySeatNumber,
  Control,
  GameConfiguration,
  HydratedMatchParticipants,
  InstantPresentation,
  MatchCommand,
  MatchId,
  MatchTargets,
  Seat,
  UnixEpochMilliseconds,
} from '@ks/core'
import type { GameKey, GamePresentationFor } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'

import type { LastCommandPresentation } from './last-command-projection'
import type { MatchRoomArchiveTransfer, MatchRoomClient, MatchRoomInitializationInput } from './match-room'
import type { ProtocolRow } from './protocol-projection'

/**
 * What the Match lifecycle needs from the owner's row: its game, where its lifecycle stands, and its
 * participants, resolved from the row already read.
 */
export type MatchEntry = Readonly<{
  gameKey: GameKey
  participants(locale: SupportedLocale): Promise<HydratedMatchParticipants>
}> &
  (
    | Readonly<{ status: 'creating' | 'active' | 'discarded' }>
    | Readonly<{ status: 'finished'; endedAt: UnixEpochMilliseconds }>
  )

/**
 * An owner's Matches, as the shared lifecycle reads and completes them. The owner keeps its rows;
 * the lifecycle keeps the room calls, retries and archive reads.
 */
export type MatchCatalog = Readonly<{
  find(matchId: MatchId): Promise<MatchEntry | null>
  /** Records the finish and inserts the archive in one D1 batch; a repeat with the same transfer succeeds. */
  finish(transfer: MatchRoomArchiveTransfer): Promise<void>
  /** Completes a room-first discard in one D1 write; a repeat succeeds. */
  discard(matchId: MatchId, endedAt: UnixEpochMilliseconds): Promise<void>
}>

type CommandReceiptOutcome =
  | { readonly _tag: 'accepted'; readonly acceptedSeq: number }
  | { readonly _tag: 'rejected'; readonly reason: MatchRejection }

/** The room's answer to a discard: locked with its end time, or already finalizing its finish. */
type RoomDiscardResult = Awaited<ReturnType<MatchRoomClient['discard']>>

export type DiscardMatchResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'unknown-match' | 'match-locked' }

export type ReadMatchFailure = { readonly ok: false; readonly reason: 'unknown-match' }

export type MatchReadFacts<K extends GameKey = GameKey> = Readonly<{
  ok: true
  matchId: MatchId
  gameKey: K
  latestSeq: number
  participants: HydratedMatchParticipants
  targets: MatchTargets
  framesWonBySeat: BySeatNumber
  /** Frame identified by the authoritative current index, even after award or Match end. */
  representedFrame: Readonly<{ frameIndex: number; pointsBySeat: BySeatNumber }> | null
}> &
  (
    | { readonly lifecycle: 'active'; readonly winnerSeat: null }
    | { readonly lifecycle: 'finished'; readonly winnerSeat: Seat }
  )

type ActiveRead<K extends GameKey> = Extract<MatchReadFacts<K>, { lifecycle: 'active' }> &
  /** A prepared gameplay frame is frame-active even before it has commenced. */
  (
    | { readonly controlPhase: 'frame-active'; readonly game: GamePresentationFor<K> }
    /** Complete match-level control phase between frames, distinct from tertiary overflow controls. */
    | { readonly controlPhase: 'between-frames'; readonly game?: never }
  )

export type ResultScores = Readonly<{
  kind: 'frames' | 'racks'
  rows: ReadonlyArray<Readonly<{ index: number; score: BySeatNumber }>>
}>

export type ReadMatchResult<K extends GameKey> =
  | (ActiveRead<K> & {
      readonly controls: ReadonlyArray<Control>
      /** Most recent uncorrected Accepted Command represented for the control surface. */
      readonly lastCommand?: LastCommandPresentation
    })
  | (Extract<MatchReadFacts<K>, { lifecycle: 'finished' }> & {
      readonly resultScores: ResultScores
      readonly endedAtIso: string
      readonly endedAtTime: string
      readonly endedAtDate: InstantPresentation['date']
      readonly endedAtIsToday: boolean
      readonly gameConfiguration?: GameConfiguration
    })
  | ReadMatchFailure

export type SubmitMatchCommandResult =
  | { readonly ok: true; readonly outcome: CommandReceiptOutcome }
  | {
      readonly ok: false
      readonly reason:
        | 'unknown-match'
        | 'match-finished'
        | 'match-locked'
        | 'invalid-command'
        | 'command-id-conflict'
    }

export type MatchLiveAdmission =
  | { readonly _tag: 'admitted' }
  | { readonly _tag: 'unknown' }
  | { readonly _tag: 'finished' }

export type ReadMatchProtocolResult<K extends GameKey> =
  | ((ActiveRead<K> | Extract<MatchReadFacts<K>, { lifecycle: 'finished' }>) & {
      readonly protocolRows: ReadonlyArray<ProtocolRow>
    })
  | ReadMatchFailure

type MatchScoreRead = Awaited<ReturnType<MatchRoomClient['getScore']>>

/** One room-backed lifecycle for every owner's Matches, completed through the owner's catalog. */
export type MatchLifecycle = Readonly<{
  createRoom(input: MatchRoomInitializationInput): Promise<'initialized' | 'conflict'>
  /** Locks the room only, for an owner that records the discard in its own D1 batch. */
  lockForDiscard(matchId: MatchId): Promise<RoomDiscardResult>
  discard(catalog: MatchCatalog, matchId: MatchId, expectedGameKey: GameKey): Promise<DiscardMatchResult>
  submitCommand(
    catalog: MatchCatalog,
    matchId: MatchId,
    command: MatchCommand,
    expectedGameKey: GameKey,
  ): Promise<SubmitMatchCommandResult>
  readMatch<K extends GameKey>(
    catalog: MatchCatalog,
    matchId: MatchId,
    locale: SupportedLocale,
    expectedGameKey: K,
  ): Promise<ReadMatchResult<K>>
  readProtocol<K extends GameKey>(
    catalog: MatchCatalog,
    matchId: MatchId,
    locale: SupportedLocale,
    expectedGameKey: K,
  ): Promise<ReadMatchProtocolResult<K>>
  /** The room's compact score of an unfinished Match; finished scores come from the owner's rows. */
  readScore(matchId: MatchId): Promise<MatchScoreRead>
  admit(catalog: MatchCatalog, matchId: MatchId): Promise<MatchLiveAdmission>
}>

/** D1 cannot record a Match's finish: the owner's row or the archive conflicts with the transfer. */
export class MatchFinalizationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MatchFinalizationError'
  }
}
