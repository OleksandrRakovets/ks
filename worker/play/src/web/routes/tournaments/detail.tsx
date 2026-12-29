import { useLoaderData } from 'react-router'

import { TournamentPage } from '@/features/tournament/tournament-page'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/detail'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const { tab } = params

  if (tab !== undefined && tab !== 'schedule' && tab !== 'participants')
    throw new Response('Unknown tournament page', { status: 404 })

  return { tournament, tab: tab ?? 'bracket' } as const
}

export default function TournamentRoute() {
  const data = useLoaderData<typeof loader>()

  return <TournamentPage key={data.tournament.tournamentId} {...data} />
}
