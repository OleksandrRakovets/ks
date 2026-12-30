import type { MatchStateFor } from '@ks/competition/definitions'
import type { HydratedMatchParticipants, InstantPresentation } from '@ks/core'
import type { GameKey, GameResult } from '@ks/gameplay/definitions'

import type { MatchReadFacts, ReadMatchResult, ResultScores } from './contract'
import type { MatchRoomClient } from './match-room'

export function presentFinishedMatch<K extends GameKey>(
  match: Pick<
    Extract<Awaited<ReturnType<MatchRoomClient['getControls']>>, { _tag: 'finalizing' }>,
    'state' | 'gameResult' | 'latestSeq' | 'endedAt'
  > & { state: MatchStateFor<K> & { status: 'finished' } },
  participants: HydratedMatchParticipants,
  endedAt: InstantPresentation,
  now: InstantPresentation,
): Extract<ReadMatchResult<K>, { ok: true; lifecycle: 'finished' }> {
  const finished: Extract<ReadMatchResult<K>, { ok: true; lifecycle: 'finished' }> = {
    ...projectMatchFacts(match.state, match.latestSeq, participants),
    lifecycle: 'finished',
    winnerSeat: match.state.winnerSeat,
    resultScores: projectResultScores(match.state, match.gameResult),
    endedAtIso: endedAt.isoString,
    endedAtTime: endedAt.time,
    endedAtDate: endedAt.date,
    endedAtIsToday: isSameLocalDate(endedAt, now),
  }

  return match.state.gameConfiguration === undefined
    ? finished
    : { ...finished, gameConfiguration: match.state.gameConfiguration }
}

export function projectMatchFacts<K extends GameKey>(
  state: MatchStateFor<K>,
  latestSeq: number,
  participants: HydratedMatchParticipants,
): Omit<MatchReadFacts<K>, 'lifecycle' | 'winnerSeat'> {
  let representedFrame: MatchReadFacts<K>['representedFrame'] = null

  if (state.currentFrameIndex !== 0) {
    const frame = state.frames.find((frame) => frame.frameIndex === state.currentFrameIndex)

    if (frame === undefined) throw new Error('Missing represented Match frame')
    representedFrame = { frameIndex: frame.frameIndex, pointsBySeat: frame.pointsBySeat }
  }

  return {
    ok: true,
    matchId: state.matchId,
    gameKey: state.gameKey,
    latestSeq,
    participants,
    targets: state.targets,
    framesWonBySeat: state.framesWonBySeat,
    representedFrame,
  }
}

function projectResultScores(state: MatchStateFor<GameKey>, gameResult: GameResult | null): ResultScores {
  return gameResult?.gameKey === 'free-pyramid-long'
    ? {
        kind: 'racks',
        rows: gameResult.racks.map((rack) => ({ index: rack.rackNumber, score: rack.scoreBySeat })),
      }
    : {
        kind: 'frames',
        rows: state.frames.map((frame) => ({ index: frame.frameIndex, score: frame.pointsBySeat })),
      }
}

export function isSameLocalDate(left: InstantPresentation, right: InstantPresentation): boolean {
  return (
    left.date.year === right.date.year &&
    left.date.month === right.date.month &&
    left.date.day === right.date.day
  )
}
