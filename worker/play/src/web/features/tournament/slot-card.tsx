import type { TournamentView } from '@ks/application'
import type { Seat, TournamentEntrantId } from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import { presentMatchCard } from '@/features/sparring/matches/match-card-presentation'
import { matchUrl } from '@/features/sparring/urls'
import { placeLabel, type SlotPhase, slotPhase, type TournamentSlot } from '@/features/tournament/presentation'
import { useRootLocale } from '@/root'

export type Entrant = TournamentView['entrants'][number]

export type SlotCardContext = Readonly<{
  gameKey: GameKey
  entrants: ReadonlyMap<TournamentEntrantId, Entrant>
  path: ReadonlySet<number> | null
  pathEntrant: TournamentEntrantId | null
  flashSlot: number | null
  onPickEntrant: (entrantId: TournamentEntrantId) => void
  onJump: (slotNumber: number) => void
}>

/**
 * One bracket slot. State reads from the card itself: a pulsing dot and table badge while live, bold
 * and muted scores when finished, source hints while waiting; the phase word is only for screen
 * readers. Names take one line and truncate, with the full label in `title`. The list variant shows
 * every route; the tree variant has the fixed `TREE_CARD_WIDTH` and `TREE_CARD_HEIGHT` and shows only routes that leave its
 * band, because connector lines already draw the rest.
 */
