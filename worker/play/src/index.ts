import { createApplication } from '@ks/application/server'
import { SystemClock } from '@ks/core'
import { exports } from 'cloudflare:workers'
import { createRequestHandler, RouterContextProvider } from 'react-router'
import * as v from 'valibot'
import * as serverBuild from 'virtual:react-router/server-build'

import { checkSuperadminAccess } from '@/features/access-gate/superadmin-access'
import {
  assetsContext,
  cloudflareContext,
  type CloudflareLoadContext,
  superadminContext,
} from '@/server/context.server'

import { handleSparringMatchLiveRequest } from './sparring-match-live'
import { handleTournamentLiveRequest } from './tournament-live'

export { MatchRoom } from '@ks/match-room'

export { TournamentLive } from '@ks/tournament-live'

// Only Vite needs a reloadable build. React Router derives its routes on every request for callbacks.
const requestHandler = createRequestHandler(
  import.meta.env.KS_DEV_SERVER === true ? () => import('virtual:react-router/server-build') : serverBuild,
  import.meta.env.MODE,
)

// Cloudflare omits request.cf in Dashboard and Playground previews, but provides timezone on production requests.
const RequestTimeZone = v.optional(v.string())

export default {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext) {
    const requestTimeZone = v.parse(RequestTimeZone, request.cf?.timezone)

    const application = createApplication(
      { DB: env.DB, MATCH_ROOM: exports.MatchRoom, TOURNAMENT_LIVE: exports.TournamentLive },
      new SystemClock(requestTimeZone),
      (work) => ctx.waitUntil(work),
    )

    // Sparring Match WebSocket URLs are forwarded directly to the owning MatchRoom Durable Object.
    const liveResponse = await handleSparringMatchLiveRequest(request, application)

    if (liveResponse) return liveResponse

    // Tournament sockets and revision checks stay outside React Router, which costs far more CPU.
    const tournamentResponse = await handleTournamentLiveRequest(request, application)

    if (tournamentResponse) return tournamentResponse

    const superadminAccess = await checkSuperadminAccess(request, env)

    if (superadminAccess._tag === 'denied') return superadminAccess.response

    // All remaining requests are handed to React Router.
    const context = new RouterContextProvider()

    const loadContext: CloudflareLoadContext = {
      application,
      isProduction: new URL(request.url).hostname === 'play.ks.ua',
    }

    context.set(assetsContext, env.ASSETS)
    context.set(cloudflareContext, loadContext)

    if (superadminAccess._tag === 'granted') context.set(superadminContext, true)

    return requestHandler(request, context)
  },
}
