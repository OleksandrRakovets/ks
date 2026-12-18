import { Menu } from '@base-ui/react/menu'
import type { TournamentView } from '@ks/application'
import type { TournamentEntrantId } from '@ks/core'
import { keys } from '@ks/i18n'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'

import { Badge, SegmentedNavigation, SegmentedNavigationLink } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { BracketTree } from '@/features/tournament/bracket-tree'
import { useLiveSlots } from '@/features/tournament/live-scores'
import {
  currentRound,
  formatLabel,
  placeLabel,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { type Entrant, SlotCard, type SlotCardContext } from '@/features/tournament/slot-card'
import { localizedPath } from '@/i18n'
import { useRootLocale } from '@/root'

type Round = TournamentView['template']['rounds'][number]

export function TournamentPage({
  tournament,
  tab,
  round,
}: {
  tournament: TournamentView
  tab: 'bracket' | 'live' | 'participants'
  round: Round | null
}) {
  const { t } = useTranslation()
  const { template } = tournament
  const slots = useLiveSlots(tournament.slots, tournament.status === 'active')

  const entrants = useMemo(
    () => new Map(tournament.entrants.map((e) => [e.entrantId, e])),
    [tournament.entrants],
  )

  const base = localizedPath(`/tournaments/${tournament.tournamentId}/`, useRootLocale())
  const navigate = useNavigate()
  const location = useLocation()
  const selected = round ?? currentRound(template, slots)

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
      void navigate(`${base}round/${slots[n - 1].roundKey}/#slot-${n}`, { preventScrollReset: true })
    },
  }

  useEffect(() => {
    const number = /^#slot-(\d+)$/.exec(location.hash)?.[1]

    if (number === undefined) return undefined

    const target = ['tree', 'list']
      .map((view) => document.getElementById(`slot-${view}-${number}`))
      .find((el) => el !== null && el.offsetParent !== null)

    target?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })

    const flash = target?.animate(
      [{ boxShadow: 'inset 0 0 0 3px var(--a-amber)' }, { boxShadow: 'none' }],
      1600,
    )

    // A lingering hash re-anchors the viewport on live score updates, so drop it once the flash ends.
    const clearHash = () => {
      if (window.location.hash === location.hash)
        void navigate(
          { pathname: location.pathname, search: location.search },
          { replace: true, preventScrollReset: true },
        )
    }

    if (flash) flash.finished.then(clearHash, () => undefined)
    else clearHash()

    return () => flash?.cancel()
  }, [location, navigate])

  return (
    <main className="mx-auto flex w-full max-w-app flex-1 flex-col gap-4 px-4 pt-2 lg:max-w-[1440px] lg:px-8 lg:pb-4">
      <TournamentHeader tournament={tournament} />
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
      {tab === 'bracket' ? (
        <>
          <div className="max-lg:hidden">
            <BracketTree template={template} slots={slots} context={context} />
          </div>
          <RoundNavigation rounds={template.rounds} selected={selected} slots={slots} base={base} />
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:hidden">
            {selected.slotNumbers.map((n) => (
              <SlotCard key={n} slot={slots[n - 1]} context={context} variant="list" />
            ))}
          </div>
        </>
      ) : tab === 'live' ? (
        <LiveTab tournament={tournament} slots={slots} context={context} />
      ) : (
        <StandingsTab tournament={tournament} entrants={entrants} />
      )}
      <div className="sticky bottom-0 z-20 -mx-4 mt-auto bg-background px-4 pt-4 pb-[env(safe-area-inset-bottom,0px)] lg:hidden">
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

function RoundNavigation({
  rounds,
  selected,
  slots,
  base,
}: {
  rounds: readonly Round[]
  selected: Round
  slots: readonly TournamentSlot[]
  base: string
}) {
  const { t } = useTranslation()

  const firstRounds = (['upper', 'lower', 'playoff'] as const).flatMap((section) =>
    rounds.filter((r) => r.section === section).slice(0, 1),
  )

  return (
    <div className="flex flex-col gap-3 lg:hidden">
      {firstRounds.length > 1 ? (
        <SegmentedNavigation
          aria-label={t(keys.tournament.sections.label)}
          className="grid w-full grid-cols-3"
        >
          {firstRounds.map((r) => (
            <SegmentedNavigationLink
              key={r.section}
              active={selected.section === r.section}
              render={<Link to={`${base}round/${r.roundKey}/`} />}
              className="h-11 px-1"
            >
              {t(keys.tournament.sections[r.section])}
            </SegmentedNavigationLink>
          ))}
        </SegmentedNavigation>
      ) : null}
      <nav aria-label={t(keys.tournament.roundsLabel)} className="flex flex-wrap gap-2">
        {rounds
          .filter((r) => r.section === selected.section)
          .map((r) => (
            <Link
              key={r.roundKey}
              to={`${base}round/${r.roundKey}/`}
              aria-current={selected.roundKey === r.roundKey ? 'page' : undefined}
              className="flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-foreground aria-[current=page]:bg-foreground aria-[current=page]:text-background"
            >
              {r.slotNumbers.some((n) => slotPhase(slots[n - 1]) === 'live') ? (
                <span className="size-2 rounded-full bg-primary">
                  <span className="sr-only">{t(keys.tournament.liveInRound)}</span>
                </span>
              ) : null}
              {t(keys.tournament.rounds[r.roundKey])}
            </Link>
          ))}
      </nav>
    </div>
  )
}

function TournamentHeader({ tournament }: { tournament: TournamentView }) {
  const { t } = useTranslation()
  const count = tournament.entrants.length

  return (
    <header className="flex flex-col gap-2">
      <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em] text-balance lg:text-[32px]">
        {tournament.title}
      </h1>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-muted-foreground">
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
  tournament: TournamentView
  slots: readonly TournamentSlot[]
  context: SlotCardContext
}) {
  const { t } = useTranslation()
  const live = slots.filter((s) => slotPhase(s) === 'live')
  const ready = tournament.dispatchQueue.map((q) => slots[q.slotNumber - 1])

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t(keys.tournament.live.onTables)}</h2>
        {live.length ? (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {live.map((slot) => (
              <SlotCard key={slot.slotNumber} slot={slot} context={context} variant="list" />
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
              <SlotCard key={slot.slotNumber} slot={slot} context={context} variant="list" />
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
}: {
  tournament: TournamentView
  entrants: ReadonlyMap<TournamentEntrantId, Entrant>
}) {
  const { t } = useTranslation()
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
                  <span className="break-words">{entrants.get(s.entrantId)?.displayName}</span>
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
                  <span className="font-medium break-words">{e.displayName}</span>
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
