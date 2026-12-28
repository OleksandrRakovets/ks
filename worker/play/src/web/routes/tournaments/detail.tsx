import { redirect, useLoaderData } from 'react-router'

import { TournamentPage } from '@/features/tournament/tournament-page'
import { localeFromContext, localizedPath } from '@/i18n'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/detail'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const { tab, roundKey } = params
  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, localeFromContext(context))

  // Links shared before the tabs were renamed and the round list became one sheet.
  if (tab === 'round') {
    const round = tournament.template.rounds.find((r) => r.roundKey === roundKey)

    if (!round) throw new Response('Unknown round', { status: 404 })

    return redirect(`${base}#slot-${round.slotNumbers[0]}`, 301)
  }

  if (tab === 'live' && roundKey === undefined) return redirect(`${base}schedule/`, 301)

  if (roundKey !== undefined || (tab !== undefined && tab !== 'schedule' && tab !== 'participants'))
    throw new Response('Unknown tournament page', { status: 404 })

  return { tournament, tab: tab ?? 'bracket' } as const
}

export default function TournamentRoute() {
  const data = useLoaderData<typeof loader>()

  return <TournamentPage key={data.tournament.tournamentId} {...data} />
}
