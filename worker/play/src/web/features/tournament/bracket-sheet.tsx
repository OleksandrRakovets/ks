import { keys } from '@ks/i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import * as v from 'valibot'

import { cn } from '@/components/ui/utils'
import {
  BracketCamera,
  type CameraPlacement,
  type CameraView,
  placementScript,
} from '@/features/tournament/bracket-camera'
import {
  type BracketTemplateView,
  currentRound,
  SHEET,
  sheetLayout,
  slotPhase,
  type TournamentSlot,
} from '@/features/tournament/presentation'
import { SheetCard, type SlotCardContext } from '@/features/tournament/slot-card'
import { useTranslator } from '@/root'

type Round = BracketTemplateView['rounds'][number]

/** Height of the round rail that overlays the top of the sheet. */
const RAIL_HEIGHT = 44

/** Pair names stay drawn down to this zoom. */
const FLOOR = 0.5

const HISTORY_FIELD = 'ksBracketCamera'

const SavedView = v.strictObject({
  scale: v.pipe(v.number(), v.finite(), v.minValue(0.1), v.maxValue(4)),
  x: v.pipe(v.number(), v.finite()),
  y: v.pipe(v.number(), v.finite()),
})

/**
 * The bracket as one zoomable sheet that fills the space it is given. It opens on the round being
 * played, or on `round`; `#slot-N` flies to a slot. Live updates re-render cards in place and never
 * move the camera. The camera survives Back and reload, such as after opening a match.
 */
