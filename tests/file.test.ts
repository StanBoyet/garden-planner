import { expect, test } from 'vitest'
import { fileName, parsePlan, serializePlan } from '../src/file.ts'
import { examplePlan } from '../src/model.ts'

const broken = (change: (p: any) => void) => {
  const p: any = examplePlan()
  change(p)
  return () => parsePlan(JSON.stringify(p))
}

test('a saved plan opens unchanged', () => {
  expect(parsePlan(serializePlan(examplePlan()))).toEqual(examplePlan())
})

test('bad files are refused with a reason', () => {
  expect(() => parsePlan('hello')).toThrow(/not valid JSON/)
  expect(() => parsePlan('{}')).toThrow(/not a garden plan/)
  expect(broken((p) => { p.version = 2 })).toThrow(/newer version/)
  expect(broken((p) => { p.planters[0].length = 'long' })).toThrow('planters[1].length')
  expect(broken((p) => { p.planters[0].rows = 1.5 })).toThrow('planters[1].rows')
  expect(broken((p) => { p.stock[0].lengths = [] })).toThrow('stock[1].lengths')
  expect(broken((p) => { p.uses.wall = 'nope' })).toThrow('uses.wall')
  expect(broken((p) => { p.planters[1].id = p.planters[0].id })).toThrow('repeated ids')
  expect(broken((p) => { delete p.site })).toThrow('site')
})

test('file name comes from the plan name', () => {
  expect(fileName({ ...examplePlan(), name: 'Potager d’été' })).toBe('potager-d-ete.garden.json')
  expect(fileName({ ...examplePlan(), name: '///' })).toBe('garden.garden.json')
})
