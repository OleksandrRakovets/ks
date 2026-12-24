import type { ScoreUpdate } from '@ks/application'
import type { TournamentId } from '@ks/core'

import type { BrowserReturnHint } from '@/features/freshness/browser-return'
import { LiveListController } from '@/features/sparring/matches/live-list-controller'
import { subscribeTournamentLive, type TournamentLiveSubscription } from '@/features/tournament/live-client'

/** How long a browser return waits for the new socket, so one read covers both. */
const RETURN_SOCKET_WAIT_MS = 1_000

export type TournamentLiveControllerOptions = Readonly<{
  tournamentId: TournamentId
  hasScores: () => boolean
  readScores: (signal: AbortSignal) => Promise<void>
  readFullList: () => Promise<void>
  /** The revision of the committed loader projection. */
  revision: () => number
  /**
   * Reads the stored revision. Given, a healthy page's periodic read loads the tournament only when
   * it changed; omitted, every periodic read loads it, for pages whose loader data ages by itself.
   */
  readRevision?: (signal: AbortSignal) => Promise<number>
  onScore: (update: ScoreUpdate) => void
}>

/**
 * Keeps one active tournament page fresh. While the live socket is healthy, pushed messages replace
 * score polling; while it is not, the list controller's 30/60-second schedule applies. The loader
 * stays authoritative: messages request a read or replace a whole score.
 */
export class TournamentLiveController {
  readonly #options: TournamentLiveControllerOptions
  readonly #list: LiveListController
  #socket: TournamentLiveSubscription | undefined
  #healthy = false
  #ready: (() => void) | undefined

  constructor(options: TournamentLiveControllerOptions) {
    this.#options = options
    const { readRevision } = options

    this.#list = new LiveListController({
      hasScores: () => !this.#healthy && options.hasScores(),
      readScores: options.readScores,
      readFullList: options.readFullList,
      isCurrent: async (signal) =>
        this.#healthy &&
        readRevision !== undefined &&
        (await readRevision(signal)) === this.#options.revision(),
      onHide: () => this.#disconnect(),
      beforeResumeRead: (hint) => this.#resume(hint),
    })
  }

  start(): void {
    this.#list.start()

    if (document.visibilityState === 'visible') this.#connect()
  }

  /** Call when the committed projection's pollable rows change. */
  snapshot(): void {
    this.#list.snapshot()
  }

  demandFullRead(): void {
    this.#list.demandFullRead()
  }

  dispose(): void {
    this.#list.dispose()
    this.#disconnect()
  }

  async #resume(hint: BrowserReturnHint) {
    // Focus alone does not suggest a dead socket.
    if (hint === 'focus' && this.#healthy) return
    this.#disconnect()

    await new Promise<void>((resolve) => {
      this.#ready = resolve
      window.setTimeout(resolve, RETURN_SOCKET_WAIT_MS)
      this.#connect()
    })
  }

  #connect() {
    this.#socket = subscribeTournamentLive(this.#options.tournamentId, {
      onMessage: (message) => {
        if (message.type === 'score') this.#options.onScore(message.update)
        else if (message.type === 'bracket-changed') {
          if (message.revision > this.#options.revision()) this.#list.demandFullRead()
        } else {
          // Anything may have changed while no socket was listening. A return still waiting to read
          // absorbs this demand.
          this.#healthy = true
          this.#list.demandFullRead()
          this.#ready?.()
        }
      },
      onDown: () => {
        // Only the first loss restarts the deadline, so failed reconnects cannot postpone polling.
        if (!this.#healthy) return
        this.#healthy = false
        this.#list.restartScoreDeadline()
      },
    })
  }

  #disconnect() {
    this.#socket?.stop()
    this.#socket = undefined
    this.#healthy = false
  }
}
