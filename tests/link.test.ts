import { expect, test } from 'vitest'
import { isPlanHash, planFromHash, planToHash, textToHash } from '../src/link.ts'
import { examplePlan } from '../src/model.ts'

test('a plan survives the trip through a link', async () => {
  const plan = { ...examplePlan(), name: 'Potager d’été 🥕' }
  const hash = await planToHash(plan)
  expect(isPlanHash(hash)).toBe(true)
  expect(hash).toMatch(/^#p=[\w-]+$/)
  expect(hash.length).toBeLessThan(1000)
  expect(await planFromHash(hash)).toEqual(plan)
})

test('damaged links are refused', async () => {
  const hash = await planToHash(examplePlan())
  await expect(planFromHash(hash.slice(0, -40))).rejects.toThrow(/incomplete or damaged/)
  await expect(planFromHash('#p=%%%')).rejects.toThrow(/incomplete or damaged/)
  await expect(planFromHash('#p=')).rejects.toThrow()
  await expect(planFromHash(await textToHash('{"version":1}'))).rejects.toThrow(/name|site/)
  await expect(planFromHash(await textToHash(' '.repeat(20_000_000)))).rejects.toThrow(/damaged/)
})
