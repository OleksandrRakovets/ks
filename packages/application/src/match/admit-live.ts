import type { MatchId } from '@ks/core'

import type { MatchCatalog, MatchLiveAdmission } from './contract'

export async function admitMatchLive(catalog: MatchCatalog, matchId: MatchId): Promise<MatchLiveAdmission> {
  const entry = await catalog.find(matchId)

  if (!entry || entry.status === 'discarded') return { _tag: 'unknown' }

  if (entry.status === 'finished') return { _tag: 'finished' }

  if (entry.status === 'creating') throw new Error('Creating Match cannot be admitted to the live transport')

  return { _tag: 'admitted' }
}
