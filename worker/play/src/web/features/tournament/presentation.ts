import type { TournamentView } from '@ks/application'
import type { TournamentEntrantId } from '@ks/core'

export type TournamentSlot = TournamentView['slots'][number]

export type SlotSide = TournamentSlot['sides']['A']

export type BracketTemplateView = TournamentView['template']

export type SlotPhase = 'live' | 'ready' | 'completed' | 'waiting' | 'bye'

type PlaceRange = Readonly<{ from: number; to: number }>

/** A Live Match linked to a slot is the slot's state until it records a result. */
export function slotPhase(slot: Pick<TournamentSlot, 'status' | 'liveMatchId' | 'resultSource'>): SlotPhase {
  if (slot.liveMatchId !== null && slot.resultSource === null) return 'live'

  return slot.status
}

/** Single elimination formats show the draw size; double elimination shows draw and playoff sizes. */
export function formatLabel(format: TournamentView['bracketFormat']): string {
  return format.startsWith('s') ? format.slice(1) : format
}

export function placeLabel(place: PlaceRange): string {
  return place.from === place.to ? String(place.from) : `${place.from}–${place.to}`
}

/**
 * Opens the bracket where play is happening: the earliest round with a live or ready slot, then the
 * earliest round still waiting, else the Final.
 */
export function currentRoundKey(
  template: Pick<BracketTemplateView, 'rounds'>,
  slots: readonly Pick<TournamentSlot, 'status' | 'liveMatchId' | 'resultSource'>[],
): BracketTemplateView['rounds'][number]['roundKey'] {
  const ordered = [...template.rounds].sort((a, b) => a.roundOrder - b.roundOrder)

  const phases = (round: (typeof ordered)[number]) => round.slotNumbers.map((n) => slotPhase(slots[n - 1]))

  const playing = ordered.find((round) => phases(round).some((p) => p === 'live' || p === 'ready'))
  const waiting = ordered.find((round) => phases(round).includes('waiting'))

  return (playing ?? waiting ?? ordered.at(-1)!).roundKey
}

export type EntrantPath = Readonly<{
  slotNumbers: ReadonlySet<number>
  steps: readonly Readonly<{ slotNumber: number; roundKey: string; won: boolean }>[]
  current: Readonly<{ kind: 'live' | 'ready' | 'waiting'; slotNumber: number }> | null
  place: PlaceRange | null
}>

/** Where an entrant has been, where they play next, and where they finished. */
export function entrantPath(
  slots: readonly TournamentSlot[],
  standings: readonly Readonly<{ entrantId: TournamentEntrantId; place: PlaceRange }>[],
  entrantId: TournamentEntrantId,
): EntrantPath {
  const slotNumbers = new Set<number>()
  const steps: { slotNumber: number; roundKey: string; won: boolean }[] = []
  let current: EntrantPath['current'] = null

  for (const slot of slots) {
    const plays = [slot.sides.A, slot.sides.B].some(
      (side) => side.kind === 'entrant' && side.entrantId === entrantId,
    )

    if (!plays) continue
    slotNumbers.add(slot.slotNumber)
    const phase = slotPhase(slot)

    if (phase === 'completed')
      steps.push({
        slotNumber: slot.slotNumber,
        roundKey: slot.roundKey,
        won: slot.winnerEntrantId === entrantId,
      })
    else if (phase === 'live' || phase === 'ready' || phase === 'waiting')
      current ??= { kind: phase, slotNumber: slot.slotNumber }
  }

  const place = standings.find((s) => s.entrantId === entrantId)?.place ?? null

  return { slotNumbers, steps, current: place ? null : current, place }
}

export type TreeLayout = Readonly<{
  columns: number
  rows: Readonly<{ top: number; bottom: number }>
  positions: ReadonlyMap<number, Readonly<{ column: number; row: number; group: 'top' | 'bottom' }>>
  edges: readonly Readonly<{ from: number; to: number }>[]
}>

/**
 * Lays the bracket out left to right: the upper bracket and playoff share the top band and the lower
 * bracket flows below it, one column per round. Rows are fractional card positions, so a slot sits
 * level with the mean of the slots that feed it. Only winner routes inside one band get connector
 * lines; drops between bands are shown on the cards instead.
 */
export function treeLayout(template: Pick<BracketTemplateView, 'rounds' | 'slots'>): TreeLayout {
  const groupOf = (section: string) => (section === 'lower' ? 'bottom' : 'top')
  const sectionOf = new Map(template.slots.map((s) => [s.slotNumber, s.section]))
  const feeders = new Map<number, number[]>()
  const edges: { from: number; to: number }[] = []

  for (const slot of template.slots) {
    const to = slot.winnerTo

    if (to.kind === 'slot' && groupOf(sectionOf.get(to.slot)!) === groupOf(slot.section)) {
      feeders.set(to.slot, [...(feeders.get(to.slot) ?? []), slot.slotNumber])
      edges.push({ from: slot.slotNumber, to: to.slot })
    }
  }

  const positions = new Map<number, { column: number; row: number; group: 'top' | 'bottom' }>()
  const next = { top: 0, bottom: 0 }
  let columns = 0

  for (const round of [...template.rounds].sort((a, b) => a.roundOrder - b.roundOrder)) {
    const group = groupOf(round.section)
    // The lower bracket starts one column in, under the round whose losers it receives.
    const base = group === 'bottom' ? 1 : 0

    const column = Math.max(
      base,
      ...round.slotNumbers.flatMap((n) => (feeders.get(n) ?? []).map((f) => positions.get(f)!.column + 1)),
    )

    for (const n of round.slotNumbers) {
      const rows = (feeders.get(n) ?? []).map((f) => positions.get(f)!.row)
      const row = rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : next[group]++
      positions.set(n, { column, row, group })
    }

    columns = Math.max(columns, column + 1)
  }

  return { columns, rows: next, positions, edges }
}
