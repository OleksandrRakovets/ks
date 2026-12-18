import { TournamentId } from '@ks/core'
import { useLoaderData } from 'react-router'
import * as v from 'valibot'

import { TournamentPage } from '@/features/tournament/tournament-page'
import { localeFromContext } from '@/i18n'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/detail'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournamentId = v.safeParse(TournamentId, params.tournamentId)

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

  return { tournament: result.tournament }
}

export default function TournamentRoute() {
  const { tournament } = useLoaderData<typeof loader>()

  // Navigating to another tournament resets tabs, round, and path selection.
  return <TournamentPage key={tournament.tournamentId} tournament={tournament} />
}
