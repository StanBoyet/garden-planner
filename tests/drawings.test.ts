/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { cutGroups, solveGroup } from '../src/cuts.ts'
import { drawSheets } from '../src/drawings.ts'
import { type Plan, type Planter, examplePlan } from '../src/model.ts'
import { type Page, readFont, writePdf } from '../src/pdf.ts'

const font = (name: string) => readFont(new Uint8Array(readFileSync(`public/fonts/pdf/${name}.ttf`)))
const fonts = { plain: font('figtree-400'), bold: font('figtree-700'), head: font('gabarito-800') }
const link = 'https://example.com/#p=a_b-(c)'
const draw = (plan: Plan, more = {}) => drawSheets(fonts, { plan, link, date: '2 January 2027', picture: false, layout: true, cuts: cutGroups(plan).map((g) => solveGroup(g, 40)), ...more })
const has = (page: Page, text: string) => page.texts.some((t) => t.text === text)

const bed = (i: number, more: Partial<Planter> = {}): Planter => ({ id: `p${i}`, name: `Bed ${i}`, x: 1000 + (i % 5) * 1400, y: 700 + Math.floor(i / 5) * 1500, rot: 0, length: 1200, width: 900, rows: 2, trellis: null, legs: null, rim: false, hoops: null, ...more })
const withBeds = (beds: Planter[]): Plan => ({ ...examplePlan(), planters: beds })

const plans: Record<string, Plan> = {
  example: examplePlan(),
  sizes: withBeds(([[300, 300], [900, 400], [1200, 1200], [2400, 600], [4800, 1200], [9000, 2000], [20000, 1000], [3000, 20000]] as const).map(([length, width], i) => bed(i, { length, width, rows: 1 + (i % 5) }))),
  everything: withBeds([600, 1500, 2700, 6000].map((length, i) => bed(i, { length, legs: { height: 300 + i * 200 }, rim: i % 2 === 0, hoops: i > 1 ? { count: 3 * i, height: 600 } : null, trellis: { sides: i % 2 ? ['left'] : ['back', 'right'], height: 1100, spacing: 100 + 75 * i, verticals: true } }))),
  many: withBeds(Array.from({ length: 30 }, (_, i) => bed(i, { rot: i * 15, name: `A planter with quite a long name ${i}` }))),
  names: withBeds([bed(0, { name: '🍅' }), bed(1, { name: 'Œufs, fraises & crème brûlée à volonté, très très longtemps' }), bed(2, { name: 'Zioła 🌿' })]),
  empty: withBeds([]),
}

test('nothing is written off the page or over other text', () => {
  const wrong: string[] = []
  for (const [name, plan] of Object.entries(plans)) {
    draw(plan).forEach((page, i) => {
      for (const { text, box: [l, t, r, b] } of page.texts) if (l! < 2 || t! < 2 || r! > 295 || b! > 208) wrong.push(`${name} ${i + 1}: ${text} is off the page`)
      // Planters that stand on top of each other have their names there too.
      if (i === 1 && name !== 'example' && name !== 'empty') return
      page.texts.forEach((a, n) => page.texts.slice(0, n).forEach((c) => {
        if (a.box[0]! + 0.15 < c.box[2]! && c.box[0]! + 0.15 < a.box[2]! && a.box[1]! + 0.15 < c.box[3]! && c.box[1]! + 0.15 < a.box[3]!) wrong.push(`${name} ${i + 1}: ${c.text} / ${a.text}`)
      }))
    })
  }
  expect(wrong).toEqual([])
})

test('the optional pages come and go, and the sheet numbers follow', () => {
  const plan = examplePlan()
  expect(draw(plan).length).toBe(6)
  expect(has(draw(plan)[2]!, '3 / 6')).toBe(true)
  const bare = draw(plan, { layout: false, cuts: null })
  expect(bare.length).toBe(4)
  expect(has(bare[1]!, '2 / 4')).toBe(true)
  expect(bare[0]!.links.map((l) => l.to)).toEqual([link, 1, 2, 3])
  expect(draw(plan)[0]!.links.map((l) => l.to)).toEqual([link, 2, 3, 4])
})

test('the shopping sheet names every piece by its sheet and letter', () => {
  const plan = examplePlan()
  const pages = draw(plan)
  const pieces = pages.at(-1)!.texts.map((t) => t.text)
  // Tomatoes are on sheet 3, and their first piece is the long side.
  expect(pieces).toContain('3A')
  expect(has(pages[2]!, 'A')).toBe(true)
  // Narrow floor pieces share a board.
  expect(pieces.some((t) => /^2 × 5[A-Z]$/.test(t))).toBe(true)
})

test('the file is a PDF whose index points at its objects', async () => {
  const bytes = await writePdf(draw(examplePlan()), fonts, 'Jardin d’été', null)
  const text = new TextDecoder('latin1').decode(bytes)
  expect(text.startsWith('%PDF-1.7')).toBe(true)
  const start = Number(/startxref\n(\d+)/.exec(text)![1])
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]))
  offsets.forEach((o, i) => expect(text.slice(o, o + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)))
  expect(text).toContain('/URI (https://example.com/#p=a_b-\\(c\\))')
  expect(text).toContain('/Count 6')
})
