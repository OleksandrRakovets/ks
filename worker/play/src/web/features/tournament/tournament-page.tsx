import type { TournamentView } from '@ks/application'
import type { TournamentEntrantId } from '@ks/core'
import { keys } from '@ks/i18n'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, ToggleGroup, ToggleGroupItem } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { BracketTree } from '@/features/tournament/bracket-tree'
import { useLiveSlots } from '@/features/tournament/live-scores'
import {
  currentRoundKey,
  entrantPath,
  type EntrantPath,
  formatLabel,
  placeLabel,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { type Entrant, SlotCard, type SlotCardContext } from '@/features/tournament/slot-card'

type Tab = 'bracket' | 'live' | 'standings'

type Section = TournamentSlot['section']

export function TournamentPage({ tournament }: { tournament: TournamentView }) {
  const { t } = useTranslation()
  const slots = useLiveSlots(tournament.slots, tournament.status === 'active')
  const { template } = tournament
  const [tab, setTab] = useState<Tab>('bracket')
  const [view, setView] = useState<'tree' | 'rounds'>('tree')

  const [roundKey, setRoundKey] = useState(() => currentRoundKey(template, tournament.slots))
  const [showByes, setShowByes] = useState(false)
  const [pathEntrant, setPathEntrant] = useState<TournamentEntrantId | null>(null)
  const [flash, setFlash] = useState<{ slotNumber: number; at: number } | null>(null)

  const entrants = useMemo(
    () => new Map(tournament.entrants.map((e) => [e.entrantId, e] as const)),
    [tournament.entrants],
  )

  const path = useMemo(
    () => (pathEntrant ? entrantPath(slots, tournament.standings, pathEntrant) : null),
    [pathEntrant, slots, tournament.standings],
  )

  const round = template.rounds.find((r) => r.roundKey === roundKey) ?? template.rounds[0]
  const section: Section = round.section

  function jump(slotNumber: number) {
    const slot = slots[slotNumber - 1]
    setTab('bracket')
    setRoundKey(slot.roundKey)

    if (slot.status === 'bye') setShowByes(true)
    setFlash({ slotNumber, at: Date.now() })
  }

  useEffect(() => {
    if (!flash) return undefined

    const target = [`slot-tree-${flash.slotNumber}`, `slot-list-${flash.slotNumber}`]
      .map((id) => document.getElementById(id))
      .find((el) => el !== null && el.offsetParent !== null)

    target?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
    const timer = window.setTimeout(() => setFlash(null), 1600)

    return () => window.clearTimeout(timer)
  }, [flash])

  function pickEntrant(entrantId: TournamentEntrantId | null) {
    setPathEntrant((current) => (current === entrantId ? null : entrantId))
  }

  const context: SlotCardContext = {
    gameKey: tournament.gameKey,
    entrants,
    path: path?.slotNumbers ?? null,
    pathEntrant,
    flashSlot: flash?.slotNumber ?? null,
    onPickEntrant: pickEntrant,
    onJump: jump,
  }

  const liveCount = slots.filter((s) => slotPhase(s) === 'live').length

  return (
    <main className="mx-auto flex w-full max-w-app flex-1 flex-col gap-4 px-4 pt-2 pb-10 lg:max-w-[1440px] lg:px-8">
      <TournamentHeader tournament={tournament} />

      <ToggleGroup
        value={[tab]}
        onValueChange={(values) => {
          const next = values[0]

          if (next === 'bracket' || next === 'live' || next === 'standings') setTab(next)
        }}
        aria-label={t(keys.tournament.tabs.label)}
        className="sticky top-[60px] z-30 grid w-full grid-cols-3 lg:static lg:w-fit"
      >
        <ToggleGroupItem value="bracket">{t(keys.tournament.tabs.bracket)}</ToggleGroupItem>
        <ToggleGroupItem value="live" className="gap-2">
          {liveCount > 0 ? <span className="size-2 rounded-full bg-primary" aria-hidden /> : null}
          {t(keys.tournament.tabs.live)}
        </ToggleGroupItem>
        <ToggleGroupItem value="standings">{t(keys.tournament.tabs.standings)}</ToggleGroupItem>
      </ToggleGroup>

      {tab === 'bracket' ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <PathPicker tournament={tournament} value={pathEntrant} onChange={(id) => setPathEntrant(id)} />
            <ToggleGroup
              value={[view]}
              onValueChange={(values) => {
                if (values[0] === 'tree' || values[0] === 'rounds') setView(values[0])
              }}
              aria-label={t(keys.tournament.views.label)}
              className="ml-auto max-lg:hidden"
            >
              <ToggleGroupItem value="tree">{t(keys.tournament.views.tree)}</ToggleGroupItem>
              <ToggleGroupItem value="rounds">{t(keys.tournament.views.rounds)}</ToggleGroupItem>
            </ToggleGroup>
          </div>

          {path && pathEntrant ? (
            <PathSummary
              entrant={entrants.get(pathEntrant)}
              path={path}
              onJump={jump}
              onClear={() => setPathEntrant(null)}
            />
          ) : null}

          <div className={cn(view === 'tree' && 'lg:hidden')}>
            <RoundsView
              template={template}
              slots={slots}
              section={section}
              roundKey={round.roundKey}
              onRound={setRoundKey}
              showByes={showByes}
              onShowByes={setShowByes}
              path={path}
              context={context}
            />
          </div>
          {view === 'tree' ? (
            <div className="max-lg:hidden">
              <BracketTree template={template} slots={slots} context={context} />
            </div>
          ) : null}
        </>
      ) : null}

      {tab === 'live' ? <LiveTab tournament={tournament} slots={slots} context={context} /> : null}

      {tab === 'standings' ? (
        <StandingsTab
          tournament={tournament}
          entrants={entrants}
          onPick={(id) => {
            setPathEntrant(id)
            setTab('bracket')
            const next = entrantPath(slots, tournament.standings, id)
            const focus = next.current?.slotNumber ?? next.steps.at(-1)?.slotNumber

            if (focus !== undefined) setRoundKey(slots[focus - 1].roundKey)
          }}
        />
      ) : null}
    </main>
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

function PathPicker({
  tournament,
  value,
  onChange,
}: {
  tournament: TournamentView
  value: TournamentEntrantId | null
  onChange: (id: TournamentEntrantId | null) => void
}) {
  const { t } = useTranslation()

  const label = t(
    tournament.entrantMode === 'pairs' ? keys.tournament.path.pickPairs : keys.tournament.path.pickPlayers,
  )

  const sorted = [...tournament.entrants].sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0))

  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 lg:flex-none">
      <span className="shrink-0 font-medium">{label}</span>
      <select
        value={value ?? ''}
        onChange={(event) => {
          const entrant = tournament.entrants.find((e) => e.entrantId === event.target.value)
          onChange(entrant?.entrantId ?? null)
        }}
        className="h-10 min-w-0 flex-1 rounded-md border border-input bg-field px-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/20 lg:w-72"
      >
        <option value="">{t(keys.tournament.path.nobody)}</option>
        {sorted.map((e) => (
          <option key={e.entrantId} value={e.entrantId}>
            {e.seed === null ? '' : `${e.seed}. `}
            {e.displayName}
          </option>
        ))}
      </select>
    </label>
  )
}

