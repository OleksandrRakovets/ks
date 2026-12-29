import {
  BySeatNumber,
  FrameOutcome,
  GameConfiguration,
  MatchTargets,
  opponentOf,
  PositiveInteger,
  Seat,
} from '@ks/core'
import * as v from 'valibot'
import { assign, initialTransition, setup, type SnapshotFrom, transition } from 'xstate'

import { MatchConfig } from './definitions'

const MatchPhase = v.picklist(['between-frames', 'frame-in-progress', 'finished'])

export type MatchPhase = v.InferOutput<typeof MatchPhase>

export const MatchMachineCheckpoint = v.pipe(
  v.strictObject({
    value: MatchPhase,
    context: v.pipe(
      v.strictObject({
        config: v.pipe(
          v.strictObject({
            ...MatchConfig.entries,
            targets: v.pipe(
              v.strictObject({
                ...MatchTargets.entries,
                frameTargetPointsBySeat: v.pipe(
                  v.strictObject(MatchTargets.entries.frameTargetPointsBySeat.entries),
                  v.readonly(),
                ),
              }),
              v.readonly(),
            ),
            gameConfiguration: v.optional(v.pipe(v.strictObject(GameConfiguration.entries), v.readonly())),
          }),
          v.readonly(),
        ),
        completedFrames: v.pipe(
          v.array(
            v.pipe(
              v.strictObject({
                frameIndex: PositiveInteger,
                breakerSeat: Seat,
                outcome: v.pipe(
                  v.strictObject({
                    ...FrameOutcome.entries,
                    score: v.pipe(v.strictObject(BySeatNumber.entries), v.readonly()),
                  }),
                  v.readonly(),
                ),
              }),
              v.readonly(),
            ),
          ),
          v.readonly(),
        ),
        framesWonBySeat: v.pipe(v.strictObject(BySeatNumber.entries), v.readonly()),
        nextFrameIndex: PositiveInteger,
        activeFrame: v.nullable(
          v.pipe(v.strictObject({ frameIndex: PositiveInteger, breakerSeat: Seat }), v.readonly()),
        ),
        winnerSeat: v.nullable(Seat),
      }),
      v.readonly(),
    ),
  }),
  v.readonly(),
)

export type MatchMachineCheckpoint = v.InferOutput<typeof MatchMachineCheckpoint>

type CompletedFrame = MatchMachineCheckpoint['context']['completedFrames'][number]

type ActiveFrame = NonNullable<MatchMachineCheckpoint['context']['activeFrame']>

type MatchLifecycleStateBase = {
  readonly config: MatchConfig
  readonly completedFrames: ReadonlyArray<CompletedFrame>
  readonly framesWonBySeat: BySeatNumber
}

export type MatchLifecycleState =
  | (MatchLifecycleStateBase & {
      readonly phase: 'between-frames'
      readonly nextFrameIndex: number
    })
  | (MatchLifecycleStateBase & {
      readonly phase: 'frame-in-progress'
      readonly nextFrameIndex: number
      readonly activeFrame: ActiveFrame
    })
  | (MatchLifecycleStateBase & {
      readonly phase: 'finished'
      readonly winnerSeat: Seat
    })

export type MatchLifecycleEvent = {
  readonly type: 'frame.completed'
  readonly frameIndex: number
  readonly outcome: FrameOutcome
}

const MatchMachine = setup({
  types: {
    // SAFETY: XState reads this assertion value only to capture the declared context contract.
    context: {} as MatchMachineCheckpoint['context'],
    // SAFETY: XState reads this assertion value only to capture the declared event contract.
    events: {} as MatchLifecycleEvent,
    // SAFETY: XState reads this assertion value only to capture the declared input contract.
    input: {} as MatchConfig,
  },
  guards: {
    isValidFrameComplete: ({ context, event }) => context.activeFrame?.frameIndex === event.frameIndex,
    isMatchWinningFrameComplete: ({ context, event }) => {
      if (context.activeFrame?.frameIndex !== event.frameIndex) return false
      const nextWins = winsAfterOutcome(context.framesWonBySeat, event.outcome)

      return isMatchTargetReached(nextWins, context.config.targets.matchTargetFrames, event.outcome.winnerSeat)
    },
  },
  actions: {
    activateFrame: assign(({ context }) => ({
      activeFrame: {
        frameIndex: context.nextFrameIndex,
        breakerSeat: expectedBreakerSeat(context.config, context.nextFrameIndex),
      },
    })),
    recordCompletedFrame: assign(({ context, event }) => {
      const activeFrame = context.activeFrame

      if (!activeFrame) throw new Error('No active frame to complete')

      const { outcome } = event

      return {
        completedFrames: [
          ...context.completedFrames,
          {
            frameIndex: activeFrame.frameIndex,
            breakerSeat: activeFrame.breakerSeat,
            outcome,
          },
        ],
        framesWonBySeat: winsAfterOutcome(context.framesWonBySeat, outcome),
        activeFrame: null,
        nextFrameIndex: context.nextFrameIndex + 1,
      }
    }),
    setWinner: assign(({ event }) => ({ winnerSeat: event.outcome.winnerSeat })),
  },
}).createMachine({
  id: 'match',
  initial: 'between-frames',
  context: ({ input }) => ({
    config: input,
    completedFrames: [],
    framesWonBySeat: { A: 0, B: 0 },
    nextFrameIndex: 1,
    activeFrame: null,
    winnerSeat: null,
  }),
  states: {
    'between-frames': {
      always: {
        target: 'frame-in-progress',
        actions: 'activateFrame',
      },
    },
    'frame-in-progress': {
      on: {
        'frame.completed': [
          {
            guard: 'isMatchWinningFrameComplete',
            target: 'finished',
            actions: ['recordCompletedFrame', 'setWinner'],
          },
          {
            guard: 'isValidFrameComplete',
            target: 'between-frames',
            actions: 'recordCompletedFrame',
          },
        ],
      },
    },
    finished: {
      type: 'final',
    },
  },
})

