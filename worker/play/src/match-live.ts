import type { Application } from '@ks/application'
import { MatchId, SparringMatchLiveQuery } from '@ks/core'
import { exports } from 'cloudflare:workers'
import * as v from 'valibot'

const path = /^\/api\/(sparring-match|tournament-match)\/([^/]+)\/live\/$/

/**
 * Forwards a Match page's WebSocket handshake to its MatchRoom. Each owner's path is admitted only
 * through that owner's Matches.
 */
export async function handleMatchLiveRequest(
  request: Request,
  application: Application,
): Promise<Response | null> {
  const url = new URL(request.url)

  if (!url.pathname.startsWith('/api/sparring-match/') && !url.pathname.startsWith('/api/tournament-match/'))
    return null

  const match = path.exec(url.pathname)

  if (!match) return new Response('Invalid live path', { status: 400 })

  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
  const matchId = v.safeParse(MatchId, match[2])
  const query = v.safeParse(SparringMatchLiveQuery, Object.fromEntries(url.searchParams))

  if (
    !matchId.success ||
    !query.success ||
    request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
    url.searchParams.size !== 2
  )
    return new Response('Invalid live request', { status: 400 })

  try {
    const admission =
      match[1] === 'tournament-match'
        ? await application.tournaments.admitMatchLive(matchId.output)
        : await application.sparring.admitMatchLive(matchId.output)

    if (admission._tag === 'unknown') return new Response('Unknown match', { status: 404 })

    if (admission._tag === 'finished') return new Response('Match is finished', { status: 410 })
    // MatchRoom accepts one handshake path whichever owner admitted the Match.
    const roomUrl = new URL(`https://match-room/api/sparring-match/${matchId.output}/live/`)
    roomUrl.searchParams.set('contract', '1')
    roomUrl.searchParams.set('view', query.output.view)

    return await exports.MatchRoom.getByName(matchId.output).fetch(new Request(roomUrl.toString(), request))
  } catch (error) {
    console.error('Match live request failed', error)

    return new Response('Internal server error', { status: 500 })
  }
}
