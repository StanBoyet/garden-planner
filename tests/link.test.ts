import { expect, test } from 'vitest'
import { isPlanHash, planFromHash, planToHash, textToHash } from '../src/link.ts'
import { examplePlan, wallHeight } from '../src/model.ts'
import { buildParts } from '../src/parts.ts'

test('a plan survives the trip through a link', async () => {
  const plan = { ...examplePlan(), name: 'Potager d’été 🥕' }
  const hash = await planToHash(plan)
  expect(isPlanHash(hash)).toBe(true)
  expect(hash).toMatch(/^#p=[\w-]+$/)
  expect(hash.length).toBeLessThan(1000)
  expect(await planFromHash(hash)).toEqual(plan)
})

test('the chosen wood is in the link once and shapes every planter', async () => {
  const plan = examplePlan()
  plan.stock[0] = { id: 'board', name: 'Shed cladding', thickness: 21, width: 120, lengths: [{ length: 3600, priceCents: 895 }] }
  const opened = await planFromHash(await planToHash(plan))
  expect(opened.stock).toEqual(plan.stock)
  expect(JSON.stringify(opened).split('Shed cladding')).toHaveLength(2)
  for (const planter of opened.planters) {
    expect(wallHeight(planter, opened)).toBe(planter.rows * 120)
    const walls = buildParts(planter, opened).parts.filter((p) => p.role === 'wall')
    expect(walls.length).toBeGreaterThan(0)
    for (const wall of walls) expect([...wall.size].sort((a, b) => a - b).slice(0, 2)).toEqual([21, 120])
  }
})

test('damaged links are refused', async () => {
  const hash = await planToHash(examplePlan())
  await expect(planFromHash(hash.slice(0, -40))).rejects.toThrow(/incomplete or damaged/)
  await expect(planFromHash('#p=%%%')).rejects.toThrow(/incomplete or damaged/)
  await expect(planFromHash('#p=')).rejects.toThrow()
  await expect(planFromHash(await textToHash('{"version":1}'))).rejects.toThrow(/name|site/)
  await expect(planFromHash(await textToHash(' '.repeat(20_000_000)))).rejects.toThrow(/damaged/)
})
