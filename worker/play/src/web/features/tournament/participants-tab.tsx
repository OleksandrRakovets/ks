import type { PublicDrawnView, PublicTournamentView } from '@ks/application'
import { opponentOf, type TournamentParticipantId } from '@ks/core'
import { keys } from '@ks/i18n'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import {
  bracketPath,
  fromTournament,
  participantPath,
  placeLabel,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { useTranslator } from '@/root'

/**
 * Учасники: every participant by seed with where it stands now, so a player finds their own pair without
 * reading the bracket. Each row opens the participant's page. Final places lead once the tournament has
 * finished.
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
  // Before the draw participants have no seed and keep their registration order.
  const drawn = tournament.status === 'registration' ? null : tournament
  const seeds = new Map(drawn?.participants.map((e) => [e.participantId, e.seed]))

  const bySeed = [...tournament.participants].sort(
    (a, b) => (seeds.get(a.participantId) ?? 0) - (seeds.get(b.participantId) ?? 0),
  )

  const names = new Map(tournament.participants.map((e) => [e.participantId, e.displayName]))
  const standings = drawn?.status === 'finished' ? drawn.standings : []

  return (
    <div className="flex w-full max-w-3xl flex-col gap-8">
      {standings.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{t(keys.tournament.standings.places)}</h2>
          <ol className="flex flex-col">
            {standings.map((s) => (
              <RowLink
                key={s.participantId}
                to={participantPath(base, s.participantId)}
                leadWidth="w-14"
                lead={
                  <span
                    className={cn('text-lg font-semibold tabular-nums', s.place.from === 1 && 'text-primary')}
                  >
                    {placeLabel(s.place)}
                  </span>
                }
              >
                <span className="break-words">{names.get(s.participantId)}</span>
              </RowLink>
            ))}
          </ol>
        </section>
      ) : null}
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.standings.participants)}</h2>
        {bySeed.length ? (
          <ol className="flex flex-col">
            {bySeed.map((e) => {
              const seed = seeds.get(e.participantId) ?? null

              const state =
                drawn?.status === 'active' ? participantState(t, drawn, slots, e.participantId) : null

              return (
                <RowLink
                  key={e.participantId}
                  to={participantPath(base, e.participantId)}
                  leadWidth="w-10"
                  lead={
                    // Participants have no seed before the draw.
                    seed === null ? null : (
                      <span className="text-muted-foreground tabular-nums">
                        <span aria-hidden>{seed}</span>
                        <span className="sr-only">{t(keys.tournament.seed, { seed })}</span>
                      </span>
                    )
                  }
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold break-words">{e.displayName}</span>
                    {tournament.participantMode === 'pairs' ? (
                      <span className="break-words text-muted-foreground">{e.memberNames.join(' · ')}</span>
                    ) : null}
                    {state ? (
                      <span className={state.live ? 'text-primary' : 'text-muted-foreground'}>
                        {state.text}
                      </span>
                    ) : null}
                  </span>
                </RowLink>
              )
            })}
          </ol>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.standings.noParticipants)}</p>
        )}
      </section>
    </div>
  )
}

/** A whole list row as one link, ending in a chevron so the row says it opens. */
function RowLink({
  to,
  lead,
  leadWidth,
  children,
}: {
  to: string
  lead: ReactNode
  leadWidth: string
  children: ReactNode
}) {
  return (
    <li className="border-b border-divider first:border-t">
      <Link
        to={to}
        state={fromTournament}
        className="flex min-h-12 items-center gap-2 rounded-sm py-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {lead === null ? null : <span className={cn('flex shrink-0 self-start', leadWidth)}>{lead}</span>}
        <span className="min-w-0 flex-1">{children}</span>
        <span aria-hidden className="shrink-0 px-1 text-xl text-muted-foreground">
          ›
        </span>
      </Link>
    </li>
  )
}

/** One line on where a participant stands: its live, queued or open match, or its place once out. */
function participantState(
  t: ReturnType<typeof useTranslator>,
  tournament: PublicDrawnView,
  slots: ReadonlyArray<TournamentSlot>,
  participantId: TournamentParticipantId,
): { text: string; live: boolean } | null {
  const { open, seat } = bracketPath(slots, participantId)
  const single = tournament.participantMode === 'singles'

  if (!open || !seat) {
    const standing = tournament.standings.find((s) => s.participantId === participantId)

    return standing
      ? {
          text: t(single ? keys.tournament.standings.outSingle : keys.tournament.standings.out, {
            place: placeLabel(standing.place),
          }),
          live: false,
        }
      : null
  }

  const phase = slotPhase(open)
  const round = t(keys.tournament.rounds[open.roundKey])

  if (phase === 'live')
    return {
      live: true,
      text:
        open.tableLabel === null
          ? t(single ? keys.tournament.standings.playingSingle : keys.tournament.standings.playing, { round })
          : t(single ? keys.tournament.standings.playingAtSingle : keys.tournament.standings.playingAt, {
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
        : t(keys.tournament.standings.ready, { slot: open.slotNumber, round }),
  }
}
