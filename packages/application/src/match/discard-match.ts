import type { MatchId } from '@ks/core'
import type { GameKey } from '@ks/gameplay/definitions'

import type { DiscardMatchResult, MatchCatalog } from './contract'
import type { MatchLifecycleDependencies } from './match-lifecycle'

/** Soft-deletes an Active Match; a repeat after a failed D1 write completes it without archiving history. */
export async function discardMatch(
  deps: MatchLifecycleDependencies,
  catalog: MatchCatalog,
  matchId: MatchId,
  expectedGameKey: GameKey,
): Promise<DiscardMatchResult> {
  const entry = await catalog.find(matchId)

  if (!entry || entry.gameKey !== expectedGameKey || entry.status === 'creating')
    return { ok: false, reason: 'unknown-match' }

  if (entry.status === 'discarded') return { ok: true }

  if (entry.status === 'finished') return { ok: false, reason: 'match-locked' }

  const result = await deps.matchRoomClient(matchId).discard()

  if (result._tag === 'finalizing') return { ok: false, reason: 'match-locked' }

  await catalog.discard(matchId, result.endedAt)

  return { ok: true }
}
