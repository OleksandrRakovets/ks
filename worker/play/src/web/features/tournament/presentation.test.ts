import { expect, test } from 'bun:test'

import { listBracketTemplates } from '@ks/application'

import { SHEET, sheetLayout } from '@/features/tournament/presentation'

test('every bracket format lays out each slot on the sheet without two cards overlapping', () => {
  const templates = listBracketTemplates()

  expect(templates.map((t) => t.key)).toHaveLength(8)

  for (const template of templates) {
    const { width, height, boxes } = sheetLayout(template)

    expect([...boxes.keys()].sort((a, b) => a - b)).toEqual(template.slots.map((s) => s.slotNumber))

    const placed = [...boxes]

    const outside = placed.flatMap(([n, b]) =>
      b.x < 0 || b.y < 0 || b.x + SHEET.cardWidth > width || b.y + SHEET.pitch > height
        ? [`${template.key} #${n}`]
        : [],
    )

    expect(outside).toEqual([])

    // A card block is the number line, the card and the route line: one first-round pitch tall.
    const overlapping = placed.flatMap(([n, a], i) =>
      placed
        .slice(i + 1)
        .flatMap(([m, b]) =>
          a.x < b.x + SHEET.cardWidth &&
          b.x < a.x + SHEET.cardWidth &&
          a.y < b.y + SHEET.pitch &&
          b.y < a.y + SHEET.pitch
            ? [`${template.key} #${n}/#${m}`]
            : [],
        ),
    )

    expect(overlapping).toEqual([])
  }
})
