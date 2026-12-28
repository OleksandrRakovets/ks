import { useLoaderData } from 'react-router'

import { TournamentPage } from '@/features/tournament/tournament-page'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/detail'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const { tab, roundKey } = params

  if (tab === 'round') {
    const round = tournament.template.rounds.find((r) => r.roundKey === roundKey)

    if (!round) throw new Response('Unknown round', { status: 404 })

    return { tournament, tab: 'bracket' as const, round }
  }

  if (roundKey !== undefined || (tab !== undefined && tab !== 'live' && tab !== 'participants'))
    throw new Response('Unknown tournament page', { status: 404 })

  return { tournament, tab: tab ?? 'bracket', round: null } as const
}

export default function TournamentRoute() {
  const data = useLoaderData<typeof loader>()

  return <TournamentPage key={data.tournament.tournamentId} {...data} />
}
