import type { PublicTournamentView } from '@ks/application'
import type { Seat, TournamentEntrantId } from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'
import type { CSSProperties } from 'react'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import { presentMatchCard } from '@/features/sparring/matches/match-card-presentation'
import { matchUrl } from '@/features/sparring/urls'
import {
  fromTournament,
  placeLabel,
  SHEET,
  type SlotPhase,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { useRootLocale, useTranslator } from '@/root'

export type Entrant = PublicTournamentView['entrants'][number]

export type SlotCardContext = Readonly<{
  gameKey: GameKey
  entrants: ReadonlyMap<TournamentEntrantId, Entrant>
  onJump: (slotNumber: number) => void
  /** The entrant's own page in this tournament. */
  participantUrl: (entrantId: TournamentEntrantId) => string
}>

/**
 * One bracket slot in a list. State reads from the card itself: a table badge while live, bold
 * and muted scores when finished, source hints while waiting; the phase word is only for screen
 * readers. Names take one line and truncate, with the full label in `title`.
 */
export function SlotCard({ slot, context }: { slot: TournamentSlot; context: SlotCardContext }) {
  const t = useTranslator()
  const phase = slotPhase(slot)
  const scores = scoreFor(slot, phase, context.gameKey)

  const chips = [
    { to: slot.winnerTo, loser: false },
    { to: slot.loserTo, loser: true },
  ].filter(({ loser }) => !(phase === 'bye' && loser))

  return (
    <article
      aria-label={`#${slot.slotNumber} ${t(keys.tournament.rounds[slot.roundKey])}`}
      className={cn(
        'flex flex-col gap-1.5 rounded-[0.75em] border border-border bg-card px-3.5 py-2.5 text-base leading-6',
        phase === 'bye' && 'bg-transparent',
      )}
    >
      <header className="flex h-6 shrink-0 items-center gap-[0.5em] text-muted-foreground">
        <MatchLabel slot={slot} phase={phase} />
        <span className="sr-only">{t(keys.tournament.slotStatus[phase])}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <MatchLink slot={slot} phase={phase} gameKey={context.gameKey} />
          {chips.map(({ to, loser }) => (
            <DestinationChip key={loser ? 'loser' : 'winner'} to={to} loser={loser} onJump={context.onJump} />
          ))}
        </span>
      </header>

      <div className="grid grid-cols-[1.25em_minmax(0,1fr)_auto] grid-rows-[auto_auto] items-baseline gap-x-[0.375em] gap-y-1">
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

      {slot.resultSource === 'manual' ? <ManualResult slot={slot} gameKey={context.gameKey} /> : null}
    </article>
  )
}

/**
 * One slot on the bracket sheet, at the sheet's fixed size so connectors meet card centres: a number
 * line, the card, and a line with the routes no connector draws. The sheet zooms, so its text may be
 * smaller than 16px.
 */
export function SheetCard({
  slot,
  context,
  drawn,
  style,
}: {
  slot: TournamentSlot
  context: SlotCardContext
  /** Whether a connector already shows the route to this slot. */
  drawn: (slotNumber: number) => boolean
  style: CSSProperties
}) {
  const t = useTranslator()
  const phase = slotPhase(slot)
  const scores = scoreFor(slot, phase, context.gameKey)

  const routes = [
    { to: slot.winnerTo, loser: false },
    { to: slot.loserTo, loser: true },
  ].filter(({ to }) => phase !== 'bye' && (to.kind === 'place' || !drawn(to.slot)))

  return (
    <article
      id={`slot-${slot.slotNumber}`}
      aria-label={`#${slot.slotNumber} ${t(keys.tournament.rounds[slot.roundKey])}`}
      style={{ ...style, width: SHEET.cardWidth }}
      className="absolute flex flex-col"
    >
      <header className="mb-0.5 flex h-[18px] items-center gap-1.5 text-[12px] leading-4 whitespace-nowrap text-muted-foreground">
        <MatchLabel slot={slot} phase={phase} />
        <span className="sr-only">{t(keys.tournament.slotStatus[phase])}</span>
        <MatchLink slot={slot} phase={phase} gameKey={context.gameKey} className="ml-auto" />
      </header>
      <div
        data-card
        className={cn(
          'grid h-[52px] grid-cols-[22px_minmax(0,1fr)_auto] grid-rows-[24px_24px] items-baseline gap-x-1 rounded-lg border border-border bg-card py-px pr-2 text-[14px] leading-5 [&>span]:mt-0.5',
          phase === 'live' && 'border-primary ring-1 ring-primary',
          phase === 'bye' && 'border-dashed bg-transparent',
          phase === 'waiting' && 'bg-card/45',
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
      {/* The gap keeps a thumb aimed at the second name off the routes. */}
      <p className="mt-1.5 flex h-[14px] items-center gap-2 pl-[26px] text-[11px] leading-[14px] whitespace-nowrap text-muted-foreground">
        {routes.map(({ to, loser }) => (
          <Route key={loser ? 'loser' : 'winner'} to={to} loser={loser} onJump={context.onJump} />
        ))}
      </p>
    </article>
  )
}

/** A slot's scores as cards show them: frames won, and the current frame's points while live. */
export function scoreFor(slot: TournamentSlot, phase: SlotPhase, gameKey: GameKey) {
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

/** The slot number, and the table while it is played. */
function MatchLabel({ slot, phase }: { slot: TournamentSlot; phase: SlotPhase }) {
  const t = useTranslator()

  return (
    <>
      <span className="shrink-0 font-semibold text-foreground tabular-nums">#{slot.slotNumber}</span>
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
}

/**
 * Opens the slot's Live Match: its score while played, its result once the match finished there.
 * Console play and manual results have no match to open.
 */
export function MatchLink({
  slot,
  phase,
  gameKey,
  className,
}: {
  slot: TournamentSlot
  phase: SlotPhase
  gameKey: GameKey
  className?: string
}) {
  const t = useTranslator()
  const locale = useRootLocale()

  const label =
    phase === 'live'
      ? keys.tournament.matchLink.score
      : slot.resultSource === 'live'
        ? keys.tournament.matchLink.result
        : null

  if (slot.liveMatchId === null || label === null) return null

  return (
    <Link
      to={matchUrl(gameKey, slot.liveMatchId, locale)}
      className={cn(
        'shrink-0 rounded-full bg-secondary px-[0.625em] font-semibold text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {t(label)}
      <span className="sr-only"> #{slot.slotNumber}</span>
    </Link>
  )
}

/** A sheet card's route line entry: where the winner or loser goes. */
function Route({
  to,
  loser,
  onJump,
}: {
  to: TournamentSlot['winnerTo']
  loser: boolean
  onJump: (slotNumber: number) => void
}) {
  const t = useTranslator()

  if (to.kind === 'place')
    return (
      <span>
        {t(loser ? keys.tournament.sheet.loserPlace : keys.tournament.sheet.winnerPlace, {
          place: placeLabel(to.place),
        })}
      </span>
    )

  return (
    <button
      type="button"
      onClick={() => onJump(to.slot)}
      title={t(loser ? keys.tournament.destination.loser : keys.tournament.destination.winner, {
        slot: to.slot,
      })}
      className={cn(
        'rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        loser && 'text-info',
      )}
    >
      {t(loser ? keys.tournament.sheet.loserTo : keys.tournament.sheet.winnerTo, { slot: to.slot })}
    </button>
  )
}

function ManualResult({ slot, gameKey }: { slot: TournamentSlot; gameKey: GameKey }) {
  const t = useTranslator()

  return (
    <div className="text-muted-foreground">
      {slot.manualFrames !== null && slot.manualFrames.length > 0 ? (
        <details className="group">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <span className="transition-transform group-open:rotate-90" aria-hidden>
              ›
            </span>
            {/* Long pyramid is one frame scored in points. */}
            {t(gameKey === 'free-pyramid-long' ? keys.tournament.pointDetails : keys.tournament.frameDetails)}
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
  const t = useTranslator()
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
  const t = useTranslator()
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
      <Link
        to={context.participantUrl(side.entrantId)}
        state={fromTournament}
        title={entrant?.displayName}
        className={cn(
          'min-w-0 truncate rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
          won && 'font-bold text-[var(--bone)]',
          lost && 'text-muted-foreground',
        )}
      >
        {entrant?.displayName}
      </Link>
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
