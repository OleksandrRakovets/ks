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

  const { tab, roundKey } = params
  const { tournament } = result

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
