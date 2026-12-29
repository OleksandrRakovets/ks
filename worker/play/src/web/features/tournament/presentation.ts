import type { PublicTournamentView } from '@ks/application'

export type TournamentSlot = PublicTournamentView['slots'][number]

export type SlotSide = TournamentSlot['sides']['A']

export type BracketTemplateView = PublicTournamentView['template']

export type SlotPhase = 'live' | 'ready' | 'completed' | 'waiting' | 'bye'

type PlaceRange = Readonly<{ from: number; to: number }>

/** A started slot is `live`, in a Live Match or on the console, until it records a result. */
export function slotPhase(slot: Pick<TournamentSlot, 'status' | 'startedAt' | 'resultSource'>): SlotPhase {
  if (slot.startedAt !== null && slot.resultSource === null) return 'live'

  return slot.status
}

/** Single elimination formats show the draw size; double elimination shows draw and playoff sizes. */
export function formatLabel(format: PublicTournamentView['bracketFormat']): string {
  return format.startsWith('s') ? format.slice(1) : format
}

export function placeLabel(place: PlaceRange): string {
  return place.from === place.to ? String(place.from) : `${place.from}–${place.to}`
}

/**
 * Opens the bracket where play is happening: the earliest round with a live or ready slot, then the
 * earliest round still waiting, else the Final.
 */
export function currentRound(
  template: Pick<BracketTemplateView, 'rounds'>,
  slots: ReadonlyArray<Pick<TournamentSlot, 'status' | 'startedAt' | 'resultSource'>>,
): BracketTemplateView['rounds'][number] {
  const ordered = [...template.rounds].sort((a, b) => a.roundOrder - b.roundOrder)

  const phases = (round: (typeof ordered)[number]) => round.slotNumbers.map((n) => slotPhase(slots[n - 1]))

  const playing = ordered.find((round) => phases(round).some((p) => p === 'live' || p === 'ready'))
  const waiting = ordered.find((round) => phases(round).includes('waiting'))

  return playing ?? waiting ?? ordered.at(-1)!
}

/** World-space geometry of the bracket sheet, in CSS pixels at zoom 1. */
export const SHEET = {
  cardWidth: 252,
  /** Room between columns for connector elbows. */
  gutter: 44,
  /** One first-round row: number line, card, a gap and the route line. */
  pitch: 92,
  /** The number line and the 2px that keep a live card's ring off its pills. */
  label: 20,
  card: 52,
  padding: 16,
  heading: 34,
} as const

export type SheetLayout = Readonly<{
  width: number
  height: number
  /** Top-left corner of each slot's block, which starts with its number line. */
  boxes: ReadonlyMap<number, Readonly<{ x: number; y: number }>>
  columns: ReadonlyArray<Readonly<{ roundKey: BracketRoundKey; section: BracketSection; x: number }>>
  edges: ReadonlyArray<Readonly<{ from: number; to: number }>>
}>

type BracketRoundKey = BracketTemplateView['rounds'][number]['roundKey']

type BracketSection = BracketTemplateView['rounds'][number]['section']

/**
 * Lays the bracket out as TournamentService's classic sheet: the first round in the middle, the upper
 * bracket and playoff flowing right and the lower bracket flowing left, one column per round. A slot
 * sits level with the mean of the slots on its own side that feed it; a lower slot fed only by the
 * first round sits level with the pair whose losers it takes. The sheet is as tall as the first round.
 * Only those feeds get connectors; routes between sides are written under the cards.
 */
export function sheetLayout(template: Pick<BracketTemplateView, 'rounds' | 'slots'>): SheetLayout {
  const side = (slotNumber: number) => (template.slots[slotNumber - 1].section === 'lower' ? 'L' : 'U')
  const feeders = new Map<number, Array<number>>()

  for (const slot of template.slots)
    for (const to of [slot.winnerTo, slot.loserTo])
      if (to.kind === 'slot') feeders.set(to.slot, [...(feeders.get(to.slot) ?? []), slot.slotNumber])

  const grid = new Map<number, { column: number; row: number }>()
  const edges: Array<{ from: number; to: number }> = []
  const rounds = [...template.rounds].sort((a, b) => a.roundOrder - b.roundOrder)

  for (const round of rounds)
    for (const [index, n] of round.slotNumbers.entries()) {
      const all = feeders.get(n) ?? []
      const same = all.filter((f) => side(f) === side(n))
      const drawn = same.length ? same : all

      if (!drawn.length) {
        grid.set(n, { column: 0, row: index })
        continue
      }

      const placed = drawn.map((f) => grid.get(f)!)
      const columns = placed.map((p) => p.column)

      grid.set(n, {
        column: side(n) === 'L' ? Math.min(...columns) - 1 : Math.max(...columns) + 1,
        row: placed.reduce((sum, p) => sum + p.row, 0) / placed.length,
      })

      for (const from of drawn) edges.push({ from, to: n })
    }

  const first = Math.min(...[...grid.values()].map((p) => p.column))
  const last = Math.max(...[...grid.values()].map((p) => p.column))
  const x = (column: number) => SHEET.padding + (column - first) * (SHEET.cardWidth + SHEET.gutter)

  const boxes = new Map(
    [...grid].map(([n, p]) => [n, { x: x(p.column), y: SHEET.heading + p.row * SHEET.pitch }]),
  )

  return {
    width: x(last) + SHEET.cardWidth + SHEET.padding,
    height: SHEET.heading + rounds[0].slotNumbers.length * SHEET.pitch,
    boxes,
    columns: rounds.map((r) => ({
      roundKey: r.roundKey,
      section: r.section,
      x: x(grid.get(r.slotNumbers[0])!.column),
    })),
    edges,
  }
}
