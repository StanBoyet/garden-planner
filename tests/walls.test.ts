import { expect, test } from 'vitest'
import { examplePlan } from '../src/model.ts'
import { cutLine, outward, setTop, startSide, topLine, whole } from '../src/walls.ts'

const wall = () => ({ ...examplePlan().site.items[0]! })

test('a wall is level until it has points', () => {
  const w = wall()
  expect(topLine(w).map((p) => p.height)).toEqual([1800, 1800])
  setTop(w, [{ at: 1, height: 2500 }, { at: 0.5, height: 6000 }])
  expect(w.height).toBe(6000)
  // Flat on from the first point back to the end of the wall.
  expect(topLine(w)).toEqual([{ at: 0, height: 6000 }, { at: 0.5, height: 6000 }, { at: 1, height: 2500 }])
})

test('cutting a slope keeps what is lower', () => {
  expect(cutLine([{ at: 0, height: 0 }, { at: 1, height: 2000 }], 1000)).toEqual([{ at: 0, height: 0 }, { at: 0.5, height: 1000 }, { at: 1, height: 1000 }])
  expect(cutLine([{ at: 0, height: 6000 }, { at: 1, height: 2500 }], 1300).every((p) => p.height === 1300)).toBe(true)
})

test('points are measured from an end you can find on the plan', () => {
  const w = wall()
  expect(startSide(w)).toBe('left')
  expect(startSide({ ...w, rot: 180 })).toBe('right')
  expect(startSide({ ...w, length: 200, width: 5000 })).toBe('top')
  expect(startSide({ ...w, length: 200, width: 5000, rot: 180 })).toBe('bottom')
})

test('a deep house goes back from the garden, whichever side it is on', () => {
  const { outline } = examplePlan().site
  const house = { ...wall(), kind: 'building' as const, length: 200, width: 5000, deep: 7000 }
  expect(whole({ ...house, x: -100, y: 2000 }, outline)).toEqual({ thick: 7000, shift: { x: -3400, y: 0 } })
  expect(whole({ ...house, x: 6100, y: 2000 }, outline)).toEqual({ thick: 7000, shift: { x: 3400, y: 0 } })
  // Turned half round, its own left is the plan's right.
  expect(whole({ ...house, x: -100, y: 2000, rot: 180 }, outline).shift.x).toBeCloseTo(3400)
  expect(whole({ ...house, deep: null }, outline).thick).toBe(200)
})

test('a fence knows its back from the garden', () => {
  const { outline } = examplePlan().site
  const fence = { ...wall(), kind: 'fence' as const, length: 100, width: 4000 }
  expect(outward({ ...fence, x: 6050, y: 2000 }, outline).x).toBeCloseTo(1)
  expect(outward({ ...fence, x: -50, y: 2000 }, outline).x).toBeCloseTo(-1)
  expect(outward({ ...wall() }, outline).y).toBeCloseTo(-1)
})
