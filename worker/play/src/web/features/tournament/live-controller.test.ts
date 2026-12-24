import { afterEach, beforeEach, expect, test } from 'bun:test'

import { TournamentId } from '@ks/core'
import * as v from 'valibot'

import { LiveTestBrowser } from '@/features/freshness/test-browser'
import { TournamentLiveController } from '@/features/tournament/live-controller'

const tournamentId = v.parse(TournamentId, '01ARZ3NDEKTSV4RRFFQ69G5FAV')

let browser: LiveTestBrowser

let controller: TournamentLiveController

let reads: string[]

/** The revision the page shows, and the one D1 holds. */
let loaded: number

let stored: number

/** Set to hold the next revision checks open. */
let held: Promise<number> | undefined

let checkSignal: AbortSignal

beforeEach(() => {
  browser = new LiveTestBrowser()
  reads = []
  loaded = stored = 3
  held = undefined
  controller = new TournamentLiveController({
    tournamentId,
    hasScores: () => true,
    readScores: async () => {
      reads.push('scores')
    },
    readFullList: async () => {
      reads.push('full')
      loaded = stored
    },
    revision: () => loaded,
    readRevision: async (signal) => {
      reads.push('revision')
      checkSignal = signal

      return held ?? stored
    },
    onScore: ({ latestSeq }) => {
      reads.push(`pushed ${latestSeq}`)
    },
  })
  controller.start()
})

afterEach(() => {
  controller.dispose()
  browser.restore()
})

const socket = () => browser.sockets.at(-1)!

type Said = Readonly<{ type: 'ready' }> | Readonly<{ type: 'bracket-changed'; revision: number }>

async function say(message: Said) {
  socket().message(JSON.stringify({ contractVersion: 1, ...message }))
  await browser.flush()
}

/** Runs the page's clock while the server answers each ping. */
async function answering(milliseconds: number) {
  for (let elapsed = 0; elapsed < milliseconds; elapsed += 1_000) {
    await browser.advance(1_000)

    if (socket().sent.length > 0) {
      socket().sent.length = 0
      socket().message('pong')
    }
  }
}

test('a healthy socket stops score polling and reloads only a changed tournament', async () => {
  await say({ type: 'ready' })
  expect(reads).toEqual(['full'])

  reads = []
  await answering(3 * 60_000)
  expect(reads).toEqual(['revision', 'revision', 'revision'])

  // A commit whose publish was lost shows up at the next check.
  reads = []
  stored = 4
  await answering(60_000)
  expect(reads).toEqual(['revision', 'full'])
  expect(browser.sockets).toHaveLength(1)
})

test('messages replace a score or request only a revision the page lacks', async () => {
  await say({ type: 'ready' })
  reads = []
  await say({ type: 'bracket-changed', revision: 3 })
  expect(reads).toEqual([])

  stored = 5
  await say({ type: 'bracket-changed', revision: 5 })
  await say({ type: 'bracket-changed', revision: 4 })
  expect(reads).toEqual(['full'])
})

test('a socket that stops answering pings is replaced, with polling until the new one is ready', async () => {
  await say({ type: 'ready' })
  reads = []
  const first = socket()
  await browser.advance(60_000)
  expect(first.closeCalls).toBe(1)

  await browser.advance(5_000)
  expect(socket()).not.toBe(first)
  // The periodic check came due before the loss; scores wait a full interval after it.
  reads = []
  await browser.advance(30_000)
  expect(reads).toEqual(['scores'])
  reads = []
  await browser.advance(30_000)
  expect(reads).toContain('full')
})

test('a return reconnects and reads once', async () => {
  await say({ type: 'ready' })
  reads = []
  const first = socket()
  browser.visibility('hidden')
  expect(first.closeCalls).toBe(1)
  await browser.advance(10 * 60_000)
  expect(reads).toEqual([])

  browser.visibility('visible')
  browser.pageShow()
  expect(reads).toEqual([])
  await say({ type: 'ready' })
  expect(reads).toEqual(['full'])
})

test('a return reads without waiting for a socket that does not connect', async () => {
  browser.visibility('hidden')
  browser.visibility('visible')
  await browser.advance(1_000)
  expect(reads).toEqual(['full'])
})

test('a revision check outlived by its page loads nothing', async () => {
  await say({ type: 'ready' })
  let release = (_revision: number) => {}

  held = new Promise<number>((resolve) => {
    release = resolve
  })
  reads = []
  await answering(60_000)
  expect(reads).toEqual(['revision'])

  browser.visibility('hidden')
  expect(checkSignal.aborted).toBe(true)
  release(4)
  await browser.flush()
  expect(reads).toEqual(['revision'])
})

test('a socket that drops right after ready backs off until it proves stable', async () => {
  const drop = async () => {
    await say({ type: 'ready' })
    socket().closed()
  }

  // Three flaps: retries within 5 s, 3 s and 6 s.
  for (const wait of [5_000, 3_000, 6_000]) {
    await drop()
    await browser.advance(wait)
  }

  expect(browser.sockets).toHaveLength(4)
  await drop()
  await browser.advance(3_999)
  expect(browser.sockets).toHaveLength(4)
  await browser.advance(8_001)
  expect(browser.sockets).toHaveLength(5)

  // An answered ping ends the backoff.
  await say({ type: 'ready' })
  await answering(31_000)
  socket().closed()
  await browser.advance(5_000)
  expect(browser.sockets).toHaveLength(6)
})
