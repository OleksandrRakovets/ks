import type { MatchId, TournamentId } from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'
import type { SupportedLocale } from '@ks/i18n'

import { localizedPath } from '@/i18n'

export function tournamentUrl(tournamentId: TournamentId, locale: SupportedLocale): string {
  return localizedPath(`/tournaments/${tournamentId}/`, locale)
}

export function tournamentMatchUrl(
  tournamentId: TournamentId,
  gameKey: GameKey,
  matchId: MatchId,
  locale: SupportedLocale,
): string {
  return localizedPath(`/tournaments/${tournamentId}/match/${gameKey}/${matchId}/`, locale)
}
