import { expect, test } from 'vitest'
import { corners, isInside, overlaps, rayDistance, snapShift, snapValue, toLocal, toWorld } from '../src/geometry.ts'

const box = (x: number, y: number, length: number, width: number, rot = 0) => ({ id: '', name: '', x, y, length, width, rot })
const L = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }]

test('touching is not overlapping', () => {
  expect(overlaps(corners(box(0, 0, 100, 100)), corners(box(100, 0, 100, 100)))).toBe(false)
  expect(overlaps(corners(box(0, 0, 100, 100)), corners(box(95, 0, 100, 100)))).toBe(true)
  expect(overlaps(corners(box(0, 0, 100, 100)), corners(box(110, 0, 100, 100, 45)))).toBe(true)
})

test('inside an L-shaped area', () => {
  expect(isInside(L, box(500, 500, 1000, 1000))).toBe(true)
  expect(isInside(L, box(3000, 3000, 500, 500))).toBe(false)
  expect(isInside(L, box(2000, 2000, 2000, 300, 135))).toBe(false)
})

test('world and local are inverses', () => {
  const b = box(10, 20, 5, 5, 33)
  const p = toLocal(b, toWorld(b, { x: 7, y: -3 }))
  expect(p.x).toBeCloseTo(7)
  expect(p.y).toBeCloseTo(-3)
})

test('gap to the next edge', () => {
  expect(rayDistance({ x: 1000, y: 1000 }, { x: 1, y: 0 }, [L])).toBe(3000)
  expect(rayDistance({ x: 1000, y: 3000 }, { x: 1, y: 0 }, [L])).toBe(1000)
  expect(rayDistance({ x: 1000, y: 1000 }, { x: 0, y: -1 }, [L])).toBe(1000)
})

test('snapping prefers a nearby line over the grid', () => {
  expect(snapValue(1012, [1017], 20)).toBe(1017)
  expect(snapValue(1012, [1100], 20)).toBe(1000)
  expect(snapShift(103, 503, [510], 20)).toBe(7)
  expect(snapShift(103, 503, [], 20)).toBe(-3)
})
