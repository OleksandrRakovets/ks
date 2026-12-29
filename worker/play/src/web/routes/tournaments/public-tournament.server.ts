import type { PublicTournamentView } from '@ks/application'
import { TournamentId } from '@ks/core'
import * as v from 'valibot'

import { localeFromContext } from '@/i18n'
import { type AppLoadContext, requireApplication } from '@/server/context.server'

/** The public tournament named by a route parameter, or a 404 response for anything else. */
export async function readPublicTournament(
  context: AppLoadContext,
  tournamentIdParam: string | undefined,
): Promise<PublicTournamentView> {
  const tournamentId = v.safeParse(TournamentId, tournamentIdParam)

  if (!tournamentId.success) throw new Response('Unknown tournament', { status: 404 })

  const result = await requireApplication(context).tournaments.readPublicTournament(
    tournamentId.output,
    localeFromContext(context),
  )

  if (!result.ok) {
    switch (result.reason) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Keep the single-reason contract exhaustive.
      case 'unknown-tournament':
        throw new Response('Unknown tournament', { status: 404 })
      default:
        throw new Error('Unhandled tournament read failure', { cause: result.reason satisfies never })
    }
  }

  return result.tournament
}