function PathSummary({
  entrant,
  path,
  onJump,
  onClear,
}: {
  entrant: Entrant | undefined
  path: EntrantPath
  onJump: (slotNumber: number) => void
  onClear: () => void
}) {
  const { t } = useTranslation()

  const status = path.place
    ? path.place.from === 1
      ? t(keys.tournament.path.champion)
      : t(keys.tournament.path.finishedPlace, { place: placeLabel(path.place) })
    : path.current
      ? t(
          path.current.kind === 'live'
            ? keys.tournament.path.playingNow
            : path.current.kind === 'ready'
              ? keys.tournament.path.nextMatch
              : keys.tournament.path.waitingFor,
          { slot: path.current.slotNumber },
        )
      : null

  return (
    <section
      aria-live="polite"
      className="sticky top-[112px] z-20 flex flex-col gap-2 rounded-xl border border-info/40 bg-background/95 px-3.5 py-3 backdrop-blur lg:top-[68px]"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-words text-info">{entrant?.displayName}</p>
          {status === null ? null : path.current ? (
            <button
              type="button"
              onClick={() => onJump(path.current!.slotNumber)}
              className={cn(
                'rounded-sm text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40',
                path.current.kind === 'live' && 'text-primary',
              )}
            >
              {status}
            </button>
          ) : (
            <p className="font-medium">{status}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClear}
          className="min-h-10 shrink-0 rounded-md bg-secondary px-3 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {t(keys.tournament.path.clear)}
        </button>
      </div>
      {path.steps.length ? (
        <ol className="flex flex-wrap gap-1.5">
          {path.steps.map((step) => (
            <li key={step.slotNumber}>
              <button
                type="button"
                onClick={() => onJump(step.slotNumber)}
                aria-label={`${step.roundKey} #${step.slotNumber}: ${t(step.won ? keys.tournament.path.won : keys.tournament.path.lost)}`}
                className={cn(
                  'min-h-8 rounded-md px-2 text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                  step.won ? 'bg-primary/15 text-primary' : 'bg-destructive-dim text-destructive',
                )}
              >
                {step.roundKey} {step.won ? '✓' : '✗'}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

function RoundsView({
  template,
  slots,
  section,
  roundKey,
  onRound,
  showByes,
  onShowByes,
  path,
  context,
}: {
  template: TournamentView['template']
  slots: readonly TournamentSlot[]
  section: Section
  roundKey: TournamentSlot['roundKey']
  onRound: (roundKey: TournamentSlot['roundKey']) => void
  showByes: boolean
  onShowByes: (show: boolean) => void
  path: EntrantPath | null
  context: SlotCardContext
}) {
  const { t } = useTranslation()
  const double = template.elimination === 'double'

  const sections = (['upper', 'lower', 'playoff'] as const).filter((s) =>
    template.rounds.some((r) => r.section === s),
  )

  const rounds = template.rounds.filter((r) => !double || r.section === section)
  const round = template.rounds.find((r) => r.roundKey === roundKey)!
  const roundSlots = round.slotNumbers.map((n) => slots[n - 1])
  const byes = roundSlots.filter((s) => s.status === 'bye')
  const hidden = !showByes && byes.length > 0

  const visible = hidden
    ? roundSlots.filter((s) => s.status !== 'bye' || context.path?.has(s.slotNumber) === true)
    : roundSlots

  const hiddenCount = roundSlots.length - visible.length

  const byeToggle =
    hiddenCount > 0
      ? t(keys.tournament.showByes, { count: hiddenCount })
      : showByes && byes.length > 0
        ? t(keys.tournament.hideByes)
        : null

  return (
    <div className="flex flex-col gap-3">
      {double ? (
        <ToggleGroup
          value={[section]}
          onValueChange={(values) => {
            const next = template.rounds.find((r) => r.section === values[0])

            if (next) onRound(next.roundKey)
          }}
          aria-label={t(keys.tournament.sections.label)}
          className="grid w-full grid-cols-3 lg:w-fit"
        >
          {sections.map((s) => (
            <ToggleGroupItem key={s} value={s}>
              {t(keys.tournament.sections[s])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}

      <nav aria-label={t(keys.tournament.roundsLabel)} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {rounds.map((r) => {
          const rs = r.slotNumbers.map((n) => slots[n - 1])
          const live = rs.some((s) => slotPhase(s) === 'live')
          const played = rs.filter((s) => s.status !== 'bye').length
          const onPath = path !== null && r.slotNumbers.some((n) => path.slotNumbers.has(n))

          return (
            <button
              key={r.roundKey}
              type="button"
              aria-pressed={r.roundKey === roundKey}
              onClick={() => onRound(r.roundKey)}
              className={cn(
                'flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                r.roundKey === roundKey
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-foreground hover:bg-muted',
                onPath && r.roundKey !== roundKey && 'border-info',
              )}
            >
              {live ? (
                <span className="size-2 rounded-full bg-primary" aria-label={t(keys.tournament.liveInRound)} />
              ) : null}
              {r.roundKey}
              <span
                className={cn(
                  'font-normal tabular-nums',
                  r.roundKey === roundKey ? 'opacity-70' : 'text-muted-foreground',
                )}
              >
                {played}
              </span>
            </button>
          )
        })}
      </nav>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
        {visible.map((slot) => (
          <SlotCard key={slot.slotNumber} slot={slot} context={context} variant="list" />
        ))}
      </div>

      {byeToggle === null ? null : (
        <button
          type="button"
          onClick={() => onShowByes(!showByes)}
          className="min-h-11 w-fit rounded-md px-1 text-muted-foreground underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {byeToggle}
        </button>
      )}
    </div>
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
  onPick,
}: {
  tournament: TournamentView
  entrants: ReadonlyMap<TournamentEntrantId, Entrant>
  onPick: (entrantId: TournamentEntrantId) => void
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
                <button
                  type="button"
                  onClick={() => onPick(s.entrantId)}
                  className="grid min-h-12 w-full grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <span
                    className={cn('text-lg font-semibold tabular-nums', s.place.from === 1 && 'text-primary')}
                  >
                    {placeLabel(s.place)}
                  </span>
                  <span className="break-words">{entrants.get(s.entrantId)?.displayName}</span>
                </button>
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
              <button
                type="button"
                onClick={() => onPick(e.entrantId)}
                className="grid min-h-12 w-full grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <span className="text-muted-foreground tabular-nums">{e.seed ?? '—'}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium break-words">{e.displayName}</span>
                  {pairs && e.displayName !== e.memberNames.join(' / ') ? (
                    <span className="break-words text-muted-foreground">{e.memberNames.join(' · ')}</span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
