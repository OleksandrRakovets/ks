import type { StrilaColoredBall } from '../definitions'

export function computeStrilaObjectBalls(
  coloredBallsOnTable: ReadonlyArray<StrilaColoredBall>,
): Array<StrilaColoredBall> {
  if (coloredBallsOnTable.length <= 1) return [...coloredBallsOnTable]

  if (coloredBallsOnTable.length === 2) return coloredBallsOnTable.slice(0, 1)

  return coloredBallsOnTable.slice(0, 2)
}
