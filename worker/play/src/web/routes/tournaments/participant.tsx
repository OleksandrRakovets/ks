import { TournamentEntrantId } from '@ks/core'
import { useLoaderData } from 'react-router'
import * as v from 'valibot'

import { ParticipantPage } from '@/features/tournament/participant-page'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/participant'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const entrantId = v.safeParse(TournamentEntrantId, params.entrantId)

  if (!entrantId.success || !tournament.entrants.some((e) => e.entrantId === entrantId.output))
    throw new Response('Unknown participant', { status: 404 })

  return { tournament, entrantId: entrantId.output }
}

export default function ParticipantRoute() {
  const { tournament, entrantId } = useLoaderData<typeof loader>()

  return <ParticipantPage key={entrantId} tournament={tournament} entrantId={entrantId} />
}
