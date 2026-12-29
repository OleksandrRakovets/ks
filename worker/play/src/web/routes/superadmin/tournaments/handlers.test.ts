import { expect, test } from 'bun:test'

import type { Application, SaveSlotScoreInput } from '@ks/application'
import { newTournamentId } from '@ks/core'

import { tournamentAction } from '@/routes/superadmin/tournaments/handlers'

test('a frame counts an empty side as 0, and only a frame with both sides empty is refused', async () => {
  const saved: Array<SaveSlotScoreInput> = []

  const fake: Partial<Application['tournaments']> = {
    saveSlotScore: async (_id, _slot, input) => {
      saved.push(input)

      return { ok: true }
    },
  }

  // SAFETY: the score intent uses only saveSlotScore.
  const tournaments = fake as Application['tournaments']

  async function enter(frames: ReadonlyArray<readonly [string, string]>) {
    const form = new FormData()
    form.set('intent', 'score')
    form.set('slot', '1')
    form.set('framesWonA', '1')
    form.set('framesWonB', '1')

    for (const [a, b] of frames) {
      form.append('frameA', a)
      form.append('frameB', b)
    }

    return tournamentAction(tournaments, newTournamentId(), form)
  }

  expect(
    await enter([
      ['8', ''],
      ['', '5'],
    ]),
  ).toEqual({ ok: true })
  expect(saved.at(-1)?.manualFrames).toEqual([
    { A: 8, B: 0 },
    { A: 0, B: 5 },
  ])

  expect(
    await enter([
      ['8', '3'],
      ['', ''],
    ]),
  ).toMatchObject({ ok: false })
  expect(saved).toHaveLength(1)
})

test('an old console form that ends play never edits a result', async () => {
  // SAFETY: a refused form reaches no application operation.
  const tournaments = {} as Application['tournaments']

  for (const seen of ['liveMatchId', 'consoleStartedAt']) {
    const form = new FormData()
    form.set('intent', 'manual')
    form.set('slot', '1')
    form.set('framesWonA', '3')
    form.set('framesWonB', '0')
    form.set(seen, '1')

    expect(await tournamentAction(tournaments, newTournamentId(), form)).toMatchObject({ ok: false })
  }
})
