import { Menu } from '@base-ui/react/menu'
import type { PublicTournamentView } from '@ks/application'
import type { TournamentEntrantId } from '@ks/core'
import { keys } from '@ks/i18n'
import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'

import { Badge, SegmentedNavigation, SegmentedNavigationLink } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { BracketSheet } from '@/features/tournament/bracket-sheet'
import { useLiveSlots } from '@/features/tournament/live-scores'
import {
  formatLabel,
  fromTournament,
  participantPath,
  placeLabel,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { type Entrant, SlotCard, type SlotCardContext } from '@/features/tournament/slot-card'
import { localizedPath } from '@/i18n'
import { useRootLocale, useTranslator } from '@/root'

type Round = PublicTournamentView['template']['rounds'][number]

export function TournamentPage({
  tournament,
  tab,
  round,
}: {
  tournament: PublicTournamentView
  tab: 'bracket' | 'live' | 'participants'
  round: Round | null
}) {
  const t = useTranslator()
  const { template } = tournament
  const slots = useLiveSlots(tournament, 'revision')

  const entrants = useMemo(
    () => new Map(tournament.entrants.map((e) => [e.entrantId, e])),
    [tournament.entrants],
  )

  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, useRootLocale())
  const navigate = useNavigate()
  const bracket = tab === 'bracket'

  const tabs = [
    { id: 'bracket', to: base, label: t(keys.tournament.tabs.bracket) },
    {
      id: 'live',
      to: `${base}live/`,
      label: (
        <>
          {slots.some((s) => slotPhase(s) === 'live') ? (
            <span className="size-2 rounded-full bg-primary" aria-hidden />
          ) : null}
          {t(keys.tournament.tabs.live)}
        </>
      ),
    },
    { id: 'participants', to: `${base}participants/`, label: t(keys.tournament.tabs.standings) },
  ]

  const context: SlotCardContext = {
    gameKey: tournament.gameKey,
    entrants,
    onJump: (n) => {
      void navigate(`${base}#slot-${n}`)
    },
    participantUrl: (entrantId) => participantPath(base, entrantId),
  }

  return (
    <main
      // The sheet fills the viewport and handles its own gestures; the other tabs scroll the window.
      data-fixed-viewport={bracket ? '' : undefined}
      className={cn(
        'mx-auto flex w-full max-w-app flex-1 flex-col gap-4 px-4 pt-2 lg:max-w-[1440px] lg:px-8 lg:pb-4',
        bracket && 'min-h-0 gap-2 max-lg:px-0 max-lg:pt-0 lg:gap-4',
      )}
    >
      <TournamentHeader tournament={tournament} compact={bracket} />
      <SegmentedNavigation aria-label={t(keys.tournament.tabs.label)} className="hidden grid-cols-3 lg:grid">
        {tabs.map((item) => (
          <SegmentedNavigationLink
            key={item.id}
            active={tab === item.id}
            className="h-11 gap-2 px-5"
            render={<Link to={item.to} />}
          >
            {item.label}
          </SegmentedNavigationLink>
        ))}
      </SegmentedNavigation>
      {bracket ? (
        <BracketSheet template={template} slots={slots} context={context} round={round} />
      ) : tab === 'live' ? (
        <LiveTab tournament={tournament} slots={slots} context={context} />
      ) : (
        <StandingsTab tournament={tournament} entrants={entrants} base={base} />
      )}
      <div
        className={cn(
          'sticky bottom-0 z-20 -mx-4 mt-auto bg-background px-4 pt-4 pb-[env(safe-area-inset-bottom,0px)] lg:hidden',
          bracket && 'mx-0 pt-2',
        )}
      >
        <Menu.Root>
          <Menu.Trigger className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-muted-foreground bg-card px-4 font-semibold focus-visible:ring-2 focus-visible:ring-ring">
            {tabs.find((item) => item.id === tab)?.label}
            <svg
              aria-hidden
              className="ml-auto size-5"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="m4 13 6-6 6 6" />
            </svg>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="top" sideOffset={8} className="z-50 lg:hidden">
              <Menu.Popup
                aria-label={t(keys.tournament.tabs.label)}
                className="max-h-[var(--available-height)] w-[var(--anchor-width)] overflow-y-auto rounded-xl border border-border bg-card p-2 shadow-2xl outline-none"
              >
                {tabs.map((item) => (
                  <Menu.LinkItem
                    key={item.id}
                    closeOnClick
                    render={<Link to={item.to} />}
                    aria-current={item.id === tab ? 'page' : undefined}
                    className="flex min-h-12 items-center gap-2 rounded-lg px-3 font-medium outline-none aria-[current=page]:bg-secondary data-highlighted:bg-muted data-highlighted:inset-ring data-highlighted:inset-ring-ring"
                  >
                    {item.label}
                    {item.id === tab ? (
                      <span className="ml-auto" aria-hidden>
                        ✓
                      </span>
                    ) : null}
                  </Menu.LinkItem>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </main>
  )
}

/** On a phone the bracket keeps only the title, so the sheet gets the height. */
function TournamentHeader({ tournament, compact }: { tournament: PublicTournamentView; compact: boolean }) {
  const t = useTranslator()
  const count = tournament.entrants.length

  return (
    <header className={cn('flex flex-col gap-2', compact && 'max-lg:px-4')}>
      <h1
        className={cn(
          'text-[28px] leading-tight font-bold tracking-[-0.02em] text-balance lg:text-[32px]',
          compact && 'max-lg:truncate max-lg:text-xl max-lg:text-nowrap',
        )}
      >
        {tournament.title}
      </h1>
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-2 gap-y-1.5 text-muted-foreground',
          compact && 'max-lg:hidden',
        )}
      >
        <Badge variant={tournament.status === 'active' ? 'live' : 'neutral'}>
          {t(tournament.status === 'active' ? keys.tournament.status.active : keys.tournament.status.finished)}
        </Badge>
        <span>{tournament.gameTitle}</span>
        <span aria-hidden>·</span>
        <span className="font-semibold text-foreground tabular-nums">
          {formatLabel(tournament.bracketFormat)}
        </span>
        <span aria-hidden>·</span>
        <span>
          {t(tournament.entrantMode === 'pairs' ? keys.tournament.mode.pairs : keys.tournament.mode.singles)}
        </span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">
          {t(tournament.entrantMode === 'pairs' ? keys.tournament.pairCount : keys.tournament.playerCount, {
            count,
          })}
        </span>
      </div>
    </header>
  )
}

function LiveTab({
  tournament,
  slots,
  context,
}: {
  tournament: PublicTournamentView
  slots: ReadonlyArray<TournamentSlot>
  context: SlotCardContext
}) {
  const t = useTranslator()
  const live = slots.filter((s) => slotPhase(s) === 'live')
  const ready = tournament.readySlotNumbers.map((n) => slots[n - 1])

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.live.onTables)}</h2>
        {live.length ? (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {live.map((slot) => (
              <SlotCard key={slot.slotNumber} slot={slot} context={context} />
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.live.noneLive)}</p>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.live.waiting)}</h2>
        {ready.length ? (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {ready.map((slot) => (
              <SlotCard key={slot.slotNumber} slot={slot} context={context} />
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.live.noneReady)}</p>
        )}
      </section>
    </div>
  )
}

