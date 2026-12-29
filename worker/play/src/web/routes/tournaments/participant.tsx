import { TournamentParticipantId } from '@ks/core'
import { useLoaderData } from 'react-router'
import * as v from 'valibot'

import { ParticipantPage } from '@/features/tournament/participant-page'
import { readPublicTournament } from '@/routes/tournaments/public-tournament.server'

import type { Route } from './+types/participant'

export async function loader({ params, context }: Route.LoaderArgs) {
  const tournament = await readPublicTournament(context, params.tournamentId)
  const participantId = v.safeParse(TournamentParticipantId, params.participantId)

  if (!participantId.success || !tournament.participants.some((e) => e.participantId === participantId.output))
    throw new Response('Unknown participant', { status: 404 })

  return { tournament, participantId: participantId.output }
}

export default function ParticipantRoute() {
  const { tournament, participantId } = useLoaderData<typeof loader>()

  return <ParticipantPage key={participantId} tournament={tournament} participantId={participantId} />
}
