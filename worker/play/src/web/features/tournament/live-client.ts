import { TOURNAMENT_LIVE_PING, TOURNAMENT_LIVE_PONG, TournamentLiveMessage } from '@ks/application'
import type { TournamentId } from '@ks/core'
import * as v from 'valibot'

const HANDSHAKE_TIMEOUT_MS = 10_000

const FIRST_RETRY_MIN_MS = 500

const FIRST_RETRY_SPREAD_MS = 4_500

/** A ping still unanswered at the next one means the socket is dead. */
const PING_INTERVAL_MS = 30_000

export type TournamentLiveHandlers = Readonly<{
  onMessage(message: TournamentLiveMessage): void
  /** The socket stopped delivering; it may yet reconnect. */
  onDown(): void
}>

export type TournamentLiveSubscription = Readonly<{ stop(): void }>

/**
 * Follows one tournament's live feed, reconnecting with jittered backoff until stopped. A message
 * this build cannot read ends the subscription, leaving the page on HTTP polling.
 */
export function subscribeTournamentLive(
  tournamentId: TournamentId,
  handlers: TournamentLiveHandlers,
): TournamentLiveSubscription {
  let stopped = false
  let socket: WebSocket | null = null
  let timer: number | undefined
  let attempt = 0

  const release = () => {
    window.clearTimeout(timer)
    const current = socket
    socket = null
    current?.close()
  }

  const reconnect = () => {
    release()
    handlers.onDown()
    // A deploy drops every socket at once, so the first retry is spread widest.
    const base = Math.min(30_000, 1_000 * 2 ** attempt)

    const delay =
      attempt === 0 ? FIRST_RETRY_MIN_MS + Math.random() * FIRST_RETRY_SPREAD_MS : base * (0.5 + Math.random())

    attempt++
    timer = window.setTimeout(connect, Math.round(delay))
  }

  const connect = () => {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:'

    const current = new WebSocket(
      `${scheme}//${window.location.host}/api/tournament/${tournamentId}/live/?contract=1`,
    )

    let answered = true
    socket = current
    timer = window.setTimeout(reconnect, HANDSHAKE_TIMEOUT_MS)

    const ping = () => {
      if (!answered) {
        reconnect()

        return
      }

      answered = false
      current.send(TOURNAMENT_LIVE_PING)
      timer = window.setTimeout(ping, PING_INTERVAL_MS)
    }

    // A replaced or stopped socket can still deliver events.
    current.addEventListener('message', (event) => {
      if (socket !== current) return

      if (event.data === TOURNAMENT_LIVE_PONG) {
        answered = true
        // Only a socket that lasted a ping interval ends the backoff; `ready` alone may flap.
        attempt = 0

        return
      }

      const message = v.safeParse(v.pipe(v.string(), v.parseJson(), TournamentLiveMessage), event.data)

      if (!message.success) {
        stopped = true
        release()
        handlers.onDown()

        return
      }

      if (message.output.type === 'ready') {
        window.clearTimeout(timer)
        timer = window.setTimeout(ping, PING_INTERVAL_MS)
      }

      handlers.onMessage(message.output)
    })
    current.addEventListener('close', () => {
      if (socket === current && !stopped) reconnect()
    })
  }

  connect()

  return {
    stop() {
      stopped = true
      release()
    },
  }
}
