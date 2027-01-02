import { expect, test } from 'vitest'
import { examplePlan, type Plan, type SiteItem } from '../src/model.ts'
import { suits, sunMeter } from '../src/sun-hours.ts'
import { daylight } from '../src/sun.ts'

const JUNE = 172
const bed = { id: 'p', name: 'P', x: 3000, y: 2000, rot: 0, length: 2000, width: 1000, rows: 2, trellis: null, legs: null, rim: false, hoops: null }
const item = (over: Partial<SiteItem>): SiteItem => ({ id: 'i', name: '', kind: 'wall', x: 0, y: 0, rot: 0, length: 200, width: 200, height: 2000, top: null, deep: null, locked: false, ...over })
const plan = (items: SiteItem[] = [], over: Partial<Plan['planters'][0]> = {}, north = 0): Plan => {
  const p = examplePlan()
  return { ...p, site: { ...p.site, items, north }, planters: [{ ...bed, ...over }] }
}
const minutes = (p: Plan, day = JUNE) => sunMeter(p)(p.planters[0]!, 2027, day)

test('an open bed gets nearly all the daylight, less what its own edge hides', () => {
  const light = daylight(2027, JUNE).length
  expect(minutes(plan())).toBeLessThan(light)
  expect(minutes(plan())).toBeGreaterThan(light * 0.9)
})

test('a wall counts on the side where the sun is', () => {
  const south = item({ x: 3000, y: 3500, length: 40000, height: 4000 })
  const north = item({ x: 3000, y: 500, length: 40000, height: 4000 })
  const open = minutes(plan(), 355)
  expect(minutes(plan([south]), 355)).toBe(0)
  // In December the sun never gets north of east and west.
  expect(minutes(plan([north]), 355)).toBe(open)
  // Turning north round swaps them.
  expect(minutes(plan([south], {}, 180), 355)).toBe(open)
  expect(minutes(plan([north], {}, 180), 355)).toBe(0)
})

test('a wall to the east takes the morning, or about half the day', () => {
  const wall = item({ x: 4400, y: 2000, length: 200, width: 40000, height: 6000 })
  const share = minutes(plan([wall])) / minutes(plan())
  expect(share).toBeGreaterThan(0.5)
  expect(share).toBeLessThan(0.65)
})

test('ground is never in the way, and fences, hedges, sheds, houses and trees are', () => {
  const open = minutes(plan())
  for (const kind of ['path', 'paving'] as const) expect(minutes(plan([item({ kind, x: 3000, y: 2000, length: 5000, width: 5000, height: 10 })]))).toBe(open)
  for (const kind of ['fence', 'hedge', 'shed', 'building', 'tree'] as const) {
    expect(minutes(plan([item({ kind, x: 3000, y: 4000, length: 6000, width: 1500, height: 3000 })])), kind).toBeLessThan(open)
  }
})

test('a sloped top hides less than a level one of the same height, and depth hides more', () => {
  const house = item({ kind: 'building', x: -100, y: 2000, length: 200, width: 6000, height: 7000 })
  const level = minutes(plan([house]))
  const sloped = minutes(plan([{ ...house, top: [{ at: 0, height: 7000 }, { at: 1, height: 3000 }] }]))
  expect(sloped).toBeGreaterThan(level)
  expect(minutes(plan([{ ...house, deep: 9000 }]))).toBeLessThanOrEqual(level)
})

test('a trellis on the south side takes some of the sun but not all', () => {
  const trellis = { sides: ['front' as const], height: 1200, spacing: 250, verticals: true }
  const with_ = minutes(plan([], { trellis }))
  expect(with_).toBeLessThan(minutes(plan()) * 0.97)
  expect(with_).toBeGreaterThan(minutes(plan()) * 0.4)
})

test('classes', () => {
  expect([400, 360, 200, 100].map((m) => suits(m).name)).toEqual(['Full sun', 'Full sun', 'Part shade', 'Shade'])
})
