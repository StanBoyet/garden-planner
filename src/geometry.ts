import type { Box, Point, SiteItem } from './model.ts'

export interface Dir { x: number; y: number }

/** Unit vector of a box's length. Exact for right angles. */
export function dirOf(rot: number): Dir {
  const r = (rot * Math.PI) / 180
  const snap = (n: number) => (Math.abs(n) < 1e-12 ? 0 : Math.abs(n) > 1 - 1e-12 ? Math.sign(n) : n)
  return { x: snap(Math.cos(r)), y: snap(Math.sin(r)) }
}

export const isSquare = (rot: number) => rot % 90 === 0

export function toWorld(box: Pick<Box, 'x' | 'y' | 'rot'>, p: Point): Point {
  const d = dirOf(box.rot)
  return { x: box.x + p.x * d.x - p.y * d.y, y: box.y + p.x * d.y + p.y * d.x }
}

export function toLocal(box: Pick<Box, 'x' | 'y' | 'rot'>, p: Point): Point {
  const d = dirOf(box.rot)
  const x = p.x - box.x
  const y = p.y - box.y
  return { x: x * d.x + y * d.y, y: -x * d.y + y * d.x }
}

export function corners(b: Box): Point[] {
  const l = b.length / 2
  const w = b.width / 2
  return [{ x: -l, y: -w }, { x: l, y: -w }, { x: l, y: w }, { x: -l, y: w }].map((p) => toWorld(b, p))
}

/** Footprint of a fixed item. Trees are round. */
export function footprint(item: SiteItem): Point[] {
  if (item.kind !== 'tree') return corners(item)
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * 2 * Math.PI
    return toWorld(item, { x: (Math.cos(a) * item.length) / 2, y: (Math.sin(a) * item.width) / 2 })
  })
}

export function bounds(points: Point[]) {
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

const edges = (poly: Point[]): [Point, Point][] => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!])

/** Whether two convex shapes overlap by more than `slack`. */
export function overlaps(a: Point[], b: Point[], slack = 1): boolean {
  for (const [p, q] of [...edges(a), ...edges(b)]) {
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (!len) continue
    const n = { x: (q.y - p.y) / len, y: (p.x - q.x) / len }
    const span = (poly: Point[]) => {
      const d = poly.map((v) => v.x * n.x + v.y * n.y)
      return [Math.min(...d), Math.max(...d)] as const
    }
    const [a0, a1] = span(a)
    const [b0, b1] = span(b)
    if (Math.min(a1, b1) - Math.max(a0, b0) <= slack) return false
  }
  return true
}

export function contains(poly: Point[], p: Point): boolean {
  let inside = false
  for (const [a, b] of edges(poly)) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Whether a box lies fully inside the outline, which may have inward corners. */
export function isInside(outline: Point[], box: Box): boolean {
  const inset = { ...box, length: Math.max(1, box.length - 2), width: Math.max(1, box.width - 2) }
  const shape = corners(inset)
  if (!shape.every((p) => contains(outline, p))) return false
  return !edges(shape).some(([a, b]) => edges(outline).some(([c, d]) => crosses(a, b, c, d)))
}

function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

/** Distance from `from` along unit vector `dir` to the nearest shape edge, or null. */
export function rayDistance(from: Point, dir: Dir, shapes: Point[][]): number | null {
  let best: number | null = null
  for (const shape of shapes) {
    for (const [a, b] of edges(shape)) {
      const ex = b.x - a.x
      const ey = b.y - a.y
      const det = ex * dir.y - ey * dir.x
      if (Math.abs(det) < 1e-9) continue
      const wx = a.x - from.x
      const wy = a.y - from.y
      const t = (ex * wy - ey * wx) / det
      const u = (dir.x * wy - dir.y * wx) / det
      if (t > -1 && u >= 0 && u <= 1 && (best === null || t < best)) best = Math.max(0, t)
    }
  }
  return best
}

export const GRID = 50

/** Snaps a coordinate to a nearby line, else to the grid. */
export function snapValue(v: number, lines: number[], reach: number): number {
  let best = Math.round(v / GRID) * GRID
  let gap = reach
  for (const line of lines) {
    if (Math.abs(line - v) <= gap) { gap = Math.abs(line - v); best = line }
  }
  return best
}

/** Shift that brings either end of [lo, hi] onto a nearby line, else `lo` onto the grid. */
export function snapShift(lo: number, hi: number, lines: number[], reach: number): number {
  let best: number | null = null
  for (const line of lines) {
    for (const end of [lo, hi]) {
      if (Math.abs(line - end) <= reach && (best === null || Math.abs(line - end) < Math.abs(best))) best = line - end
    }
  }
  return best ?? Math.round(lo / GRID) * GRID - lo
}
