/** The organizer console's view: the public one plus targets, undo eligibility and dispatch metrics. */
import { canChangeSlotOutcome } from '@ks/competition'
import {
  evaluateTournament,
  getBracketTemplate,
  slotCriticalDepth,
  sortReadySlotsForDispatch,
} from '@ks/competition/definitions'
import { type MatchId, opponentOf, type TournamentEntrantId } from '@ks/core'
import type { SupportedLocale } from '@ks/i18n'

import { type LiveScore, projectPublicTournament } from './public-projection'
import type { SlotRecord, TournamentSnapshot } from './storage/records'

export function targets(tournament: TournamentSnapshot, slotNumber: number, row?: SlotRecord) {
  const round = getBracketTemplate(tournament.bracketFormat).slots[slotNumber - 1]!.roundKey

  return {
    matchTargetFrames: row?.targetFramesOverride ?? tournament.roundTargets[round]!,
    frameTargetPointsBySeat: row?.frameTargetsOverride ?? {
      A: tournament.defaultFrameTargetPoints,
      B: tournament.defaultFrameTargetPoints,
    },
  } as const
}

export function projectTournament(
  tournament: TournamentSnapshot,
  locale: SupportedLocale,
  now: number,
  scores: ReadonlyMap<MatchId, LiveScore>,
) {
  const { matches, entrants, ...metadata } = tournament
  const evaluated = evaluateTournament(tournament)
  const view = projectPublicTournament(tournament, evaluated, locale, scores)

  // Slots waiting for a table, in the order they should get one.
  const readySlotNumbers =
    evaluated.bracket && tournament.status === 'active'
      ? sortReadySlotsForDispatch(tournament.bracketFormat, evaluated.bracket).flatMap(({ slotNumber }) =>
          evaluated.slots[slotNumber - 1]?.phase === 'ready' ? [slotNumber] : [],
        )
      : []

  const lastFinishedAt = new Map<TournamentEntrantId, number>()

  const slots = view.slots.map((slot) => {
    const slotNumber = slot.slotNumber
    const row = matches.find((match) => match.slotNumber === slotNumber)

    if (row !== undefined && row.endedAt !== null) {
      for (const side of Object.values(slot.sides)) {
        if (side.kind !== 'entrant') continue
        const previous = lastFinishedAt.get(side.entrantId) ?? 0
        lastFinishedAt.set(side.entrantId, Math.max(previous, row.endedAt))
      }
    }

    return {
      ...evaluated.bracket!.slots[slotNumber - 1]!,
      ...slot,
      effectiveTargets: targets(tournament, slotNumber, row),
      endedAt: row?.endedAt ?? null,
      canChangeOutcome: canChangeSlotOutcome(evaluated, slotNumber),
    } as const
  })

  const dispatchQueue = readySlotNumbers.map((slotNumber) => {
    const slot = slots[slotNumber - 1]!

    const unblocksWaitingSlot = [slot.winnerTo, slot.loserTo].some((to) => {
      if (to.kind !== 'slot') return false
      const next = slots[to.slot - 1]!

      return next.status === 'waiting' && next.sides[opponentOf(to.side)].kind !== 'pending'
    })

    const waitStarts: Array<number> = []

    for (const side of Object.values(slot.sides)) {
      if (side.kind !== 'entrant') continue
      const waitingSince = lastFinishedAt.get(side.entrantId) ?? tournament.startedAt

      if (waitingSince !== null) waitStarts.push(waitingSince)
    }

    return {
      ...slot,
      criticalDepth: slotCriticalDepth(tournament.bracketFormat, slotNumber),
      unblocksWaitingSlot,
      longestWaitMs: waitStarts.length ? Math.max(0, now - Math.min(...waitStarts)) : null,
    } as const
  })

  return {
    ...metadata,
    ...view,
    entrants: view.entrants.map((entrant, index) => ({ ...entrants[index]!, ...entrant }) as const),
    slots,
    dispatchQueue,
    standings: view.standings.map((standing) => {
      const { displayName, memberNames } = entrants.find(
        (entrant) => entrant.entrantId === standing.entrantId,
      )!

      return { ...standing, displayName, memberNames } as const
    }),
  } as const
}
