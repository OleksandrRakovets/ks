import { redirect, useLoaderData } from 'react-router'

import { TournamentPage } from '@/features/tournament/tournament-page'
import { localeFromContext, localizedPath } from '@/i18n'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/detail'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const { tab } = params
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, localeFromContext(context))

  // Until the draw only the participant list is public, and no other URL may hint at the provisional
  // format. Temporary, since Сітка opens once play starts.
  if (tournament.status === 'registration' && tab !== 'participants') return redirect(`${base}participants/`)

  if (tab !== undefined && tab !== 'schedule' && tab !== 'participants')
    throw new Response('Unknown tournament page', { status: 404 })

  return { tournament, tab: tab ?? 'bracket' } as const
}

export default function TournamentRoute() {
  const data = useLoaderData<typeof loader>()

  return <TournamentPage key={data.tournament.tournamentId} {...data} />
}