function StandingsTab({
  tournament,
  entrants,
  base,
}: {
  tournament: PublicTournamentView
  entrants: ReadonlyMap<TournamentEntrantId, Entrant>
  base: string
}) {
  const t = useTranslator()
  const bySeed = [...tournament.entrants].sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0))
  const pairs = tournament.entrantMode === 'pairs'

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.standings.places)}</h2>
        {tournament.standings.length ? (
          <ol className="flex flex-col">
            {tournament.standings.map((s) => (
              <li key={s.entrantId} className="border-b border-divider first:border-t">
                <div className="grid min-h-12 grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2 py-2">
                  <span
                    className={cn('text-lg font-semibold tabular-nums', s.place.from === 1 && 'text-primary')}
                  >
                    {placeLabel(s.place)}
                  </span>
                  <Link
                    to={participantPath(base, s.entrantId)}
                    state={fromTournament}
                    className="w-fit rounded-sm break-words outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {entrants.get(s.entrantId)?.displayName}
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.standings.noPlaces)}</p>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.standings.entrants)}</h2>
        <ol className="flex flex-col">
          {bySeed.map((e) => (
            <li key={e.entrantId} className="border-b border-divider first:border-t">
              <div className="grid min-h-12 grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-2 py-2">
                <span className="text-muted-foreground tabular-nums">{e.seed ?? '—'}</span>
                <span className="flex min-w-0 flex-col">
                  <Link
                    to={participantPath(base, e.entrantId)}
                    state={fromTournament}
                    className="w-fit rounded-sm font-medium break-words outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {e.displayName}
                  </Link>
                  {pairs ? (
                    <span className="break-words text-muted-foreground">{e.memberNames.join(' · ')}</span>
                  ) : null}
                </span>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