export type MatchSnapshot = SnapshotFrom<typeof MatchMachine>

export function createInitialSnapshot(config: MatchConfig): MatchSnapshot {
  const [snapshot] = initialTransition(MatchMachine, config)

  return snapshot
}

export function restoreLifecycleSnapshot(checkpoint: MatchMachineCheckpoint): MatchSnapshot {
  const { value, context } = checkpoint

  if (value === 'between-frames') throw new Error('Cannot restore a transient match phase')

  const wins = { A: 0, B: 0 }

  for (const [index, frame] of context.completedFrames.entries()) {
    if (
      frame.frameIndex !== index + 1 ||
      frame.breakerSeat !== expectedBreakerSeat(context.config, frame.frameIndex)
    )
      throw new Error('Invalid completed frame sequence')
    wins[frame.outcome.winnerSeat]++
  }

  if (
    wins.A !== context.framesWonBySeat.A ||
    wins.B !== context.framesWonBySeat.B ||
    context.nextFrameIndex !== context.completedFrames.length + 1 ||
    (value === 'frame-in-progress') !== (context.activeFrame !== null) ||
    (context.activeFrame !== null &&
      (context.activeFrame.frameIndex !== context.nextFrameIndex ||
        context.activeFrame.breakerSeat !== expectedBreakerSeat(context.config, context.nextFrameIndex))) ||
    (value === 'finished') !== (context.winnerSeat !== null) ||
    (value === 'finished' &&
      (context.winnerSeat === null ||
        wins[context.winnerSeat] < context.config.targets.matchTargetFrames ||
        context.completedFrames.at(-1)?.outcome.winnerSeat !== context.winnerSeat)) ||
    (value !== 'finished' &&
      (wins.A >= context.config.targets.matchTargetFrames ||
        wins.B >= context.config.targets.matchTargetFrames))
  )
    throw new Error('Inconsistent match lifecycle checkpoint')

  return MatchMachine.resolveState({ value, context })
}

export function deriveLifecycleState(snapshot: MatchSnapshot): MatchLifecycleState {
  const phase = getMatchPhase(snapshot)
  const context = snapshot.context

  const base = {
    config: context.config,
    completedFrames: context.completedFrames,
    framesWonBySeat: context.framesWonBySeat,
  }

  switch (phase) {
    case 'between-frames':
      return {
        ...base,
        phase,
        nextFrameIndex: context.nextFrameIndex,
      }
    case 'frame-in-progress':
      if (!context.activeFrame) throw new Error('Frame in progress without an active frame')

      return {
        ...base,
        phase,
        nextFrameIndex: context.nextFrameIndex,
        activeFrame: context.activeFrame,
      }
    case 'finished':
      if (context.winnerSeat === null) throw new Error('Finished match without a winner')

      return {
        ...base,
        phase,
        winnerSeat: context.winnerSeat,
      }
  }

  throw new Error('Unsupported match phase')
}

export function sendLifecycleEvent(snapshot: MatchSnapshot, event: MatchLifecycleEvent): MatchSnapshot {
  const phase = getMatchPhase(snapshot)

  if (!snapshot.can(event)) {
    throw new Error(`Invalid match lifecycle event ${event.type} in phase ${phase}`)
  }

  const [nextSnapshot] = transition(MatchMachine, snapshot, event)

  if (nextSnapshot === snapshot) {
    throw new Error(`Invalid match lifecycle event ${event.type} in phase ${phase}`)
  }

  return nextSnapshot
}

function getMatchPhase(snapshot: MatchSnapshot): MatchPhase {
  return v.parse(MatchPhase, snapshot.value)
}

function expectedBreakerSeat(config: MatchConfig, frameIndex: number): Seat {
  return frameIndex % 2 === 1 ? config.firstBreakerSeat : opponentOf(config.firstBreakerSeat)
}

function winsAfterOutcome(framesWonBySeat: BySeatNumber, outcome: FrameOutcome): BySeatNumber {
  return {
    A: framesWonBySeat.A + (outcome.winnerSeat === 'A' ? 1 : 0),
    B: framesWonBySeat.B + (outcome.winnerSeat === 'B' ? 1 : 0),
  }
}

function isMatchTargetReached(
  framesWonBySeat: BySeatNumber,
  matchTargetFrames: number,
  winnerSeat: Seat,
): boolean {
  return framesWonBySeat[winnerSeat] >= matchTargetFrames
}
