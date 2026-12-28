import { canChangeSlotOutcome } from '@ks/competition'
import {
  evaluateTournament,
  getBracketTemplate,
  type MatchScoreProjection,
  slotCriticalDepth,
  sortReadySlotsForDispatch,
} from '@ks/competition/definitions'
import { type MatchId, opponentOf, type TournamentEntrantId } from '@ks/core'
import { registry } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'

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
  scores: ReadonlyMap<MatchId, MatchScoreProjection>,
) {
  const { matches, entrants, ...metadata } = tournament
  const template = getBracketTemplate(tournament.bracketFormat)
  const evaluated = evaluateTournament(tournament)
  const lastFinishedAt = new Map<TournamentEntrantId, number>()

  const slots = (evaluated.bracket?.slots ?? []).map((slot) => {
    const slotNumber = slot.slotNumber
    const { winnerTo, loserTo } = template.slots[slotNumber - 1]!
    const row = matches.find((match) => match.slotNumber === slotNumber)

    if (row?.endedAt != null) {
      for (const side of Object.values(slot.sides)) {
        if (side.kind !== 'entrant') continue
        const previous = lastFinishedAt.get(side.entrantId) ?? 0
        lastFinishedAt.set(side.entrantId, Math.max(previous, row.endedAt))
      }
    }

    const liveScore = row?.liveMatchId ? (scores.get(row.liveMatchId) ?? null) : null

    return {
      ...slot,
      winnerTo,
      loserTo,
      liveScore,
      liveMatchId: row?.liveMatchId ?? null,
      tableLabel: row?.tableLabel ?? null,
      resultSource: row?.resultSource ?? null,
      framesWonBySeat: row?.winnerSide
        ? ({ A: row.framesWonA!, B: row.framesWonB! } as const)
        : (liveScore?.framesWonBySeat ?? null),
      manualFrames: row?.manualFrames ?? null,
      effectiveTargets: targets(tournament, slotNumber, row),
      startedAt: row?.startedAt ?? null,
      endedAt: row?.endedAt ?? null,
      canChangeOutcome: canChangeSlotOutcome(evaluated, slotNumber),
    } as const
  })

  const readySlots =
    evaluated.bracket && tournament.status === 'active'
      ? sortReadySlotsForDispatch(tournament.bracketFormat, evaluated.bracket)
      : []

  const dispatchQueue = readySlots.flatMap(({ slotNumber }) => {
    const slot = slots[slotNumber - 1]!

    if (evaluated.slots[slotNumber - 1]?.phase !== 'ready') return []

    const unblocksWaitingSlot = [slot.winnerTo, slot.loserTo].some((to) => {
      if (to.kind !== 'slot') return false
      const next = slots[to.slot - 1]!

      return next.status === 'waiting' && next.sides[opponentOf(to.side)].kind !== 'pending'
    })

    const waitStarts: number[] = []

    for (const side of Object.values(slot.sides)) {
      if (side.kind !== 'entrant') continue
      const waitingSince = lastFinishedAt.get(side.entrantId) ?? tournament.startedAt

      if (waitingSince !== null) waitStarts.push(waitingSince)
    }

    return [
      {
        ...slot,
        criticalDepth: slotCriticalDepth(tournament.bracketFormat, slotNumber),
        unblocksWaitingSlot,
        longestWaitMs: waitStarts.length ? Math.max(0, now - Math.min(...waitStarts)) : null,
      } as const,
    ]
  })

  return {
    ...metadata,
    gameTitle: registry[tournament.gameKey].meta.title[locale],
    template,
    entrants: entrants.map(
      (entrant) =>
        ({
          ...entrant,
          seed: tournament.drawSeeds ? tournament.drawSeeds.indexOf(entrant.entrantId) + 1 : null,
        }) as const,
    ),
    slots,
    dispatchQueue,
    standings: (evaluated.bracket?.standings ?? []).map((standing) => {
      const { displayName, memberNames } = entrants.find(
        (entrant) => entrant.entrantId === standing.entrantId,
      )!

      return { ...standing, displayName, memberNames } as const
    }),
  } as const
}
