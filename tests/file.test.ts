import { expect, test } from 'vitest'
import { fileName, parsePlan, serializePlan } from '../src/file.ts'
import { ITEM_KINDS, PRESETS, REACH, SQUARE, examplePlan, isGround, squares } from '../src/model.ts'

const broken = (change: (p: any) => void) => {
  const p: any = examplePlan()
  change(p)
  return () => parsePlan(JSON.stringify(p))
}

test('a saved plan opens unchanged', () => {
  expect(parsePlan(serializePlan(examplePlan()))).toEqual(examplePlan())
})

test('every kind of fixed thing survives saving', () => {
  const plan = examplePlan()
  plan.site.items = ITEM_KINDS.map((kind) => ({ id: kind, name: kind, kind, x: 0, y: 0, rot: 0, length: 1000, width: 500, height: 10, locked: kind === 'wall' }))
  expect(parsePlan(serializePlan(plan))).toEqual(plan)
  expect(plan.site.items.filter(isGround).map((i) => i.kind)).toEqual(['paving'])
})

test('files from before locking still open, unlocked', () => {
  const old: any = examplePlan()
  delete old.site.items[0].locked
  expect(parsePlan(JSON.stringify(old)).site.items[0]!.locked).toBe(false)
  expect(broken((p) => { p.site.items[0].locked = 'yes' })).toThrow('locked')
})

test('preset planters are whole numbers of 30 cm squares', () => {
  for (const [length, width] of PRESETS) {
    const { along, across } = squares(length, width)
    expect([along * SQUARE, across * SQUARE]).toEqual([length, width])
    expect(width).toBeLessThanOrEqual(REACH)
  }
  expect(squares(2470, 700)).toEqual({ along: 8, across: 2 })
  expect(squares(300, 100)).toEqual({ along: 1, across: 1 })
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
