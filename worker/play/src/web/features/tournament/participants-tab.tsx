import type { PublicTournamentView } from '@ks/application'
import { opponentOf, type TournamentEntrantId } from '@ks/core'
import { keys } from '@ks/i18n'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import {
  entrantPath,
  fromTournament,
  participantPath,
  placeLabel,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { useTranslator } from '@/root'

/**
 * Учасники: every entrant by seed with where it stands now, so a player finds their own pair without
 * reading the bracket. Final places lead once the tournament has finished.
 */
export function ParticipantsTab({
  tournament,
  slots,
  base,
}: {
  tournament: PublicTournamentView
  slots: ReadonlyArray<TournamentSlot>
  base: string
}) {
  const t = useTranslator()
  const bySeed = [...tournament.entrants].sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0))
  const names = new Map(tournament.entrants.map((e) => [e.entrantId, e.displayName]))
  const finished = tournament.status !== 'active'

  return (
    <div className="flex w-full max-w-3xl flex-col gap-8">
      {finished && tournament.standings.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{t(keys.tournament.standings.places)}</h2>
          <ol className="flex flex-col">
            {tournament.standings.map((s) => (
              <li
                key={s.entrantId}
                className="grid min-h-12 grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2 border-b border-divider py-2 first:border-t"
              >
                <span
                  className={cn('text-lg font-semibold tabular-nums', s.place.from === 1 && 'text-primary')}
                >
                  {placeLabel(s.place)}
                </span>
                <EntrantLink to={participantPath(base, s.entrantId)}>{names.get(s.entrantId)}</EntrantLink>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold">{t(keys.tournament.standings.entrants)}</h2>
          {finished ? null : <p className="text-muted-foreground">{t(keys.tournament.standings.hint)}</p>}
        </div>
        <ol className="flex flex-col">
          {bySeed.map((e) => {
            const state = finished ? null : entrantState(t, tournament, slots, e.entrantId)

            return (
              <li
                key={e.entrantId}
                className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2 border-b border-divider py-3 first:border-t"
              >
                <span className="text-muted-foreground tabular-nums">{e.seed ?? '—'}</span>
                <span className="flex min-w-0 flex-col">
                  <EntrantLink to={participantPath(base, e.entrantId)} className="font-semibold">
                    {e.displayName}
                  </EntrantLink>
                  {tournament.entrantMode === 'pairs' ? (
                    <span className="break-words text-muted-foreground">{e.memberNames.join(' · ')}</span>
                  ) : null}
                  {state ? (
                    <span className={state.live ? 'text-primary' : 'text-muted-foreground'}>{state.text}</span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}

function EntrantLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      state={fromTournament}
      className={cn(
        'w-fit rounded-sm break-words outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {children}
    </Link>
  )
}

/** One line on where an entrant stands: its live, queued or open match, or its place once out. */
function entrantState(
  t: ReturnType<typeof useTranslator>,
  tournament: PublicTournamentView,
  slots: ReadonlyArray<TournamentSlot>,
  entrantId: TournamentEntrantId,
): { text: string; live: boolean } | null {
  const { open, seat } = entrantPath(slots, entrantId)

  if (!open || !seat) {
    const standing = tournament.standings.find((s) => s.entrantId === entrantId)

    return standing
      ? { text: t(keys.tournament.standings.out, { place: placeLabel(standing.place) }), live: false }
      : null
  }

  const phase = slotPhase(open)
  const round = t(keys.tournament.rounds[open.roundKey])

  if (phase === 'live')
    return {
      live: true,
      text:
        open.tableLabel === null
          ? t(keys.tournament.standings.playing, { round })
          : t(keys.tournament.standings.playingAt, {
              table: t(keys.tournament.table, { table: open.tableLabel }),
              round,
            }),
    }

  const other = open.sides[opponentOf(seat)]

  return {
    live: false,
    text:
      phase === 'waiting' && other.kind === 'pending'
        ? t(keys.tournament.standings.waiting, { slot: open.slotNumber, round, source: other.fromSlot })
        : t(keys.tournament.standings.ready, { slot: open.slotNumber }),
  }
}
