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
  onJump: (slotNumber: number) => void
}>

/**
 * One bracket slot. State reads from the card itself: a table badge while live, bold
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

  const matchLabel = (
    <>
      <span
        className={cn(
          'shrink-0 font-semibold text-foreground tabular-nums',
          link !== null && 'underline underline-offset-4',
        )}
      >
        #{slot.slotNumber}
      </span>
      {/* The table only matters while the match is being played. */}
      {phase === 'live' && slot.tableLabel !== null ? (
        <span
          title={t(keys.tournament.table, { table: slot.tableLabel })}
          className="min-w-0 truncate rounded-md bg-primary/15 px-[0.375em] font-semibold text-primary"
        >
          {t(keys.tournament.table, { table: slot.tableLabel })}
        </span>
      ) : null}
    </>
  )

  return (
    <article
      id={`slot-${variant}-${slot.slotNumber}`}
      aria-label={`#${slot.slotNumber} ${t(keys.tournament.rounds[slot.roundKey])}`}
      style={tree ? { width: TREE_CARD_WIDTH, height: TREE_CARD_HEIGHT } : undefined}
      className={cn(
        'flex scroll-mt-32 flex-col rounded-[0.75em] border border-border bg-card',
        tree ? 'justify-center px-2 text-xs leading-[18px]' : 'gap-1.5 px-3.5 py-2.5 text-base leading-6',
        phase === 'bye' && 'bg-transparent',
      )}
    >
      <header className="flex h-6 shrink-0 items-center gap-[0.5em] text-muted-foreground">
        {link !== null ? (
          <Link
            className="flex h-6 min-w-0 items-center gap-[0.5em] rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            to={matchUrl(context.gameKey, link, locale)}
          >
            {matchLabel}
          </Link>
        ) : (
          matchLabel
        )}
        <span className="sr-only">{t(keys.tournament.slotStatus[phase])}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {chips.map(({ to, loser }) => (
            <DestinationChip key={loser ? 'loser' : 'winner'} to={to} loser={loser} onJump={context.onJump} />
          ))}
        </span>
      </header>

      {/* Three 24px rows keep tree controls clickable without overlapping adjacent targets. */}
      <div
        className={cn(
          'grid grid-cols-[1.25em_minmax(0,1fr)_auto] items-baseline gap-x-[0.375em]',
          tree ? 'grid-rows-[24px_24px] [&>span]:mt-0.5' : 'grid-rows-[auto_auto] gap-y-1',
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

      {!tree && slot.resultSource === 'manual' ? <ManualResult slot={slot} /> : null}
    </article>
  )
}

/** Header, two one-line sides, padding and border; every tree card has it, so connectors meet card centres. */
export const TREE_CARD_HEIGHT = 75

/** Five columns share 1376px of content after four 25.5px connector gutters. */
export const TREE_CARD_WIDTH = 254.8

function ManualResult({ slot }: { slot: TournamentSlot }) {
  const { t } = useTranslation()

  return (
    <div className="text-muted-foreground">
      {slot.manualFrames !== null && slot.manualFrames.length > 0 ? (
        <details className="group">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <span className="transition-transform group-open:rotate-90" aria-hidden>
              ›
            </span>
            {t(keys.tournament.frameDetails)}
          </summary>
          <p className="text-foreground tabular-nums">
            {slot.manualFrames.map((frame) => `${frame.A}:${frame.B}`).join(' · ')}
          </p>
        </details>
      ) : null}
      <p>{t(keys.tournament.manualCaption)}</p>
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
        className="rounded-md bg-muted px-[0.375em] tabular-nums"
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
      className="group h-6 rounded-md font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className={cn(
          'block rounded-md px-[0.375em]',
          loser
            ? 'bg-info-dim text-info group-hover:bg-info/20'
            : 'bg-secondary text-foreground group-hover:bg-muted',
        )}
      >
        {arrow} #{to.slot}
      </span>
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
          <span className="truncate text-muted-foreground italic">{t(keys.tournament.byeSide)}</span>
        ) : (
          <button
            type="button"
            onClick={() => context.onJump(side.fromSlot)}
            className="h-6 w-fit max-w-full truncate rounded-sm text-left text-muted-foreground underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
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

  return (
    <>
      <span
        className="text-right text-[0.875em] text-muted-foreground tabular-nums"
        aria-label={t(keys.tournament.seed, { seed: side.seed })}
      >
        {side.seed}
      </span>
      <span
        title={entrant?.displayName}
        className={cn(
          'min-w-0 truncate',
          won && 'font-bold text-[var(--bone)]',
          lost && 'text-muted-foreground',
        )}
      >
        {entrant?.displayName}
      </span>
      <span className="flex items-baseline justify-end gap-[0.5em] tabular-nums">
        {frame === undefined ? null : <span className="text-[1.0625em] text-amber">{frame}</span>}
        {score === undefined ? null : (
          <span
            className={cn(
              'text-[1.25em] font-semibold',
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