export function BracketSheet({
  template,
  slots,
  readySlotNumbers,
  context,
  round,
}: {
  template: BracketTemplateView
  slots: ReadonlyArray<TournamentSlot>
  readySlotNumbers: ReadonlyArray<number>
  context: SlotCardContext
  round: Round | null
}) {
  const t = useTranslator()
  const layout = useMemo(() => sheetLayout(template), [template])
  const host = useRef<HTMLElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const railTrack = useRef<HTMLDivElement>(null)
  const railWindow = useRef<HTMLDivElement>(null)
  const camera = useRef<BracketCamera>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const drawn = useMemo(() => new Set(layout.edges.map((e) => `${e.from}>${e.to}`)), [layout])
  const ready = new Set(readySlotNumbers)
  const columns = [...layout.columns].sort((a, b) => a.x - b.x)

  // Fixed at the first render, so revalidation never changes where the camera starts.
  const [placement] = useState<CameraPlacement>(() => {
    const target = round ?? currentRound(template, slots)
    const playing = target.slotNumbers.find((n) => ['live', 'ready'].includes(slotPhase(slots[n - 1])))
    const box = layout.boxes.get(playing ?? target.slotNumbers[0])!

    return {
      width: layout.width,
      height: layout.height,
      inset: RAIL_HEIGHT,
      floor: FLOOR,
      x: box.x + SHEET.cardWidth / 2,
      y: box.y + SHEET.label + SHEET.card / 2,
    }
  })

  // Every loader read brings a new template, but the geometry never changes, so the camera reads it
  // through a ref instead of being rebuilt.
  const boxes = useRef(layout.boxes)
  useLayoutEffect(() => {
    boxes.current = layout.boxes
  }, [layout])

  useLayoutEffect(() => {
    const onChange = (view: CameraView) => {
      const track = railTrack.current
      const frame = railWindow.current

      if (!track || !frame || !host.current) return
      const width = track.clientWidth
      const left = Math.max(0, (-view.x / view.scale / placement.width) * width)

      const right = Math.min(
        width,
        ((host.current.clientWidth - view.x) / view.scale / placement.width) * width,
      )

      frame.style.left = `${left}px`
      frame.style.width = `${Math.max(8, right - left)}px`
      frame.style.opacity = '1'
    }

    const element = host.current!
    const instance = new BracketCamera(element, world.current!, placement, onChange, saveView)
    camera.current = instance
    const saved = savedView()

    if (saved) instance.restore(saved)

    // Keyboard focus on a card off screen brings it into view.
    const reveal = (event: FocusEvent) => {
      const slot = event.target instanceof Element ? event.target.closest('[id^="slot-"]') : null
      const box = slot ? boxes.current.get(Number(slot.id.slice(5))) : undefined

      if (box && !instance.shows(box.x, box.y, SHEET.cardWidth, SHEET.pitch))
        instance.flyTo(box.x + SHEET.cardWidth / 2, box.y + SHEET.label + SHEET.card / 2)
    }

    element.addEventListener('focusin', reveal)

    return () => {
      element.removeEventListener('focusin', reveal)
      instance.dispose()
      camera.current = null
    }
  }, [placement])

  const flyToSlot = (slotNumber: number) => {
    const box = layout.boxes.get(slotNumber)

    if (!box || !camera.current) return
    camera.current.flyTo(box.x + SHEET.cardWidth / 2, box.y + SHEET.label + SHEET.card / 2)
    document
      .querySelector(`#slot-${slotNumber} [data-card]`)
      ?.animate([{ boxShadow: '0 0 0 3px var(--a-amber)' }, { boxShadow: '0 0 0 0 transparent' }], 1600)
  }

  // A `#slot-N` link from elsewhere flies there once, then drops the hash so it is not replayed.
  useEffect(() => {
    const number = /^#slot-(\d+)$/.exec(location.hash)?.[1]

    if (number === undefined) return
    flyToSlot(Number(number))
    void navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, preventScrollReset: true },
    )
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Only a new hash flies the camera.
  }, [location.hash])

  const sheetContext: SlotCardContext = { ...context, onJump: flyToSlot }

  return (
    <div className="relative min-h-0 flex-1">
      <section
        ref={host}
        aria-label={t(keys.tournament.bracketLink)}
        className="absolute inset-0 cursor-grab touch-none overflow-hidden select-none [-webkit-touch-callout:none] active:cursor-grabbing"
      >
        <div
          ref={world}
          suppressHydrationWarning
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height }}
        >
          <svg
            className="absolute inset-0 overflow-visible"
            width={layout.width}
            height={layout.height}
            aria-hidden
          >
            {layout.edges.map(({ from, to }) => (
              <path
                key={`${from}-${to}`}
                d={edgePath(layout.boxes.get(from)!, layout.boxes.get(to)!)}
                fill="none"
                strokeWidth={1.5}
                className="stroke-input"
              />
            ))}
          </svg>
          {layout.columns.map((column) => {
            const r = template.rounds.find((x) => x.roundKey === column.roundKey)!

            return (
              <h3
                key={column.roundKey}
                className="absolute top-1 flex h-[22px] items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap text-muted-foreground"
                style={{ left: column.x, width: SHEET.cardWidth }}
              >
                {t(keys.tournament.rounds[column.roundKey])}
                {isLive(r, slots) ? (
                  <span className="size-1.5 rounded-full bg-primary">
                    <span className="sr-only">{t(keys.tournament.liveInRound)}</span>
                  </span>
                ) : null}
              </h3>
            )
          })}
          {slots.map((slot) => {
            const box = layout.boxes.get(slot.slotNumber)!

            return (
              <SheetCard
                key={slot.slotNumber}
                slot={slot}
                context={sheetContext}
                waitingForTable={ready.has(slot.slotNumber)}
                drawn={(to) => drawn.has(`${slot.slotNumber}>${to}`)}
                style={{ left: box.x, top: box.y }}
              />
            )
          })}
        </div>
      </section>
      {/* Places the server-rendered sheet before the first paint; React never runs it again. */}
      <script dangerouslySetInnerHTML={{ __html: placementScript(placement) }} />
      <nav
        aria-label={t(keys.tournament.roundsLabel)}
        className="absolute inset-x-0 top-0 bg-linear-to-b from-background from-75% to-transparent px-2 pt-1 pb-2"
      >
        <div
          ref={railTrack}
          className="relative mx-auto flex h-9 max-w-[640px] overflow-hidden rounded-lg bg-card"
        >
          <div
            ref={railWindow}
            aria-hidden
            className="absolute inset-y-0 rounded-lg bg-overlay opacity-0 inset-ring-[1.5px] inset-ring-muted-foreground"
          />
          {columns.map((column) => {
            const r = template.rounds.find((x) => x.roundKey === column.roundKey)!

            return (
              <button
                key={column.roundKey}
                type="button"
                aria-label={t(keys.tournament.rounds[column.roundKey])}
                onClick={() => {
                  const centre = camera.current?.centre

                  if (centre) camera.current?.flyTo(column.x + SHEET.cardWidth / 2, centre.y)
                }}
                className={cn(
                  'relative flex min-w-0 flex-1 items-center justify-center gap-1 rounded-lg text-[13px] font-semibold whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  column.section === 'lower' && 'text-info',
                )}
              >
                {t(keys.tournament.sheet.rail[column.roundKey])}
                {isLive(r, slots) ? <span aria-hidden className="size-1.5 rounded-full bg-primary" /> : null}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function isLive(round: Round, slots: ReadonlyArray<TournamentSlot>) {
  return round.slotNumbers.some((n) => slotPhase(slots[n - 1]) === 'live')
}

function edgePath(a: Readonly<{ x: number; y: number }>, b: Readonly<{ x: number; y: number }>) {
  const middle = SHEET.label + SHEET.card / 2
  const ya = a.y + middle
  const yb = b.y + middle

  if (b.x > a.x) {
    const elbow = b.x - SHEET.gutter / 2

    return `M${a.x + SHEET.cardWidth} ${ya}H${elbow}V${yb}H${b.x}`
  }

  const end = b.x + SHEET.cardWidth
  const elbow = end + SHEET.gutter / 2

  return `M${a.x} ${ya}H${elbow}V${yb}H${end}`
}

/**
 * The view saved on the current history entry. History state survives Back and reload but not a
 * fresh link, which is when the sheet should open where play is. React Router keeps its own fields.
 */
function savedView(): CameraView | null {
  const state: unknown = window.history.state
  const parsed = v.safeParse(v.object({ [HISTORY_FIELD]: SavedView }), state)

  return parsed.success ? parsed.output[HISTORY_FIELD] : null
}

function saveView(view: CameraView) {
  const state = v.safeParse(v.looseObject({}), window.history.state)
  window.history.replaceState({ ...(state.success ? state.output : null), [HISTORY_FIELD]: view }, '')
}
