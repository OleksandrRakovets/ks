/** Worker-only Durable Object exported by Play. */
import { type MatchCommand, type TournamentId } from '@ks/core'
import type { TournamentLive } from '@ks/tournament-live'
import { DurableObject, exports } from 'cloudflare:workers'

import { LiveConnectionHandler } from './live/live-connection-handler'
import { ActiveMatchHandler } from './match/active-match-handler'
import { DiscardedMatchHandler } from './match/discarded-match-handler'
import { FinalizingMatchHandler } from './match/finalizing-match-handler'
import { initializeMatch, type InitializeMatchInput } from './match/initialize-match'
import { MatchStorage } from './storage/match-storage'

export class MatchRoom extends DurableObject {
  readonly #storage: MatchStorage
  readonly #liveConnections: LiveConnectionHandler

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    this.#storage = new MatchStorage(ctx.storage)
    this.#liveConnections = new LiveConnectionHandler(ctx)
    void ctx.blockConcurrencyWhile(async () => {
      this.#storage.migrate()
    })
  }

  async initialize(input: InitializeMatchInput) {
    if (this.ctx.id.name !== input.matchId)
      throw new Error('MatchRoom routed identity does not match initialization Match')

    return initializeMatch(this.#storage, input)
  }

  async discard() {
    return this.#requireHandler().discard()
  }

  /** `tournamentId` routes a newly accepted score to that tournament's viewers; it is not part of the Command. */
  async submitCommand(command: MatchCommand, tournamentId?: TournamentId) {
    const handler = this.#requireHandler()

    return handler instanceof ActiveMatchHandler && tournamentId
      ? handler.submitCommand(command, () => this.#publishScore(tournamentId))
      : handler.submitCommand(command)
  }

  async getControls() {
    return this.#requireHandler().getControls()
  }

  async getProtocol() {
    return this.#requireHandler().getProtocol()
  }

  async getScore() {
    return this.#requireHandler().getScore()
  }

  /**
   * Serves only the dedicated WebSocket handshake forwarded by Play; it is not a general HTTP API.
   * Validation, synchronous cursor capture, and socket acceptance remain in one event turn with no await.
   */
  fetch(request: Request): Response {
    const pageKind = this.#liveConnections.validateHandshake(request)

    if (!pageKind) return new Response('Invalid live request', { status: 400 })
    const handler = this.#requireHandler()

    return handler instanceof ActiveMatchHandler
      ? this.#liveConnections.connect(handler.liveConnectionCursor(), pageKind)
      : handler instanceof DiscardedMatchHandler
        ? new Response('Unknown match', { status: 404 })
        : new Response('Match is finalizing', { status: 410 })
  }

  webSocketMessage(socket: WebSocket): void {
    this.#liveConnections.receiveMessage(socket)
  }

  webSocketClose(socket: WebSocket, code: number, reason: string, wasClean: boolean): void {
    this.#liveConnections.recordClose(socket, code, reason, wasClean)
  }

  webSocketError(socket: WebSocket, error: Error): void {
    this.#liveConnections.recordError(socket, error)
  }

  async prepareArchive() {
    const handler = this.#requireHandler()

    if (!(handler instanceof FinalizingMatchHandler))
      throw new Error('Cannot prepare archive for non-finalizing Match')

    return handler.prepareArchive()
  }

  /** Never awaited: viewers must not delay or fail the referee's Command. */
  #publishScore(tournamentId: TournamentId): void {
    const { matchId, latestSeq, score } = this.#storage.anyMatchRecord

    const publish = async () => {
      try {
        // SAFETY: Play, and MatchRoom's test entry, export both classes, so the loopback namespace exists.
        const { TournamentLive } = exports as TournamentLiveExports
        await TournamentLive.getByName(tournamentId).publishScore({ matchId, latestSeq, score })
      } catch (error) {
        console.error({ event: 'tournament-live.publish-failed', tournamentId, matchId, latestSeq, error })
      }
    }

    this.ctx.waitUntil(publish())
  }

  #requireHandler(): ActiveMatchHandler | FinalizingMatchHandler | DiscardedMatchHandler {
    const record = this.#storage.anyMatchRecord

    switch (record.status) {
      case 'active':
        return new ActiveMatchHandler(this.#storage, this.#liveConnections)
      case 'finalizing':
        return new FinalizingMatchHandler(this.#storage)
      case 'discarded':
        return new DiscardedMatchHandler(record.endedAt)
      default:
        throw new Error('Unsupported MatchRoom lifecycle', { cause: record satisfies never })
    }
  }
}

type TournamentLiveExports = Readonly<{
  TournamentLive: Pick<DurableObjectNamespace<TournamentLive>, 'getByName'>
}>
