import type { Seat } from '@ks/core'
import { keys } from '@ks/i18n'
import { Link } from 'react-router'

import { cn } from '@/components/ui/utils'
import {
  forfeitSeat,
  fromTournament,
  scoreFor,
  sideCandidates,
  type SlotPhase,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { ManualFrames, MatchLabel, MatchLink, type SlotCardContext } from '@/features/tournament/slot-card'
import { useRootLocale, useTranslator } from '@/root'

/** An open side names who can arrive only while this few can. */
const NAMED_CANDIDATES = 2

/**
 * Розклад: matches on tables, the matches that come next, and finished matches, newest first. Each
 * match is one "pair v pair" row, as in a printed draw. Empty sections are left out, so a finished
 * tournament shows only what was played.
 */
export function ScheduleTab({
  slots,
  context,
}: {
  slots: ReadonlyArray<TournamentSlot>
  context: SlotCardContext
}) {
  const t = useTranslator()
  // Numeric, so Стіл 2 comes before Стіл 10; the page locale, so server and browser agree.
  const tables = new Intl.Collator(useRootLocale(), { numeric: true })

  const sections = [
    {
      title: keys.tournament.schedule.onTables,
      list: slots
        .filter((s) => slotPhase(s) === 'live')
        .sort((a, b) => tables.compare(a.tableLabel ?? '', b.tableLabel ?? '')),
    },
    {
      title: keys.tournament.schedule.next,
      // Matches with both pairs known come first, in play order. A match nobody has reached yet would
      // read "Winner #25 v Winner #26".
      list: [
        ...slots.filter((s) => slotPhase(s) === 'ready'),
        ...slots.filter(
          (s) =>
            slotPhase(s) === 'waiting' &&
            (s.sides.A.kind === 'participant' || s.sides.B.kind === 'participant'),
        ),
      ],
    },
    {
      title: keys.tournament.schedule.finished,
      list: slots
        .filter((s) => slotPhase(s) === 'completed')
        .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)),
    },
  ].filter(({ list }) => list.length)

  return (
    <div className="flex w-full max-w-3xl flex-col gap-6">
      {sections.map(({ title, list }) => (
        <section key={title} aria-labelledby={title} className="flex flex-col gap-2">
          <h2 id={title} className="text-xl font-semibold">
            {t(title)}
          </h2>
          <ol className="flex flex-col">
            {list.map((slot) => (
              <ScheduleRow key={slot.slotNumber} slot={slot} slots={slots} context={context} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

function ScheduleRow({
  slot,
  slots,
  context,
}: {
  slot: TournamentSlot
  slots: ReadonlyArray<TournamentSlot>
  context: SlotCardContext
}) {
  const t = useTranslator()
  const phase = slotPhase(slot)
  const longPyramid = context.gameKey === 'free-pyramid-long'
  // A finished long pyramid keeps only its 1:0 frame; only a manual result records the points.
  const points = longPyramid && phase === 'completed' ? (slot.manualFrames?.[0] ?? null) : null
  const scores = longPyramid && phase === 'completed' ? null : scoreFor(slot, phase, context.gameKey)

  const forfeit = forfeitSeat(slot, context.gameKey)

  return (
    <li className="flex flex-col gap-1 border-b border-divider py-3 first:border-t">
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 text-muted-foreground">
        <MatchLabel slot={slot} phase={phase} />
        <span>{t(keys.tournament.rounds[slot.roundKey])}</span>
        <MatchLink slot={slot} phase={phase} gameKey={context.gameKey} className="ml-auto py-0.5" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-x-3">
        <Side slot={slot} seat="A" phase={phase} slots={slots} context={context} />
        <span className="min-w-11 text-center text-muted-foreground tabular-nums">
          {forfeit ? (
            <span className="block leading-6">{t(keys.tournament.forfeit)}</span>
          ) : scores ? (
            <>
              <span className="block text-xl leading-6 font-semibold text-[var(--bone)]">
                {scores.score.A}:{scores.score.B}
              </span>
              {scores.frame ? (
                <span className="block text-amber">
                  {scores.frame.A}:{scores.frame.B}
                </span>
              ) : null}
            </>
          ) : points ? (
            <>
              <span className="block text-xl leading-6 font-semibold text-[var(--bone)]">
                {points.A}:{points.B}
              </span>
              <span className="block">{t(keys.tournament.pointDetails)}</span>
            </>
          ) : (
            <>
              <span aria-hidden>– : –</span>
              <span className="sr-only">{t(keys.tournament.schedule.versus)}</span>
            </>
          )}
        </span>
        <Side slot={slot} seat="B" phase={phase} slots={slots} context={context} />
      </div>
      {/* Long pyramid's one frame of points is the score above. */}
      {longPyramid ? null : <ManualFrames slot={slot} gameKey={context.gameKey} />}
    </li>
  )
}

/** One side of a row: the participant with its seed, a bye, or the match it comes from. */
function Side({
  slot,
  seat,
  phase,
  slots,
  context,
}: {
  slot: TournamentSlot
  seat: Seat
  phase: SlotPhase
  slots: ReadonlyArray<TournamentSlot>
  context: SlotCardContext
}) {
  const t = useTranslator()
  const side = slot.sides[seat]
  const align = seat === 'A' ? 'text-right' : 'text-left'

  if (side.kind === 'bye')
    return (
      <span className={cn('min-w-0 text-muted-foreground italic', align)}>{t(keys.tournament.byeSide)}</span>
    )

  if (side.kind === 'pending') {
    const candidates = sideCandidates(slots, side)

    const source = t(
      side.outcome === 'winner' ? keys.tournament.source.winner : keys.tournament.source.loser,
      {
        slot: side.fromSlot,
      },
    )

    const names =
      candidates.length > 0 && candidates.length <= NAMED_CANDIDATES
        ? ` (${candidates.map((id) => context.participants.get(id)?.displayName).join(` ${t(keys.tournament.participant.or)} `)})`
        : ''

    return (
      <span className={cn('min-w-0 break-words text-muted-foreground italic', align)}>
        {source}
        {names}
      </span>
    )
  }

  const decided = phase === 'completed' && slot.winnerSide !== null
  const won = decided && slot.winnerSide === seat

  return (
    <span className={cn('min-w-0 break-words', align)}>
      {/* A muted prefix, as on the sheet: brackets would read like a handicap. */}
      <span aria-hidden className="text-[0.875em] text-muted-foreground tabular-nums">
        {side.seed}
      </span>
      {/* The seed stays on the name's first line. */}
      {'\u00a0'}
      <Link
        to={context.participantUrl(side.participantId)}
        state={fromTournament}
        className={cn(
          'rounded-sm underline decoration-muted-foreground/50 underline-offset-4 outline-none hover:decoration-current focus-visible:decoration-current focus-visible:ring-2 focus-visible:ring-ring',
          won && 'font-bold text-[var(--bone)]',
          decided && !won && 'text-muted-foreground',
        )}
      >
        {context.participants.get(side.participantId)?.displayName}
      </Link>
      <span className="sr-only">
        {' '}
        {t(keys.tournament.seed, { seed: side.seed })}
        {won ? `, ${t(keys.tournament.participant.won)}` : ''}
      </span>
    </span>
  )
}
