import { expect, test } from 'vitest'
import { examplePlan, type Plan, type Planter } from '../src/model.ts'
import { buildParts, splitRun } from '../src/parts.ts'

const plan = examplePlan()
const planter: Planter = { id: 'p', name: 'P', x: 0, y: 0, rot: 0, length: 2000, width: 1000, rows: 2, trellis: null, legs: null, rim: false, hoops: null }

function tally(p: Planter, on: Plan = plan) {
  const out: Record<string, number> = {}
  for (const part of buildParts(p, on).parts) {
    const key = `${part.label} ${part.length}`
    out[key] = (out[key] ?? 0) + 1
  }
  return out
}

test('plain planter, counted by hand', () => {
  // Boards 27 x 145, posts 70 x 70, posts at most 1 m apart.
  // Corner posts are 1876 apart, so each long side needs one in the middle.
  // Short sides: 1000 - 2 x 27 = 946.
  expect(tally(planter)).toEqual({ 'Long side 2000': 4, 'Short side 946': 4, 'Post 290': 6 })
})

test('legs lengthen the posts and add a floor', () => {
  // Bearers run lengthwise, 2000 - 2 x 27 = 1946. Between the posts there are two bays of (1946 - 3 x 70) / 2 = 868.
  // Each takes 5 boards of 145 and one ripped to 105, with gaps of 5.4 mm. Level with the three pairs of posts
  // a board ripped to 70 fits between them: 946 - 2 x 70 = 806.
  expect(tally({ ...planter, legs: { height: 400 } })).toEqual({
    'Long side 2000': 4, 'Short side 946': 4, 'Post 690': 6, 'Floor bearer 1946': 2,
    'Floor board 946': 10, 'Floor board, ripped 946': 2, 'Floor board, ripped 806': 3,
  })
})

const everyShape = function* () {
  for (const length of [300, 777, 1200, 2401, 9000]) for (const width of [300, 455, 600, 1000, 1400, 2600]) for (const sides of [[], ['back'], ['left', 'front']] as const) {
    yield { ...planter, length, width, rim: true, legs: { height: 300 }, trellis: sides.length ? { sides: [...sides], height: 900, spacing: 200, verticals: true } : null } satisfies Planter
  }
}

test('no two pieces of wood are ever in the same place', () => {
  for (const p of everyShape()) {
    const { parts } = buildParts(p, plan)
    const clashes = parts.flatMap((a, i) => parts.slice(0, i).filter((b) => a.at.every((v, k) => Math.abs(v - b.at[k]!) < (a.size[k]! + b.size[k]!) / 2 - 1)).map((b) => `${a.label} in ${b.label}`))
    expect([p.length, p.width, [...new Set(clashes)]]).toEqual([p.length, p.width, []])
  }
})

test('the floor of a planter on legs has no gap wider than 10 mm', () => {
  for (const p of everyShape()) {
    const { parts } = buildParts(p, plan)
    const wood = parts.filter((q) => q.role === 'floor' || q.role === 'post')
    const end = p.length / 2 - 27
    for (let y = -p.width / 2 + 28.5; y < p.width / 2 - 27; y += 31) {
      const row = wood.filter((q) => Math.abs(q.at[1] - y) < q.size[1] / 2 + 1).map((q) => [q.at[0] - q.size[0] / 2, q.at[0] + q.size[0] / 2] as const).sort((a, b) => a[0] - b[0])
      let reached = -end
      for (const [a, b] of [...row, [end, end] as const]) { expect(a - reached, `${p.length} × ${p.width} at ${y}`).toBeLessThanOrEqual(10.01); reached = Math.max(reached, b) }
    }
  }
})

test('rim runs full length on the long sides, between them on the short ones', () => {
  expect(tally({ ...planter, rim: true })).toMatchObject({ 'Rim, long side 2000': 2, 'Rim, short side 710': 2 })
})

test('trellis posts reach the top and the slats span them', () => {
  const t = tally({ ...planter, trellis: { sides: ['back'], height: 1000, spacing: 250, verticals: false } })
  expect(t).toMatchObject({ 'Post 290': 3, 'Trellis post 1290': 3, 'Trellis slat 1946': 4 })
})

test('no rim on the trellis side', () => {
  const t = tally({ ...planter, rim: true, trellis: { sides: ['back'], height: 1000, spacing: 250, verticals: false } })
  // 1000 - 145 (front rim) - 27 - 70 (wall and post at the back)
  expect(t).toMatchObject({ 'Rim, long side 2000': 1, 'Rim, short side 758': 2 })
})

test('sides longer than any board are joined on a post', () => {
  const { parts } = buildParts({ ...planter, length: 6000 }, plan)
  const posts = new Set(parts.filter((p) => p.role === 'post').map((p) => p.at[0]))
  const row = parts.filter((p) => p.label === 'Long side' && p.at[1] < 0 && p.at[2] < 145)
  expect(row.reduce((sum, p) => sum + p.length, 0)).toBe(6000)
  expect(row.length).toBe(2)
  expect(Math.max(...row.map((p) => p.length))).toBeLessThanOrEqual(4000)
  expect(posts.has(row[0]!.at[0] + row[0]!.length / 2)).toBe(true)
})

test('short boards bring the posts closer together', () => {
  const short = structuredClone(plan)
  short.stock[0]!.lengths = [{ length: 700, priceCents: null }]
  const walls = buildParts(planter, short).parts.filter((p) => p.role === 'wall')
  expect(Math.max(...walls.map((p) => p.length))).toBeLessThanOrEqual(700)
})

test('drawn size always matches the cut length, inside the footprint', () => {
  for (const sides of [[], ['back'], ['left', 'front'], ['back', 'right', 'front', 'left']] as const) {
    for (const length of [300, 777, 2401, 9000]) {
      const p: Planter = { ...planter, length, width: 455, rim: true, legs: { height: 300 }, trellis: { sides: [...sides], height: 900, spacing: 200, verticals: true } }
      for (const part of buildParts(p, plan).parts) {
        const i = { x: 0, y: 1, z: 2 }[part.axis]
        expect(part.size[i]).toBe(part.length)
        expect(part.length).toBeGreaterThan(0)
        expect(Math.abs(part.at[0]) + part.size[0] / 2).toBeLessThanOrEqual(length / 2 + 1)
        expect(Math.abs(part.at[1]) + part.size[1] / 2).toBeLessThanOrEqual(455 / 2 + 1)
      }
    }
  }
})

test('splitRun leaves an impossible run whole', () => {
  expect(splitRun(0, 3000, [], 1000)).toEqual([[0, 3000]])
  expect(splitRun(0, 3000, [1000, 1900], 2000, true)).toEqual([[0, 1000], [1000, 3000]])
})