export function SlotCard({
  slot,
  context,
  variant,
  crossBand,
}: {
  slot: TournamentSlot
  context: SlotCardContext
  variant: 'list' | 'tree'
  crossBand?: (slotNumber: number) => boolean
}) {
  const { t } = useTranslation()
  const phase = slotPhase(slot)
  const locale = useRootLocale()
  const tree = variant === 'tree'
  const dimmed = context.path !== null && !context.path.has(slot.slotNumber)

  const scores = scoreFor(slot, phase, context.gameKey)

  const link =
    slot.liveMatchId !== null && (phase === 'live' || slot.resultSource === 'live') ? slot.liveMatchId : null

  const chips = [
    { to: slot.winnerTo, loser: false },
    { to: slot.loserTo, loser: true },
  ].filter(({ to, loser }) => {
    if (phase === 'bye' && loser) return false

    if (!tree) return true

    return to.kind === 'slot' ? (crossBand?.(to.slot) ?? false) : loser
  })

  const number = <span className="font-semibold text-foreground tabular-nums">#{slot.slotNumber}</span>

  return (
    <article
      id={`slot-${variant}-${slot.slotNumber}`}
      aria-label={`#${slot.slotNumber} ${slot.roundKey}`}
      style={tree ? { width: TREE_CARD_WIDTH, height: TREE_CARD_HEIGHT } : undefined}
      className={cn(
        'scroll-mt-32 rounded-xl border bg-card transition-[opacity,box-shadow] duration-300',
        tree ? 'flex flex-col gap-1 px-2.5 py-2' : 'flex flex-col gap-1.5 px-3.5 py-2.5',
        phase === 'live' ? 'border-primary/50' : 'border-border',
        phase === 'bye' && 'bg-transparent',
        dimmed && 'opacity-35',
        context.path?.has(slot.slotNumber) === true && 'ring-2 ring-info',
        context.flashSlot === slot.slotNumber && 'ring-4 ring-amber',
      )}
    >
      <header className="flex h-6 shrink-0 items-center gap-2 text-base leading-6 text-muted-foreground">
        {tree && link !== null ? (
          <Link className="underline underline-offset-4" to={matchUrl(context.gameKey, link, locale)}>
            {number}
          </Link>
        ) : (
          number
        )}
        <span className="sr-only">{t(keys.tournament.slotStatus[phase])}</span>
        {phase === 'live' ? (
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden />
        ) : null}
        {phase === 'live' && slot.tableLabel !== null ? (
          <span
            title={t(keys.tournament.table, { table: slot.tableLabel })}
            className="min-w-0 truncate rounded-md bg-primary/15 px-1.5 font-semibold text-primary"
          >
            {tree ? slot.tableLabel : t(keys.tournament.table, { table: slot.tableLabel })}
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {chips.map(({ to, loser }) => (
            <DestinationChip key={loser ? 'loser' : 'winner'} to={to} loser={loser} onJump={context.onJump} />
          ))}
        </span>
      </header>

      {/* In the tree, any height the rows do not need sits between the two sides. */}
      <div
        className={cn(
          'grid grid-cols-[1.25rem_minmax(0,1fr)_auto] grid-rows-[auto_auto] items-center gap-x-1.5',
          tree ? 'min-h-0 flex-1 content-between' : 'gap-y-1',
        )}
      >
        {(['A', 'B'] as const).map((seat) => (
          <SideRow
            key={seat}
            slot={slot}
            seat={seat}
            phase={phase}
            score={scores?.score[seat]}
            frame={scores?.frame?.[seat]}
            context={context}
          />
        ))}
      </div>

      {tree ? null : <SlotFooter slot={slot} link={link} gameKey={context.gameKey} />}
    </article>
  )
}

/** Header, two one-line sides, padding and border; every tree card has it, so connectors meet card centres. */
export const TREE_CARD_HEIGHT = 100

/** Five columns (16-4, 16-8) fit a 1440px window beside the page padding and connector gutters. */
export const TREE_CARD_WIDTH = 244

function SlotFooter({
  slot,
  link,
  gameKey,
}: {
  slot: TournamentSlot
  link: TournamentSlot['liveMatchId']
  gameKey: GameKey
}) {
  const { t } = useTranslation()
  const locale = useRootLocale()
  const live = slotPhase(slot) === 'live'

  if (link === null && slot.resultSource !== 'manual') return null

  return (
    <div className="flex flex-col gap-1">
      {link === null ? null : (
        <Link
          to={matchUrl(gameKey, link, locale)}
          className={cn(
            'inline-flex min-h-10 w-fit items-center gap-2 rounded-md px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            live ? 'bg-action text-action-foreground hover:bg-action-hover' : 'bg-secondary hover:bg-muted',
          )}
        >
          {t(live ? keys.tournament.watch : keys.tournament.result)}
          <span aria-hidden>→</span>
        </Link>
      )}
      {slot.resultSource === 'manual' ? (
        slot.manualFrames !== null && slot.manualFrames.length > 0 ? (
          <details className="group text-muted-foreground">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
              <span className="transition-transform group-open:rotate-90" aria-hidden>
                ›
              </span>
              {t(keys.tournament.frameDetails)}
            </summary>
            <p className="text-foreground tabular-nums">
              {slot.manualFrames.map((frame) => `${frame.A}:${frame.B}`).join(' · ')}
            </p>
            <p>{t(keys.tournament.manualCaption)}</p>
          </details>
        ) : (
          <p className="text-muted-foreground">{t(keys.tournament.manualCaption)}</p>
        )
      ) : null}
    </div>
  )
}

function DestinationChip({
  to,
  loser,
  onJump,
}: {
  to: TournamentSlot['winnerTo']
  loser: boolean
  onJump: (slotNumber: number) => void
}) {
  const { t } = useTranslation()
  const arrow = loser ? '↓' : '→'

  if (to.kind === 'place') {
    const place = placeLabel(to.place)

    return (
      <span
        title={t(loser ? keys.tournament.destination.loserPlace : keys.tournament.destination.winnerPlace, {
          place,
        })}
        className="h-6 rounded-md bg-muted px-1.5 text-base leading-6 tabular-nums"
      >
        {loser ? `${arrow} ${place}` : `🏆 ${place}`}
      </span>
    )
  }

  const label = t(loser ? keys.tournament.destination.loser : keys.tournament.destination.winner, {
    slot: to.slot,
  })

  return (
    <button
      type="button"
      onClick={() => onJump(to.slot)}
      aria-label={label}
      title={label}
      className={cn(
        'h-6 rounded-md px-1.5 text-base leading-6 font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        loser ? 'bg-info-dim text-info hover:bg-info/20' : 'bg-secondary text-foreground hover:bg-muted',
      )}
    >
      {arrow} #{to.slot}
    </button>
  )
}

function SideRow({
  slot,
  seat,
  phase,
  score,
  frame,
  context,
}: {
  slot: TournamentSlot
  seat: Seat
  phase: SlotPhase
  score: number | undefined
  frame: number | undefined
  context: SlotCardContext
}) {
  const { t } = useTranslation()
  const side = slot.sides[seat]
  const decided = slot.winnerSide !== null && phase === 'completed'
  const won = decided && slot.winnerSide === seat
  const lost = decided && slot.winnerSide !== seat

  if (side.kind !== 'entrant')
    return (
      <>
        <span />
        {side.kind === 'bye' ? (
          <span className="truncate leading-6 text-muted-foreground italic">{t(keys.tournament.byeSide)}</span>
        ) : (
          <button
            type="button"
            onClick={() => context.onJump(side.fromSlot)}
            className="w-fit max-w-full truncate rounded-sm text-left leading-6 text-muted-foreground underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {t(side.outcome === 'winner' ? keys.tournament.source.winner : keys.tournament.source.loser, {
              slot: side.fromSlot,
            })}
          </button>
        )}
        <span />
      </>
    )

  const entrant = context.entrants.get(side.entrantId)
  const onPath = context.pathEntrant === side.entrantId

  return (
    <>
      <span
        className="text-right text-sm leading-6 text-muted-foreground tabular-nums"
        aria-label={t(keys.tournament.seed, { seed: side.seed })}
      >
        {side.seed}
      </span>
      <button
        type="button"
        onClick={() => context.onPickEntrant(side.entrantId)}
        aria-pressed={onPath}
        title={entrant?.displayName}
        className={cn(
          'min-w-0 truncate rounded-sm text-left text-base leading-6 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40',
          won && 'font-bold text-[var(--bone)]',
          lost && 'text-muted-foreground',
          onPath && 'text-info',
        )}
      >
        {entrant?.displayName}
      </button>
      <span className="flex items-baseline justify-end gap-2 leading-6 tabular-nums">
        {frame === undefined ? null : <span className="text-[17px] text-amber">{frame}</span>}
        {score === undefined ? null : (
          <span
            className={cn(
              'text-xl leading-6 font-semibold',
              lost ? 'text-muted-foreground' : 'text-[var(--bone)]',
            )}
          >
            {score}
          </span>
        )}
      </span>
    </>
  )
}

function scoreFor(slot: TournamentSlot, phase: SlotPhase, gameKey: GameKey) {
  if (phase === 'live' && slot.liveScore) {
    const card = presentMatchCard({
      gameKey,
      status: 'active',
      score: slot.liveScore,
      hasCustomFrameTarget: false,
    })

    return { score: card.score, frame: card.activeFrameScore }
  }

  return slot.framesWonBySeat && phase === 'completed' ? { score: slot.framesWonBySeat, frame: null } : null
}
