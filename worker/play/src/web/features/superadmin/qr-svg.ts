/**
 * ISO/IEC 18004 QR Code encoder: byte mode, error correction level M, versions 1–10 (up to 213 UTF-8
 * bytes), which covers any public match URL. Encoding is deterministic: the same text always yields
 * the same version, mask, and modules.
 */
export class QrCapacityError extends Error {
  override name = 'QrCapacityError'
}

/** Renders a QR Code as a standalone SVG with the standard four-module quiet zone. */
export function qrSvg(text: string): string {
  const modules = encodeQr(text)
  const full = modules.length + 8
  let path = ''

  for (const [y, row] of modules.entries())
    for (const [x, dark] of row.entries()) if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
}

/** Returns `modules[y][x]`, true for a dark module. */
function encodeQr(text: string): ReadonlyArray<ReadonlyArray<boolean>> {
  const bytes = new TextEncoder().encode(text)

  const version =
    VERSIONS.findIndex((v, i) => 4 + countBits(i + 1) + bytes.length * 8 <= dataCodewords(v) * 8) + 1

  if (version === 0) throw new QrCapacityError(`Text of ${bytes.length} bytes exceeds QR version 10-M`)
  const codewords = addErrorCorrection(version, encodeData(version, bytes))
  const size = version * 4 + 17
  const base = new Matrix(size)
  base.drawFunctionPatterns(version)
  base.drawCodewords(codewords)

  let best: { matrix: Matrix; penalty: number } | null = null

  for (let mask = 0; mask < 8; mask++) {
    const matrix = base.clone()
    matrix.applyMask(mask)
    matrix.drawFormatBits(mask)
    const penalty = matrix.penalty()

    if (best === null || penalty < best.penalty) best = { matrix, penalty }
  }

  if (!best) throw new Error('No QR mask evaluated')

  return best.matrix.modules
}

type Version = Readonly<{ ecPerBlock: number; blocks: ReadonlyArray<readonly [count: number, data: number]> }>

// Level M block structure (ISO/IEC 18004 Table 9).
const VERSIONS: ReadonlyArray<Version> = [
  { ecPerBlock: 10, blocks: [[1, 16]] },
  { ecPerBlock: 16, blocks: [[1, 28]] },
  { ecPerBlock: 26, blocks: [[1, 44]] },
  { ecPerBlock: 18, blocks: [[2, 32]] },
  { ecPerBlock: 24, blocks: [[2, 43]] },
  { ecPerBlock: 16, blocks: [[4, 27]] },
  { ecPerBlock: 18, blocks: [[4, 31]] },
  {
    ecPerBlock: 22,
    blocks: [
      [2, 38],
      [2, 39],
    ],
  },
  {
    ecPerBlock: 22,
    blocks: [
      [3, 36],
      [2, 37],
    ],
  },
  {
    ecPerBlock: 26,
    blocks: [
      [4, 43],
      [1, 44],
    ],
  },
]

const ALIGNMENT: ReadonlyArray<ReadonlyArray<number>> = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
]

function dataCodewords(v: Version) {
  return v.blocks.reduce((sum, [count, data]) => sum + count * data, 0)
}

function countBits(version: number) {
  return version < 10 ? 8 : 16
}

function encodeData(version: number, bytes: Uint8Array): Array<number> {
  const bits: Array<number> = []

  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }

  push(0b0100, 4)
  push(bytes.length, countBits(version))

  for (const b of bytes) push(b, 8)
  const capacity = dataCodewords(VERSIONS[version - 1]) * 8
  push(0, Math.min(4, capacity - bits.length))
  push(0, (8 - (bits.length % 8)) % 8)
  const result: Array<number> = []

  for (let i = 0; i < bits.length; i += 8) result.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))

  for (let pad = 0xec; result.length < capacity / 8; pad ^= 0xec ^ 0x11) result.push(pad)

  return result
}

function addErrorCorrection(version: number, data: ReadonlyArray<number>): Array<number> {
  const { ecPerBlock, blocks } = VERSIONS[version - 1]
  const divisor = rsDivisor(ecPerBlock)
  const dataBlocks: Array<Array<number>> = []
  const ecBlocks: Array<Array<number>> = []
  let offset = 0

  for (const [count, length] of blocks)
    for (let i = 0; i < count; i++) {
      const block = data.slice(offset, offset + length)
      offset += length
      dataBlocks.push(block)
      ecBlocks.push(rsRemainder(block, divisor))
    }

  const result: Array<number> = []
  const longest = Math.max(...dataBlocks.map((b) => b.length))

  for (let i = 0; i < longest; i++) for (const block of dataBlocks) if (i < block.length) result.push(block[i])

  for (let i = 0; i < ecPerBlock; i++) for (const block of ecBlocks) result.push(block[i])

  return result
}

function gfMultiply(x: number, y: number): number {
  let z = 0

  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }

  return z
}

