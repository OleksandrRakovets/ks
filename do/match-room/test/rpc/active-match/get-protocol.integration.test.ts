import { newCommandId, newMatchId } from '@ks/core'
import { evictDurableObject } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

import { commenceCommand, initialization, initializedRoom, makeRoomFinalizing } from '../fixtures'

test('returns Protocol at sequence zero and restores accepted entries after eviction', async () => {
  const matchId = newMatchId()
  const stub = exports.MatchRoom.getByName(matchId)
  await stub.initialize({ ...initialization(matchId), gameKey: 'strila-v2' })
  expect(await stub.getProtocol()).toMatchObject({
    _tag: 'active',
    latestSeq: 0,
    game: { gameKey: 'strila-v2' },
    protocolEntries: [],
  })
  await stub.submitCommand(commenceCommand())
  await stub.submitCommand({
    commandId: newCommandId(),
    source: 'game',
    command: { type: 'pot.record', seat: 'A', pottedBalls: [0] },
  })
  const warm = await stub.getProtocol()
  expect(warm).not.toHaveProperty('controls')
  expect(warm).toMatchObject({ game: { gameKey: 'strila-v2' } })
  await evictDurableObject(stub)
  const restored = await exports.MatchRoom.getByName(matchId).getProtocol()
  expect(restored).toEqual(warm)
  expect(restored).not.toHaveProperty('controls')
  expect(restored).toMatchObject({
    _tag: 'active',
    latestSeq: 2,
    protocolEntries: expect.arrayContaining([
      expect.objectContaining({
        acceptedSeq: 1,
        entryIndex: 0,
        source: 'player',
        entryType: 'player-command',
        frameIndex: 1,
        seat: 'A',
        body: { commandType: 'frame.commence' },
      }),
      expect.objectContaining({
        acceptedSeq: 2,
        source: 'player',
        body: { commandType: 'pot.record', pottedBalls: [0] },
      }),
    ]),
  })
})

test('serves finalizing state and complete Protocol directly after eviction', async () => {
  const { matchId, stub } = await initializedRoom()
  await makeRoomFinalizing(stub)
  await evictDurableObject(stub)
  const protocol = await exports.MatchRoom.getByName(matchId).getProtocol()

  if (protocol._tag !== 'finalizing') throw new Error('Expected finalizing Protocol')
  expect(
    protocol.protocolEntries.some((entry) => entry.acceptedSeq === 2 && entry.entryType === 'match-ended'),
  ).toBe(true)
  expect(protocol).toMatchObject({
    _tag: 'finalizing',
    latestSeq: 2,
    state: { status: 'finished', framesWonBySeat: { A: 1, B: 0 } },
  })
})
