import { keys } from '@ks/i18n'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/components/ui/utils'
import { type BracketTemplateView, type TournamentSlot, treeLayout } from '@/features/tournament/presentation'
import {
  SlotCard,
  type SlotCardContext,
  TREE_CARD_HEIGHT,
  TREE_CARD_WIDTH,
} from '@/features/tournament/slot-card'

const CARD_W = TREE_CARD_WIDTH

const GAP_X = 34

const ROW_GAP = 16

const HEADING_H = 40

const LABEL_H = 40

const BAND_GAP = 56

/** Desktop bracket: upper bracket and playoff on top, lower bracket below, both flowing left to right. */
export function BracketTree({
  template,
  slots,
  context,
}: {
  template: BracketTemplateView
  slots: readonly TournamentSlot[]
  context: SlotCardContext
}) {
  const { t } = useTranslation()
  const layout = useMemo(() => treeLayout(template), [template])
  const cardHeight = TREE_CARD_HEIGHT
  const rowHeight = cardHeight + ROW_GAP
  const hasBottom = layout.rows.bottom > 0
  const topHeight = HEADING_H + layout.rows.top * rowHeight
  const bottomTop = topHeight + BAND_GAP
  // The lower band's own label row sits above its round headings, clear of every card.
  const height = hasBottom ? bottomTop + LABEL_H + HEADING_H + layout.rows.bottom * rowHeight : topHeight
  const width = layout.columns * (CARD_W + GAP_X) - GAP_X

  function point(slotNumber: number) {
    const p = layout.positions.get(slotNumber)!
    const bandTop = p.group === 'top' ? HEADING_H : bottomTop + LABEL_H + HEADING_H

    return { x: p.column * (CARD_W + GAP_X), y: bandTop + p.row * rowHeight }
  }

  const headings = template.rounds.map((round) => {
    const p = layout.positions.get(round.slotNumbers[0])!

    return {
      key: round.roundKey,
      x: p.column * (CARD_W + GAP_X),
      y: p.group === 'top' ? 0 : bottomTop + LABEL_H,
      live: round.slotNumbers.some((n) => {
        const slot = slots[n - 1]

        return slot.liveMatchId !== null && slot.resultSource === null
      }),
    }
  })

  const crossBand = (from: number) => (to: number) =>
    layout.positions.get(from)?.group !== layout.positions.get(to)?.group

  return (
    <div className="overflow-x-auto pb-4">
      <div className="relative" style={{ width, height }}>
        <svg className="absolute inset-0" width={width} height={height} aria-hidden>
          {hasBottom ? (
            <line
              x1={0}
              x2={width}
              y1={topHeight + BAND_GAP / 2}
              y2={topHeight + BAND_GAP / 2}
              className="stroke-border"
              strokeDasharray="4 6"
            />
          ) : null}
          {layout.edges.map(({ from, to }) => {
            const a = point(from)
            const b = point(to)
            const x1 = a.x + CARD_W
            const y1 = a.y + cardHeight / 2
            const x2 = b.x
            const y2 = b.y + cardHeight / 2
            const mid = x2 - GAP_X / 2
            const onPath = context.path?.has(from) === true && context.path.has(to)

            return (
              <path
                key={`${from}-${to}`}
                d={`M${x1} ${y1}H${mid}V${y2}H${x2}`}
                fill="none"
                strokeWidth={onPath ? 3 : 1.5}
                className={cn(
                  'transition-[stroke,opacity]',
                  onPath ? 'stroke-info' : 'stroke-input',
                  context.path !== null && !onPath && 'opacity-40',
                )}
              />
            )
          })}
        </svg>

        {headings.map((h) => (
          <h3
            key={h.key}
            className="absolute flex h-8 items-center gap-2 font-semibold text-muted-foreground"
            style={{ left: h.x, top: h.y, width: CARD_W }}
          >
            {h.key}
            {h.live ? (
              <span className="size-2 rounded-full bg-primary" aria-label={t(keys.tournament.liveInRound)} />
            ) : null}
          </h3>
        ))}
        {hasBottom ? (
          <p
            className="absolute flex h-8 items-center text-lg font-semibold"
            style={{ left: 0, top: bottomTop, width }}
          >
            {t(keys.tournament.sections.lower)}
          </p>
        ) : null}

        {slots.map((slot) => {
          const p = point(slot.slotNumber)

          return (
            <div key={slot.slotNumber} className="absolute" style={{ left: p.x, top: p.y }}>
              <SlotCard slot={slot} context={context} variant="tree" crossBand={crossBand(slot.slotNumber)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
