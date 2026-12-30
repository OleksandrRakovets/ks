/** What anyone with the link reads. It must stay free of organizer decisions, so import only definitions. */
import {
  type EvaluatedTournament,
  getBracketTemplate,
  type MatchScoreProjection,
  slotAt,
} from '@ks/competition/definitions'
import type { MatchId, NonNegativeInteger } from '@ks/core'
import { isPointsRace, registry } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'

import type { TournamentSnapshot } from './storage/records'

export type LiveScore = Readonly<{ score: MatchScoreProjection; latestSeq: NonNegativeInteger }>

/**
 * A published registration: only who has entered. The format, draw and targets can still change, so
 * none of them leave the server, and nothing evaluates a bracket nobody may see yet.
 */
export function projectPublicRegistration(tournament: TournamentSnapshot, locale: SupportedLocale) {
  const { tournamentId, revision, title, gameKey, participantMode } = tournament

  return {
    status: 'registration',
    tournamentId,
    revision,
    title,
    gameKey,
    gameTitle: registry[gameKey].meta.title[locale],
    participantMode,
    participants: tournament.participants.map(
      ({ participantId, displayName, memberNames }) => ({ participantId, displayName, memberNames }) as const,
    ),
  } as const
}

export function projectPublicTournament(
  tournament: TournamentSnapshot,
  evaluated: EvaluatedTournament,
  locale: SupportedLocale,
  scores: ReadonlyMap<MatchId, LiveScore>,
) {
  const {
    tournamentId,
    revision,
    title,
    gameKey,
    participantMode,
    bracketFormat,
    status,
    drawSeeds,
    finalScores,
  } = tournament

  const template = getBracketTemplate(bracketFormat)

  const slots = (evaluated.bracket?.slots ?? []).map(({ slotNumber, roundKey, status, sides, winnerSide }) => {
    const { winnerTo, loserTo } = slotAt(template.slots, slotNumber)
    const row = tournament.slots.find((slot) => slot.slotNumber === slotNumber)
    const liveMatchId = row?.liveMatchId ?? null
    const live = liveMatchId !== null ? scores.get(liveMatchId) : undefined
    const liveScore = live?.score ?? null
    // A console score saved during play is public only where no Live Match shows one.
    const saved = row && (row.winnerSide !== null || liveMatchId === null) ? row : undefined

    const final =
      row?.resultSource === 'live' && liveMatchId !== null ? finalScores.get(liveMatchId) : undefined

    return {
      slotNumber,
      roundKey,
      status,
      sides,
      winnerSide,
      winnerTo,
      loserTo,
      liveScore,
      // Orders this score against the ones the live feed pushes.
      liveSeq: live?.latestSeq ?? null,
      liveMatchId: row?.liveMatchId ?? null,
      tableLabel: row?.tableLabel ?? null,
      resultSource: row?.resultSource ?? null,
      framesWonBySeat:
        saved && saved.framesWonA !== null && saved.framesWonB !== null
          ? ({ A: saved.framesWonA, B: saved.framesWonB } as const)
          : (liveScore?.framesWonBySeat ?? null),
      manualFrames: saved?.manualFrames ?? null,
      // A points race's one frame: the Live Match's stored result, else what the console saved.
      points: isPointsRace(gameKey)
        ? final
          ? final.singleFramePointsBySeat
          : (saved?.manualFrames?.[0] ?? null)
        : null,
      // With no result, a start time alone means play scored only in the console.
      startedAt: row?.startedAt ?? null,
      // Orders finished slots in the schedule, newest first.
      endedAt: row?.endedAt ?? null,
    } as const
  })

  return {
    tournamentId,
    revision,
    title,
    gameKey,
    gameTitle: registry[gameKey].meta.title[locale],
    participantMode,
    bracketFormat,
    status,
    template,
    participants: tournament.participants.map(
      ({ participantId, displayName, memberNames }) =>
        ({
          participantId,
          displayName,
          memberNames,
          seed: drawSeeds ? drawSeeds.indexOf(participantId) + 1 : null,
        }) as const,
    ),
    slots,
    standings: evaluated.bracket?.standings ?? [],
  } as const
}
