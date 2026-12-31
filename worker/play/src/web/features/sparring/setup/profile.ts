import type { BySeatNumber } from '@ks/core'
import { type GameKey, isPointsRace, registry } from '@ks/gameplay/definitions'

export type RackRolloverOption = 14 | 15

export type MatchCreateProfile = {
  gameKey: GameKey
  defaultFrameTargetPointsBySeat: BySeatNumber
  maxFrameTargetPoints: number
  matchTargetFrames:
    | { mode: 'editable'; defaultValue: number; maxValue: number }
    | { mode: 'fixed'; fixedValue: number }
  rackRollover?: {
    defaultValue: RackRolloverOption
    options: Array<RackRolloverOption>
  }
}

export function createProfileForGame(gameKey: GameKey): MatchCreateProfile {
  const { defaultFrameTargetPointsBySeat, maxFrameTargetPoints } = registry[gameKey].meta

  return {
    gameKey,
    defaultFrameTargetPointsBySeat,
    maxFrameTargetPoints,
    matchTargetFrames: isPointsRace(gameKey)
      ? { mode: 'fixed', fixedValue: 1 }
      : { mode: 'editable', defaultValue: 3, maxValue: 20 },
    ...(gameKey === 'free-pyramid-long' ? { rackRollover: { defaultValue: 14, options: [14, 15] } } : null),
  }
}
