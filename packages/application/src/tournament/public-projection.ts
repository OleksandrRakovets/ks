/** What anyone with the link reads. It must stay free of organizer decisions, so import only definitions. */
import {
  type EvaluatedTournament,
  getBracketTemplate,
  type MatchScoreProjection,
  sortReadySlotsForDispatch,
} from '@ks/competition/definitions'
import type { MatchId } from '@ks/core'
import { registry } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'

import type { TournamentSnapshot } from './storage/records'

export function projectPublicTournament(
  tournament: TournamentSnapshot,
  evaluated: EvaluatedTournament,
  locale: SupportedLocale,
  scores: ReadonlyMap<MatchId, MatchScoreProjection>,
) {
  const { tournamentId, title, gameKey, entrantMode, bracketFormat, status, drawSeeds } = tournament
  const template = getBracketTemplate(bracketFormat)

  const slots = (evaluated.bracket?.slots ?? []).map(({ slotNumber, roundKey, status, sides, winnerSide }) => {
    const { winnerTo, loserTo } = template.slots[slotNumber - 1]!
    const row = tournament.matches.find((match) => match.slotNumber === slotNumber)
    const liveMatchId = row?.liveMatchId ?? null
    const liveScore = liveMatchId !== null ? (scores.get(liveMatchId) ?? null) : null

    return {
      slotNumber,
      roundKey,
      status,
      sides,
      winnerSide,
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
      // With no result, a start time alone means play scored only in the console.
      startedAt: row?.startedAt ?? null,
    } as const
  })

  // Slots waiting for a table, in the order they should get one.
  const readySlotNumbers =
    evaluated.bracket && status === 'active'
      ? sortReadySlotsForDispatch(bracketFormat, evaluated.bracket).flatMap(({ slotNumber }) =>
          evaluated.slots[slotNumber - 1]?.phase === 'ready' ? [slotNumber] : [],
        )
      : []

  return {
    tournamentId,
    title,
    gameKey,
    gameTitle: registry[gameKey].meta.title[locale],
    entrantMode,
    bracketFormat,
    status,
    template,
    entrants: tournament.entrants.map(
      ({ entrantId, displayName, memberNames }) =>
        ({
          entrantId,
          displayName,
          memberNames,
          seed: drawSeeds ? drawSeeds.indexOf(entrantId) + 1 : null,
        }) as const,
    ),
    slots,
    readySlotNumbers,
    standings: evaluated.bracket?.standings ?? [],
  } as const
}
