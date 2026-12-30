import type { PublicDrawnView, PublicTournamentView } from '@ks/application'
import type { Seat, TournamentParticipantId } from '@ks/core'
import { type GameKey, isPointsRace } from '@ks/gameplay/definitions'
import { keys } from '@ks/i18n'

import { presentMatchCard } from '@/features/sparring/matches/match-card-presentation'

export type TournamentSlot = PublicDrawnView['slots'][number]

export type SlotSide = TournamentSlot['sides']['A']

export type BracketTemplateView = PublicDrawnView['template']

export type SlotPhase = 'live' | 'ready' | 'completed' | 'waiting' | 'bye'

type PlaceRange = Readonly<{ from: number; to: number }>

/** A started slot is `live`, in a Live Match or on the console, until it records a result. */
export function slotPhase(slot: Pick<TournamentSlot, 'status' | 'startedAt' | 'resultSource'>): SlotPhase {
  if (slot.startedAt !== null && slot.resultSource === null) return 'live'

  return slot.status
}

/**
 * A slot's scores as cards show them: frames won, the current frame's points while live, and a
 * finished points race's points.
 */
export function scoreFor(
  slot: Pick<TournamentSlot, 'liveScore' | 'framesWonBySeat' | 'points'>,
  phase: SlotPhase,
  gameKey: GameKey,
) {
  if (phase === 'live' && slot.liveScore) {
    const card = presentMatchCard({
      gameKey,
      status: 'active',
      score: slot.liveScore,
      hasCustomFrameTarget: false,
    })

    return { score: card.score, frame: card.activeFrameScore }
  }

  // Live without a Live Match score, these are the points the console saved; once completed, the
  // result's. A forfeit's -1 is a frame score, so it shows as frames.
  if ((phase === 'live' || phase === 'completed') && isPointsRace(gameKey) && !isForfeit(slot)) {
    if (slot.points) return { score: slot.points, frame: null }

    if (phase === 'live') return null
  }

  return slot.framesWonBySeat && (phase === 'completed' || phase === 'live')
    ? { score: slot.framesWonBySeat, frame: null }
    : null
}

/** A side forfeited: its -1 is a frame score, even in a points race, and never reads as points. */
export function isForfeit({ framesWonBySeat }: Pick<TournamentSlot, 'framesWonBySeat'>) {
  return framesWonBySeat?.A === -1 || framesWonBySeat?.B === -1
}

/** A public tournament's status badge. Drafts never reach public pages. */
export function statusBadge(status: PublicTournamentView['status']) {
  if (status === 'active') return { variant: 'live', label: keys.tournament.status.active } as const

  return {
    variant: 'neutral',
    label: status === 'finished' ? keys.tournament.status.finished : keys.tournament.status.registration,
  } as const
}

/**
 * Single elimination formats show the draw size; double elimination shows draw and playoff sizes,
 * with an en dash like place ranges.
 */
export function formatLabel(format: PublicDrawnView['bracketFormat']): string {
  return format.startsWith('s') ? format.slice(1) : format.replace('-', '–')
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

  const final = ordered.at(-1)

  if (!final) throw new Error('Bracket template without rounds')

  return playing ?? waiting ?? final
}

/** A participant's own page in a tournament, under the tournament's localized base path. */
export function participantPath(base: string, participantId: TournamentParticipantId): string {
  return `${base}participants/${participantId}/`
}

/** Link state from the tournament's own tabs, so the participant page's back link returns to that view. */
export const fromTournament = { fromTournament: true } as const

type PathSlot = Pick<TournamentSlot, 'slotNumber' | 'sides' | 'status' | 'startedAt' | 'resultSource'>

export type BracketPath<Slot extends PathSlot> = Readonly<{
  /** The slot the participant plays now or next; null once out or finished. */
  open: Slot | null
  /** The participant's seat in `open`. */
  seat: Seat | null
  /** Finished matches and byes, in play order. */
  played: ReadonlyArray<Slot>
}>

/**
 * Where one participant stands in the bracket right now. A participant sits in at most one undecided slot at
 * a time, and slot numbers follow play order.
 */
export function bracketPath<Slot extends PathSlot>(
  slots: ReadonlyArray<Slot>,
  participantId: TournamentParticipantId,
): BracketPath<Slot> {
  const mine = slots.filter((slot) => seatOf(slot, participantId) !== null)
  const open = mine.find((slot) => ['live', 'ready', 'waiting'].includes(slotPhase(slot))) ?? null

  return {
    open,
    seat: open && seatOf(open, participantId),
    played: mine.filter((slot) => ['completed', 'bye'].includes(slotPhase(slot))),
  }
}

export function seatOf(
  slot: Pick<TournamentSlot, 'sides'>,
  participantId: TournamentParticipantId,
): Seat | null {
  return (
    (['A', 'B'] as const).find((seat) => {
      const side = slot.sides[seat]

      return side.kind === 'participant' && side.participantId === participantId
    }) ?? null
  )
}

/**
 * Every participant who can still arrive on a side, by following open sides back to their source slots, in
 * first-seen order. Double elimination paths reconverge, so a participant reachable both ways appears once.
 * The loser of a slot with a bye is itself a bye, so it brings no one.
 */
export function sideCandidates(
  slots: ReadonlyArray<Pick<TournamentSlot, 'sides'>>,
  side: SlotSide,
): ReadonlyArray<TournamentParticipantId> {
  if (side.kind === 'participant') return [side.participantId]

  if (side.kind === 'bye') return []
  const source = slots[side.fromSlot - 1].sides
  const a = sideCandidates(slots, source.A)
  const b = sideCandidates(slots, source.B)

  return side.outcome === 'loser' && (a.length === 0 || b.length === 0) ? [] : [...new Set([...a, ...b])]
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
  columns: ReadonlyArray<
    Readonly<{
      roundKey: BracketRoundKey
      section: BracketSection
      slotNumbers: ReadonlyArray<number>
      x: number
    }>
  >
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

  const placeOf = (slotNumber: number) => {
    const place = grid.get(slotNumber)

    if (!place) throw new Error(`Slot ${slotNumber} is not on the sheet yet`)

    return place
  }

  for (const round of rounds)
    for (const [index, n] of round.slotNumbers.entries()) {
      const all = feeders.get(n) ?? []
      const same = all.filter((f) => side(f) === side(n))
      const drawn = same.length ? same : all

      if (!drawn.length) {
        grid.set(n, { column: 0, row: index })
        continue
      }

      const placed = drawn.map(placeOf)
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
      slotNumbers: r.slotNumbers,
      x: x(placeOf(r.slotNumbers[0]).column),
    })),
    edges,
  }
}

export function sheetBox({ boxes }: Pick<SheetLayout, 'boxes'>, slotNumber: number) {
  const box = boxes.get(slotNumber)

  if (!box) throw new Error(`Slot ${slotNumber} is not on the sheet`)

  return box
}
