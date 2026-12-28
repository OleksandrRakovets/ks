import { describe, expect, test } from 'bun:test'

import { qrSvg } from '@/features/superadmin/qr-svg'

/** Reads the module matrix back from the SVG: one `M{x} {y}` square per dark module, after a 4-module quiet zone. */
function encodeQr(text: string) {
  const svg = qrSvg(text)
  const full = Number(/viewBox="0 0 (\d+) /.exec(svg)![1])
  const size = full - 8
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false))

  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1/g)) modules[Number(y) - 4][Number(x) - 4] = true

  return { size, version: (size - 17) / 4, modules }
}

const URL = 'https://play.ks.ua/sparring/match/combined-pyramid-old/01KRCFKR7BG27CTA9EEHHXB2FP/'

/** Reads the 15 format bits around the top-left finder, most significant first. */
function formatBits(modules: ReadonlyArray<ReadonlyArray<boolean>>) {
  const at = (x: number, y: number) => (modules[y][x] ? 1 : 0)

  const positions = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ] as const

  return positions.reduce((bits, [x, y]) => (bits << 1) | at(x, y), 0)
}

/** The second copy runs down the left column below the bottom-left finder, then along row 8 at the right. */
function secondFormatBits(modules: ReadonlyArray<ReadonlyArray<boolean>>) {
  const size = modules.length
  const at = (x: number, y: number) => (modules[y][x] ? 1 : 0)
  let bits = 0

  for (let i = 14; i >= 8; i--) bits = (bits << 1) | at(8, size - 15 + i)

  for (let i = 7; i >= 0; i--) bits = (bits << 1) | at(size - 1 - i, 8)

  return bits
}

function bchRemainder(value: number) {
  let r = value

  for (let i = 14; i >= 10; i--) if ((r >>> i) & 1) r ^= 0x537 << (i - 10)

  return r
}

describe('encodeQr', () => {
  test('chooses the smallest level-M version that holds the bytes', () => {
    expect(encodeQr('KS').size).toBe(21)
    // Version 1-M holds 14 bytes; the 15th needs version 2.
    expect(encodeQr('x'.repeat(14)).version).toBe(1)
    expect(encodeQr('x'.repeat(15)).version).toBe(2)
    // An 82-byte public match URL fits version 5-M (84 bytes); 85 bytes need version 6.
    const qr = encodeQr(URL)
    expect(qr.version).toBe(5)
    expect(qr.size).toBe(37)
    expect(encodeQr('x'.repeat(84)).version).toBe(5)
    expect(encodeQr('x'.repeat(85)).version).toBe(6)
    // Version 10-M holds 213 bytes and nothing larger is supported.
    expect(encodeQr('x'.repeat(213)).size).toBe(57)
    expect(() => encodeQr('x'.repeat(214))).toThrow('exceeds QR version 10-M')
  })

  test('draws finder patterns in three corners and alternating timing lines', () => {
    const { size, modules } = encodeQr(URL)
    const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111']

    for (const [ox, oy] of [
      [0, 0],
      [size - 7, 0],
      [0, size - 7],
    ] as const) {
      const drawn = finder.map((_, y) =>
        finder[y]
          .split('')
          .map((_, x) => (modules[oy + y][ox + x] ? '1' : '0'))
          .join(''),
      )

      expect(drawn).toEqual(finder)
    }

    for (let i = 8; i < size - 8; i++) {
      expect(modules[6][i]).toBe(i % 2 === 0)
      expect(modules[i][6]).toBe(i % 2 === 0)
    }

    expect(modules[size - 8][8]).toBe(true)
  })

  test('writes level-M format information twice, with a valid BCH code', () => {
    for (const text of ['KS', URL, 'x'.repeat(200)]) {
      const { modules } = encodeQr(text)
      const first = formatBits(modules)
      expect(secondFormatBits(modules)).toBe(first)
      const unmasked = first ^ 0x5412
      expect(bchRemainder(unmasked)).toBe(0)
      // Level M is 00; the next three bits name the mask.
      expect(unmasked >>> 13).toBe(0)
    }
  })

  test('writes version information from version 7', () => {
    const { version, size, modules } = encodeQr('x'.repeat(200))
    expect(version).toBe(10)
    let bits = 0

    for (let i = 17; i >= 0; i--)
      bits = (bits << 1) | (modules[Math.floor(i / 3)][size - 11 + (i % 3)] ? 1 : 0)
    // The six most significant bits carry the version; Table D.1 lists 0x0A4D3 for version 10.
    expect(bits).toBe(0x0a4d3)
  })

  test('encodes the same text identically every time', () => {
    expect(qrSvg(URL)).toBe(qrSvg(URL))
    expect(qrSvg(URL)).not.toBe(qrSvg(`${URL}x`))
  })
})