function rsDivisor(degree: number): Array<number> {
  const result: Array<number> = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0))
  let root = 1

  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root)

      if (j + 1 < degree) result[j] ^= result[j + 1]
    }

    root = gfMultiply(root, 0x02)
  }

  return result
}

function rsRemainder(data: ReadonlyArray<number>, divisor: ReadonlyArray<number>): Array<number> {
  const result = divisor.map(() => 0)

  for (const b of data) {
    const factor = b ^ result[0]
    result.shift()
    result.push(0)

    for (const [i, coefficient] of divisor.entries()) result[i] ^= gfMultiply(coefficient, factor)
  }

  return result
}

class Matrix {
  readonly size: number
  modules: Array<Array<boolean>>
  reserved: Array<Array<boolean>>

  constructor(size: number, modules?: Array<Array<boolean>>, reserved?: Array<Array<boolean>>) {
    this.size = size
    this.modules = modules ?? Array.from({ length: size }, () => Array<boolean>(size).fill(false))
    this.reserved = reserved ?? Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  }

  clone() {
    return new Matrix(
      this.size,
      this.modules.map((row) => [...row]),
      this.reserved,
    )
  }

  #set(x: number, y: number, dark: boolean) {
    this.modules[y][x] = dark
    this.reserved[y][x] = true
  }

  drawFunctionPatterns(version: number) {
    const { size } = this

    for (let i = 0; i < size; i++) {
      this.#set(6, i, i % 2 === 0)
      this.#set(i, 6, i % 2 === 0)
    }

    for (const [cx, cy] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ] as const)
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx
          const y = cy + dy
          const distance = Math.max(Math.abs(dx), Math.abs(dy))

          if (x >= 0 && x < size && y >= 0 && y < size) this.#set(x, y, distance !== 2 && distance !== 4)
        }

    const positions = ALIGNMENT[version - 1]
    const last = positions.length - 1

    for (const [i, cx] of positions.entries())
      for (const [j, cy] of positions.entries()) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue

        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            this.#set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
      }

    // Reserve format areas now; the chosen mask writes their final bits.
    this.drawFormatBits(0)

    if (version >= 7) {
      let remainder = version

      for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25)
      const bits = (version << 12) | remainder

      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1
        const a = size - 11 + (i % 3)
        const b = Math.floor(i / 3)
        this.#set(a, b, dark)
        this.#set(b, a, dark)
      }
    }
  }

  drawFormatBits(mask: number) {
    const { size } = this
    // Level M's format indicator is 00.
    const data = mask
    let remainder = data

    for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537)
    const bits = ((data << 10) | remainder) ^ 0x5412
    const bit = (i: number) => ((bits >>> i) & 1) === 1

    for (let i = 0; i <= 5; i++) this.#set(8, i, bit(i))
    this.#set(8, 7, bit(6))
    this.#set(8, 8, bit(7))
    this.#set(7, 8, bit(8))

    for (let i = 9; i < 15; i++) this.#set(14 - i, 8, bit(i))

    for (let i = 0; i < 8; i++) this.#set(size - 1 - i, 8, bit(i))

    for (let i = 8; i < 15; i++) this.#set(8, size - 15 + i, bit(i))
    this.#set(8, size - 8, true)
  }

  drawCodewords(codewords: ReadonlyArray<number>) {
    const { size } = this
    let i = 0

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5
      const upward = ((right + 1) & 2) === 0

      for (let vertical = 0; vertical < size; vertical++)
        for (let j = 0; j < 2; j++) {
          const x = right - j
          const y = upward ? size - 1 - vertical : vertical

          if (!this.reserved[y][x] && i < codewords.length * 8) {
            this.modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1
            i++
          }
        }
    }
  }

  applyMask(mask: number) {
    for (let y = 0; y < this.size; y++)
      for (let x = 0; x < this.size; x++)
        if (!this.reserved[y][x] && MASKS[mask](x, y)) this.modules[y][x] = !this.modules[y][x]
  }

  /** ISO/IEC 18004 §7.8.3 penalty rules N1–N4. */
  penalty(): number {
    const { size, modules } = this
    let score = 0
    const lines: Array<Array<boolean>> = [...modules, ...modules.map((_, x) => modules.map((row) => row[x]))]

    for (const line of lines) {
      let run = 1

      for (let i = 1; i <= size; i++) {
        if (i < size && line[i] === line[i - 1]) run++
        else {
          if (run >= 5) score += run - 2
          run = 1
        }
      }

      const text = line.map((dark) => (dark ? '1' : '0')).join('')

      for (const pattern of ['10111010000', '00001011101'])
        for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40
    }

    let dark = 0

    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        if (modules[y][x]) dark++

        if (x + 1 < size && y + 1 < size) {
          const c = modules[y][x]

          if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3
        }
      }

    const total = size * size

    return score + Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10
  }
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]
