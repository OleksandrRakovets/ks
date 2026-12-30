/** The organizer console's view: the public one plus targets, undo eligibility and dispatch metrics. */
import { canChangeSlotOutcome, decideTournamentCommand } from '@ks/competition'
import {
  evaluateTournament,
  getBracketTemplate,
  slotAt,
  slotCriticalDepth,
  sortReadySlotsForDispatch,
} from '@ks/competition/definitions'
import { type BySeatNumber, type MatchId, opponentOf, type Seat, type TournamentParticipantId } from '@ks/core'
import type { SupportedLocale } from '@ks/i18n'

import { type LiveScore, projectPublicTournament } from './public-projection'
import { participantRecord, type SlotRecord, type TournamentSnapshot } from './storage/records'

export function targets(tournament: TournamentSnapshot, slotNumber: number, row?: SlotRecord) {
  const round = slotAt(getBracketTemplate(tournament.bracketFormat).slots, slotNumber).roundKey
  const matchTargetFrames = row?.targetFramesOverride ?? tournament.roundTargets[round]

  if (matchTargetFrames === undefined) throw new Error(`Missing ${round} target in ${tournament.tournamentId}`)

  return {
    matchTargetFrames,
    frameTargetPointsBySeat: row?.frameTargetsOverride ?? {
      A: tournament.defaultFrameTargetPoints,
      B: tournament.defaultFrameTargetPoints,
    },
  } as const
}

/** The frame score a slot row holds, whether still being played or already a result. */
export function savedScore(row: SlotRecord | undefined) {
  if (!row || row.framesWonA === null || row.framesWonB === null) return null

  return {
    framesWonBySeat: { A: row.framesWonA, B: row.framesWonB },
    manualFrames: row.manualFrames,
  } as const
}

export function projectTournament(
  tournament: TournamentSnapshot,
  locale: SupportedLocale,
  now: number,
  scores: ReadonlyMap<MatchId, LiveScore>,
) {
  // The public view carries each finished Match's points on its slot.
  const { slots: slotRecords, finalScores: _, ...metadata } = tournament
  const evaluated = evaluateTournament(tournament)
  const view = projectPublicTournament(tournament, evaluated, locale, scores)

  // Slots waiting for a table, in the order they should get one.
  const readySlotNumbers =
    evaluated.bracket && tournament.status === 'active'
      ? sortReadySlotsForDispatch(tournament.bracketFormat, evaluated.bracket).flatMap(({ slotNumber }) =>
          evaluated.slots[slotNumber - 1]?.phase === 'ready' ? [slotNumber] : [],
        )
      : []

  const bracketSlots = evaluated.bracket?.slots ?? []
  const lastFinishedAt = new Map<TournamentParticipantId, number>()

  const slots = view.slots.map((slot) => {
    const slotNumber = slot.slotNumber
    const row = slotRecords.find((record) => record.slotNumber === slotNumber)

    if (row !== undefined && row.endedAt !== null) {
      for (const side of Object.values(slot.sides)) {
        if (side.kind !== 'participant') continue
        const previous = lastFinishedAt.get(side.participantId) ?? 0
        lastFinishedAt.set(side.participantId, Math.max(previous, row.endedAt))
      }
    }

    const effectiveTargets = targets(tournament, slotNumber, row)
    const play = slotAt(evaluated.slots, slotNumber)
    const score = savedScore(row)

    return {
      ...slotAt(bracketSlots, slotNumber),
      ...slot,
      effectiveTargets,
      // Unlike framesWonBySeat, never the Live Match's own score: what the organizer saved.
      savedScore: score,
      // Whether the organizer can finish this play now, judged on the saved score.
      finish:
        play.phase === 'playing'
          ? decideTournamentCommand(evaluated, {
              type: 'finish',
              slotNumber,
              ...(play.mode === 'live'
                ? { liveMatchId: play.liveMatchId }
                : { consoleStartedAt: play.startedAt }),
              saved: score,
              seen: score,
              matchTargetFrames: effectiveTargets.matchTargetFrames,
            })
          : null,
      endedAt: row?.endedAt ?? null,
      canChangeOutcome: canChangeSlotOutcome(evaluated, slotNumber),
    } as const
  })

  const { startedAt } = tournament

  // Only a started tournament has ready slots.
  const dispatchQueue =
    startedAt === null
      ? []
      : readySlotNumbers.map((slotNumber) => {
          const slot = slotAt(slots, slotNumber)

          const unblocksWaitingSlot = [slot.winnerTo, slot.loserTo].some((to) => {
            if (to.kind !== 'slot') return false
            const next = slotAt(slots, to.slot)

            return next.status === 'waiting' && next.sides[opponentOf(to.side)].kind !== 'pending'
          })

          // A pair waits since its own last match ended. A bye is no match, so until a first one it waits from the start.
          const waitedMs = (seat: Seat) => {
            const side = slot.sides[seat]
            const since = side.kind === 'participant' ? lastFinishedAt.get(side.participantId) : undefined

            return Math.max(0, now - (since ?? startedAt))
          }

          const waitMsBySeat: BySeatNumber = { A: waitedMs('A'), B: waitedMs('B') }

          return {
            ...slot,
            criticalDepth: slotCriticalDepth(tournament.bracketFormat, slotNumber),
            unblocksWaitingSlot,
            waitMsBySeat,
          } as const
        })

  return {
    ...metadata,
    ...view,
    participants: view.participants.map(
      (participant) =>
        ({ ...participantRecord(tournament, participant.participantId), ...participant }) as const,
    ),
    slots,
    dispatchQueue,
    standings: view.standings.map((standing) => {
      const { displayName, memberNames } = participantRecord(tournament, standing.participantId)

      return { ...standing, displayName, memberNames } as const
    }),
  } as const
}
