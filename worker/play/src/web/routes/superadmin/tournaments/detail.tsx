import { beforePlay } from '@ks/application'
import { TournamentId } from '@ks/core'
import { Link, useLoaderData } from 'react-router'
import * as v from 'valibot'

import { ActiveWorkspace } from '@/features/superadmin/active-workspace'
import { DraftWorkspace } from '@/features/superadmin/draft-workspace'
import { buttonClass, Chip, formatName, StatusBadge } from '@/features/superadmin/ui'
import { useLiveSlots } from '@/features/tournament/live-scores'
import { readForm, tournamentAction } from '@/routes/superadmin/tournaments/handlers'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/detail'

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const id = tournamentIdFromParams(params.tournamentId)
  const result = await requireApplication(context).tournaments.readAdminTournament(id, 'uk')

  if (!result.ok) throw new Response('Unknown tournament', { status: 404 })

  return { tournament: result.tournament, now: Date.now(), origin: new URL(request.url).origin }
}

export async function action({ params, request, context }: Route.ActionArgs) {
  return tournamentAction(
    requireApplication(context).tournaments,
    tournamentIdFromParams(params.tournamentId),
    await readForm(request),
  )
}

export default function SuperadminTournament() {
  const { tournament, now, origin } = useLoaderData<typeof loader>()
  // The console's elapsed and wait times come from the loader's clock, so it keeps reloading each minute.
  const slots = useLiveSlots(tournament, 'full')

  return (
    <main className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/superadmin/tournaments/" className="text-slate-600 hover:text-slate-900">
          ← Турніри
        </Link>
        <h1 className="w-full text-3xl font-bold tracking-tight">{tournament.title}</h1>
        <StatusBadge status={tournament.status} />
        <Chip>{tournament.gameTitle}</Chip>
        <Chip>
          {formatName(tournament.bracketFormat)}
          {beforePlay(tournament.status) ? ', можна змінити до запуску' : null}
        </Chip>
        <Chip>{tournament.participantMode === 'pairs' ? 'Пари' : 'Одиночний'}</Chip>
        <span className="text-slate-600 tabular-nums">{tournament.participants.length} учасників</span>
        {tournament.status === 'draft' ? null : (
          <a
            href={`/tournaments/${tournament.tournamentId}/${tournament.status === 'registration' ? 'participants/' : ''}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonClass('secondary', 'sm')} ml-auto`}
          >
            {tournament.status === 'registration' ? 'Публічна сторінка ↗' : 'Публічна сітка ↗'}
          </a>
        )}
      </header>
      {beforePlay(tournament.status) ? (
        <DraftWorkspace tournament={tournament} />
      ) : (
        <ActiveWorkspace tournament={{ ...tournament, slots }} now={now} origin={origin} />
      )}
    </main>
  )
}

function tournamentIdFromParams(value: string | undefined) {
  const id = v.safeParse(TournamentId, value)

  if (!id.success) throw new Response('Unknown tournament', { status: 404 })

  return id.output
}
