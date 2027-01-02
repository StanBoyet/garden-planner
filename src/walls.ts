import { bounds, toLocal, toWorld } from './geometry.ts'
import type { Point, SiteItem } from './model.ts'

/** A point of a wall's top: how far along the wall, from 0 to 1, and how high in mm. */
export interface TopPoint { at: number; height: number }

/** Walls and houses are cut here when they would hide the garden. */
export const CUT = 1300

export const hasTop = (item: SiteItem) => item.kind === 'wall' || item.kind === 'building'
/** What can hide the garden, and so can be cut. */
export const cuttable = (item: SiteItem) => hasTop(item) || item.kind === 'fence' || item.kind === 'hedge'
/** A fence or hedge between you and the garden is cut lower still: even 1.3 m would hide the beds behind it. */
export const CUT_NEAR = 300
/** Walls run along their longer side. */
export const runsAlong = (item: SiteItem) => (item.length >= item.width ? 'length' : 'width')
export const run = (item: SiteItem) => Math.max(item.length, item.width)

/** The line along the top of a wall. Level unless it has points of its own. */
export function topLine(item: SiteItem): TopPoint[] {
  const points = hasTop(item) ? item.top : null
  if (!points?.length) return [{ at: 0, height: item.height }, { at: 1, height: item.height }]
  const line = [...points].sort((a, b) => a.at - b.at)
  return [{ at: 0, height: line[0]!.height }, ...line.filter((p) => p.at > 0 && p.at < 1), { at: 1, height: line.at(-1)!.height }]
}

/** The same line, cut off level at a height. */
export function cutLine(line: TopPoint[], cut: number): TopPoint[] {
  const out: TopPoint[] = []
  line.forEach((p, i) => {
    const before = line[i - 1]
    if (before && (before.height - cut) * (p.height - cut) < 0) {
      out.push({ at: before.at + ((cut - before.height) / (p.height - before.height)) * (p.at - before.at), height: cut })
    }
    out.push({ at: p.at, height: Math.min(cut, p.height) })
  })
  return out
}

/** Sets a wall's points and keeps its overall height equal to the highest one. */
export function setTop(item: SiteItem, top: TopPoint[] | null) {
  item.top = top && [...top].sort((a, b) => a.at - b.at)
  if (top) item.height = Math.max(...top.map((p) => p.height))
}

/** Which end of the wall its points are measured from, as seen on the plan. */
export function startSide(item: SiteItem): 'top' | 'right' | 'bottom' | 'left' {
  const a = ((item.rot + (runsAlong(item) === 'length' ? 180 : 270)) * Math.PI) / 180
  const d: Point = { x: Math.cos(a), y: Math.sin(a) }
  if (Math.abs(d.x) > Math.abs(d.y)) return d.x > 0 ? 'right' : 'left'
  return d.y > 0 ? 'bottom' : 'top'
}

export const thickness = (item: SiteItem) => Math.min(item.length, item.width)

/** All of a house, which goes back from the garden further than the plan shows: how thick, and how far its middle lies from the item's own. */
export function whole(item: SiteItem, outline: Point[]): { thick: number; shift: Point } {
  const thin = thickness(item)
  if (item.kind !== 'building' || !item.deep || item.deep <= thin) return { thick: thin, shift: { x: 0, y: 0 } }
  const b = bounds(outline)
  const garden = toLocal(item, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })
  const back = (item.deep - thin) / 2
  return { thick: item.deep, shift: runsAlong(item) === 'length' ? { x: 0, y: garden.y > 0 ? -back : back } : { x: garden.x > 0 ? -back : back, y: 0 } }
}

/** Which way a wall, fence or hedge faces when it turns its back to the garden, on the plan. */
export function outward(item: SiteItem, outline: Point[]): Point {
  const b = bounds(outline)
  const garden = toLocal(item, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })
  const way = runsAlong(item) === 'length' ? { x: 0, y: garden.y > 0 ? -1 : 1 } : { x: garden.x > 0 ? -1 : 1, y: 0 }
  return toWorld({ x: 0, y: 0, rot: item.rot }, way)
}
