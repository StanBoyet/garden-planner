import { expect, test } from 'vitest'
import { cutGroups, type Group, type GroupResult, solveGroup } from '../src/cuts.ts'
import { examplePlan } from '../src/model.ts'

const group = (cuts: number[], boards: (number | [number, number])[], kerf = 0, goal: 'length' | 'cost' = 'length'): Group => ({
  stockId: 's', kerf, goal,
  cuts: cuts.map((length, i) => ({ length, planter: `#${i}`, label: 'x' })),
  options: boards.map((b) => (typeof b === 'number' ? { length: b, priceCents: null } : { length: b[0], priceCents: b[1] })),
})

function check(g: Group, r: GroupResult) {
  const placed = [...r.boards.flatMap((b) => b.cuts), ...r.tooLong].map((c) => c.planter).sort()
  expect(placed).toEqual(g.cuts.map((c) => c.planter).sort())
  for (const b of r.boards) {
    const used = b.cuts.reduce((s, c) => s + c.length, 0) + g.kerf * (b.cuts.length - 1)
    expect(used + b.offcut).toBe(b.length)
    expect(b.offcut).toBeGreaterThanOrEqual(0)
  }
}

/** Slow but obviously right: put each piece on every open board or a new one. */
function bruteForce(cuts: number[], boards: number[], kerf: number): number {
  let best = Infinity
  const go = (i: number, open: number[], total: number) => {
    if (total >= best) return
    if (i === cuts.length) { best = total; return }
    const c = cuts[i]! + kerf
    open.forEach((room, j) => { if (room >= c) go(i + 1, open.with(j, room - c), total) })
    for (const b of boards) if (b + kerf >= c) go(i + 1, [...open, b + kerf - c], total + b)
  }
  go(0, [], 0)
  return best
}

test('kerf decides whether two halves fit', () => {
  expect(solveGroup(group([1000, 1000], [2000], 3)).boards).toHaveLength(2)
  expect(solveGroup(group([1000, 1000], [2003], 3)).boards).toHaveLength(1)
  expect(solveGroup(group([1000, 1000], [2000], 0)).boards).toHaveLength(1)
})

test('mixes board lengths when that wastes less', () => {
  const r = solveGroup(group([2400, 1500, 1500], [2400, 3000]))
  expect(r.bought).toBe(5400)
  expect(r.optimal).toBe(true)
})

test('beats largest-first packing where it is known to fail', () => {
  // Largest first gives 3 boards; 6+4 / 5+5 style pairing needs 2.
  const r = solveGroup(group([40, 30, 30, 30, 30, 40], [100]))
  expect(r.bought).toBe(200)
  expect(r.optimal).toBe(true)
})

test('reports cuts that are longer than any board', () => {
  const g = group([5000, 1000], [3000], 3)
  const r = solveGroup(g)
  expect(r.tooLong.map((c) => c.length)).toEqual([5000])
  check(g, r)
})

test('lowest cost can differ from least length', () => {
  const boards: [number, number][] = [[2000, 1000], [3000, 900]]
  expect(solveGroup(group([1900], boards)).bought).toBe(2000)
  const r = solveGroup(group([1900], boards, 0, 'cost'))
  expect([r.bought, r.costCents]).toEqual([3000, 900])
})

test('matches brute force on random small cases', () => {
  let seed = 7
  const rnd = (lo: number, hi: number) => { seed = (seed * 48271) % 2147483647; return lo + (seed % (hi - lo + 1)) }
  for (let i = 0; i < 150; i++) {
    const boards = [...new Set([rnd(200, 260), rnd(261, 330), rnd(331, 420)])]
    const cuts = Array.from({ length: rnd(1, 8) }, () => rnd(30, 200))
    const kerf = rnd(0, 4)
    const g = group(cuts, boards, kerf)
    const r = solveGroup(g, 5000)
    check(g, r)
    expect(r.optimal).toBe(true)
    expect(r.bought).toBe(bruteForce(cuts, boards, kerf))
  }
}, 60_000)

test('a big order stays inside the time limit and places everything', () => {
  const plan = examplePlan()
  plan.planters = Array.from({ length: 12 }, (_, i) => ({ ...plan.planters[i % 3]!, id: `p${i}`, name: `P${i}`, length: 1200 + i * 170, width: 500 + i * 30 }))
  for (const g of cutGroups(plan)) {
    const start = performance.now()
    const r = solveGroup(g, 1000)
    expect(performance.now() - start).toBeLessThan(1600)
    for (const b of r.boards) expect(b.offcut).toBeGreaterThanOrEqual(0)
    expect(r.boards.flatMap((b) => b.cuts)).toHaveLength(g.cuts.length)
    console.log(g.stockId, g.cuts.length, 'cuts', r.optimal ? 'optimal' : 'best found', `${((1 - r.used / r.bought) * 100).toFixed(1)}% offcut`)
  }
}, 20_000)
