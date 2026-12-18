import type { TournamentLink } from '@ks/application'
import type { BySeatNumber } from '@ks/core'
import { keys } from '@ks/i18n'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import type { ResultPresentation } from '@/features/sparring/match/result-presentation'
import { localizedPath } from '@/i18n'
import { useRootLocale } from '@/root'

export function ResultPanel({
  presentation,
  tournament,
}: {
  presentation: ResultPresentation
  tournament?: TournamentLink
}) {
  return (
    <section className="px-4 pb-8">
      {tournament ? <TournamentBackLink tournament={tournament} /> : null}
      <ResultScoreList title={presentation.title} rows={presentation.rows} />
      <p className="px-4 py-[18px] text-center text-base text-muted-foreground">
        <time dateTime={presentation.endedAtIso}>{presentation.finishedLabel}</time>
      </p>
    </section>
  )
}

function ResultScoreList({
  title,
  rows,
}: {
  title: string
  rows: readonly { index: number; score: BySeatNumber }[]
}) {
  return (
    <div className="mt-3 pt-5">
      <h2 className="text-base font-semibold text-muted-foreground">{title}</h2>
      <ol className="mt-2 grid grid-cols-[1fr_auto_auto_auto_1fr] gap-x-2">
        {rows.map(({ index, score }) => (
          <li
            key={index}
            className="col-span-5 grid min-h-12 grid-cols-subgrid items-center border-b border-divider text-xl tabular-nums first:border-t"
          >
            <span className="text-base text-muted-foreground">{index}</span>
            <span
              className={cn(
                'text-right',
                score.A > score.B && 'font-bold',
                score.A < score.B && 'text-muted-foreground',
              )}
            >
              {score.A}
            </span>
            <span className="text-muted-foreground">:</span>
            <span
              className={cn(score.B > score.A && 'font-bold', score.B < score.A && 'text-muted-foreground')}
            >
              {score.B}
            </span>
            <span />
          </li>
        ))}
      </ol>
    </div>
  )
}

function TournamentBackLink({ tournament }: { tournament: TournamentLink }) {
  const { t } = useTranslation()
  const locale = useRootLocale()

  return (
    <Link
      to={localizedPath(`/tournaments/${tournament.tournamentId}/`, locale)}
      className="mt-4 flex min-h-12 items-center gap-3 rounded-xl bg-card px-4 py-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold break-words">{tournament.title}</span>
        <span className="text-muted-foreground tabular-nums">
          #{tournament.slotNumber} · {tournament.roundKey}
          {tournament.tableLabel === null
            ? null
            : ` · ${t(keys.tournament.table, { table: tournament.tableLabel })}`}
        </span>
      </span>
      <span className="shrink-0 text-muted-foreground">
        {t(keys.tournament.bracketLink)} <span aria-hidden>→</span>
      </span>
    </Link>
  )
}
