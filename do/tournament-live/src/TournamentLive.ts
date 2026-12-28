/** Worker-only Durable Object exported by Play: one per tournament, named by its ID. */

import { DurableObject } from 'cloudflare:workers'

import {
  type ScoreUpdate,
  TOURNAMENT_LIVE_PING,
  TOURNAMENT_LIVE_PONG,
  type TournamentLiveMessage,
} from './contract'

/** Relays committed changes to the tournament's open pages. It stores nothing and reads no authority. */
export class TournamentLive extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(TOURNAMENT_LIVE_PING, TOURNAMENT_LIVE_PONG))
  }

  publishScore(update: ScoreUpdate): void {
    this.#broadcast({ contractVersion: 1, type: 'score', update })
  }

  bracketChanged(revision: number): void {
    this.#broadcast({ contractVersion: 1, type: 'bracket-changed', revision })
  }

  /** Serves only the WebSocket handshake Play has already validated and admitted. */
  fetch(): Response {
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.send(JSON.stringify({ contractVersion: 1, type: 'ready' } satisfies TournamentLiveMessage))

    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(socket: WebSocket): void {
    socket.close(1008, 'client-messages-not-supported')
  }

  #broadcast(message: TournamentLiveMessage): void {
    const frame = JSON.stringify(message)

    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(frame)
      } catch {
        // The peer may have disconnected before the runtime delivered its close event.
      }
    }
  }
}
