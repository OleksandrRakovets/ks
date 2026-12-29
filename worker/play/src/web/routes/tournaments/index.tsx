import type { PublicTournamentListEntry } from '@ks/application'
import { keys } from '@ks/i18n'
import { Link, useLoaderData } from 'react-router'

import { Page } from '@/components/page'
import { Badge } from '@/components/ui'
import { formatLabel, statusBadge } from '@/features/tournament/presentation'
import { localeFromContext, localizedPath } from '@/i18n'
import { useRootLocale, useTranslator } from '@/root'
import { requireApplication } from '@/server/context.server'
import { requestDateLabel } from '@/server/date-label.server'

import type { Route } from './+types/index'

export async function loader({ request, context }: Route.LoaderArgs) {
  const tournaments = await requireApplication(context).tournaments.listPublicTournaments(
    localeFromContext(context),
  )

  return {
    tournaments: tournaments.map((tournament) => ({
      ...tournament,
      startedLabel: tournament.startedAt === null ? null : requestDateLabel(request, tournament.startedAt),
    })),
  }
}

type Entry = PublicTournamentListEntry & { readonly startedLabel: string | null }

export default function TournamentsRoute() {
  const { tournaments } = useLoaderData<typeof loader>()
  const t = useTranslator()
  const registration = tournaments.filter((x) => x.status === 'registration')
  const active = tournaments.filter((x) => x.status === 'active')
  const finished = tournaments.filter((x) => x.status === 'finished')

  return (
    <Page title={t(keys.nav.tournaments)}>
      {tournaments.length === 0 ? <p className="text-muted-foreground">{t(keys.tournament.empty)}</p> : null}
      {[
        { key: 'registration', title: t(keys.tournament.registrationSection), items: registration },
        { key: 'active', title: t(keys.tournament.activeSection), items: active },
        { key: 'finished', title: t(keys.tournament.finishedSection), items: finished },
      ].map((group) =>
        group.items.length ? (
          <section key={group.key} className="flex flex-col gap-2.5">
            <h2 className="text-xl font-semibold">{group.title}</h2>
            {group.items.map((tournament) => (
              <TournamentRow key={tournament.tournamentId} tournament={tournament} />
            ))}
          </section>
        ) : null,
      )}
    </Page>
  )
}

function TournamentRow({ tournament }: { tournament: Entry }) {
  const t = useTranslator()
  const locale = useRootLocale()
  const badge = statusBadge(tournament.status)
  // Until the draw only the participant list is public.
  const registration = tournament.status === 'registration'

  return (
    <Link
      to={localizedPath(
        `/tournaments/${tournament.tournamentId}/${registration ? 'participants/' : ''}`,
        locale,
      )}
      className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[18px] leading-snug font-semibold break-words">{tournament.title}</span>
        <Badge variant={badge.variant} className="shrink-0">
          {t(badge.label)}
        </Badge>
      </div>
      <p className="flex flex-wrap gap-x-2 text-muted-foreground">
        <span>{tournament.gameTitle}</span>
        {tournament.status === 'registration' ? null : (
          <>
            <span aria-hidden>·</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatLabel(tournament.bracketFormat)}
            </span>
          </>
        )}
        <span aria-hidden>·</span>
        <span>
          {t(
            tournament.participantMode === 'pairs' ? keys.tournament.mode.pairs : keys.tournament.mode.singles,
          )}
        </span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">
          {t(
            tournament.participantMode === 'pairs' ? keys.tournament.pairCount : keys.tournament.playerCount,
            {
              count: tournament.participantCount,
            },
          )}
        </span>
        {tournament.startedLabel === null ? null : (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">
              {t(keys.tournament.startedOn, { date: tournament.startedLabel })}
            </span>
          </>
        )}
      </p>
    </Link>
  )
}
