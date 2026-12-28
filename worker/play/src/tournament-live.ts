import type { Application } from '@ks/application'
import { TournamentId } from '@ks/core'
import { exports } from 'cloudflare:workers'
import * as v from 'valibot'

const path = /^\/api\/tournament\/([^/]+)\/(live|revision)\/$/

/** Serves a tournament page's live socket and its cheap "did anything change" check. */
export async function handleTournamentLiveRequest(
  request: Request,
  application: Application,
): Promise<Response | null> {
  const url = new URL(request.url)

  if (!url.pathname.startsWith('/api/tournament/')) return null

  const route = path.exec(url.pathname)
  const tournamentId = v.safeParse(TournamentId, route?.[1])

  if (!route || !tournamentId.success) return new Response('Invalid live path', { status: 400 })

  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
  const socket = route[2] === 'live'

  if (
    socket &&
    (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || url.search !== '?contract=1')
  )
    return new Response('Invalid live request', { status: 400 })

  try {
    const head = await application.tournaments.readTournamentHead(tournamentId.output)

    if (!head) return new Response('Unknown tournament', { status: 404 })

    if (!socket)
      return Response.json({ revision: head.revision }, { headers: { 'Cache-Control': 'no-store' } })

    if (head.status === 'finished') return new Response('Tournament is finished', { status: 410 })

    return await exports.TournamentLive.getByName(tournamentId.output).fetch(request)
  } catch (error) {
    console.error('Tournament live request failed', error)

    return new Response('Internal server error', { status: 500 })
  }
}
