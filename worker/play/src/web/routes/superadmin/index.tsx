import { beforePlay, type TournamentListEntry } from '@ks/application'
import { Link, useLoaderData } from 'react-router'

import { buttonClass, Panel, StatusBadge } from '@/features/superadmin/ui'
import { formatLabel } from '@/features/tournament/presentation'
import { requireApplication } from '@/server/context.server'

import type { Route } from './+types/index'

export async function loader({ context }: Route.LoaderArgs) {
  return { tournaments: await requireApplication(context).tournaments.listAdminTournaments('uk') }
}

export default function SuperadminIndex() {
  const { tournaments } = useLoaderData<typeof loader>()

  const groups = [
    { title: 'Чернетки', items: tournaments.filter((t) => t.status === 'draft') },
    { title: 'Реєстрація', items: tournaments.filter((t) => t.status === 'registration') },
    { title: 'Тривають', items: tournaments.filter((t) => t.status === 'active') },
    { title: 'Завершені', items: tournaments.filter((t) => t.status === 'finished') },
  ]

  return (
    <main className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Турніри</h1>
        <Link to="/superadmin/tournaments/new/" className={buttonClass('primary')}>
          + Новий турнір
        </Link>
      </div>
      {groups.map((group) => (
        <Panel key={group.title} title={`${group.title} · ${group.items.length}`}>
          {group.items.length === 0 ? (
            <p className="text-slate-600">Немає.</p>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="text-slate-500">
                <tr className="border-b border-slate-200">
                  <th className="py-2 font-medium">Назва</th>
                  <th className="w-48 py-2">
                    <span className="sr-only">Дії</span>
                  </th>
                  <th className="w-48 py-2 font-medium">Гра</th>
                  <th className="w-24 py-2 font-medium">Формат</th>
                  <th className="w-28 py-2 font-medium">Учасники</th>
                  <th className="w-32 py-2 font-medium">Стан</th>
                </tr>
              </thead>
              <tbody>
                {group.items.map((t) => (
                  <Row key={t.tournamentId} tournament={t} />
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      ))}
    </main>
  )
}

function Row({ tournament }: { tournament: TournamentListEntry }) {
  return (
    <tr className="border-b border-slate-100">
      <td className="py-2.5 font-medium">
        <Link to={`/superadmin/tournaments/${tournament.tournamentId}/`} className="hover:underline">
          {tournament.title}
        </Link>
      </td>
      <td className="py-2.5">
        {tournament.status === 'draft' ? null : tournament.status === 'registration' ? (
          <Link
            to={`/tournaments/${tournament.tournamentId}/participants/`}
            target="_blank"
            rel="noopener"
            className={buttonClass('ghost', 'sm')}
          >
            Учасники ↗
          </Link>
        ) : (
          <div className="flex gap-1">
            <Link
              to={`/tournaments/${tournament.tournamentId}/`}
              target="_blank"
              rel="noopener"
              className={buttonClass('ghost', 'sm')}
            >
              Сітка ↗
            </Link>
            <Link
              to={`/superadmin/tournaments/${tournament.tournamentId}/qr/`}
              target="_blank"
              rel="noopener"
              className={buttonClass('ghost', 'sm')}
            >
              QR-код ↗
            </Link>
          </div>
        )}
      </td>
      <td className="py-2.5">{tournament.gameTitle}</td>
      <td className="py-2.5 font-semibold tabular-nums">
        {formatLabel(tournament.bracketFormat)}
        {beforePlay(tournament.status) ? (
          <span className="font-normal text-slate-500"> (попередній)</span>
        ) : null}
      </td>
      <td className="py-2.5 tabular-nums">
        {tournament.participantCount} {tournament.participantMode === 'pairs' ? 'пар' : 'гравців'}
      </td>
      <td className="py-2.5">
        <StatusBadge status={tournament.status} />
      </td>
    </tr>
  )
}
