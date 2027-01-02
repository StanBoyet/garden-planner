// The plan: everything the app draws or counts is derived from this object.
// All dimensions are millimetres. Plan axes: x to the right, y down the page, z up.

import type { TopPoint } from './walls.ts'

export const FORMAT_VERSION = 1

export const ROLES = ['wall', 'post', 'rim', 'slat', 'bearer', 'floor'] as const
export type Role = (typeof ROLES)[number]

export const SIDES = ['back', 'right', 'front', 'left'] as const
export type Side = (typeof SIDES)[number]

export const ITEM_KINDS = ['wall', 'fence', 'hedge', 'building', 'shed', 'door', 'tree', 'path', 'paving'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export interface Point { x: number; y: number }

/** A rectangle on the plan: centre, rotation in degrees, and outer size. */
export interface Box extends Point { id: string; name: string; rot: number; length: number; width: number }

/** Paving is ground: planters may stand on it. Everything else is in the way. */
export const isGround = (item: SiteItem) => item.kind === 'paving'

export interface SiteItem extends Box { kind: ItemKind; height: number; /** Heights along a wall or house, or null when its top is level. `height` is then the highest. */ top: TopPoint[] | null; /** How far a house really goes back from the garden, or null when what the plan shows is all of it. */ deep: number | null; /** Can't be moved, resized, turned or deleted. */ locked: boolean }

export interface Trellis { sides: Side[]; height: number; spacing: number; verticals: boolean }

export interface Planter extends Box {
  rows: number
  trellis: Trellis | null
  legs: { height: number } | null
  rim: boolean
  hoops: { count: number; height: number } | null
}

/** The extras a planter can have, with what they start as. */
export const OPTIONS: readonly { key: 'trellis' | 'legs' | 'rim' | 'hoops'; name: string; has: (p: Planter) => boolean; set: (p: Planter, on: boolean) => void }[] = [
  { key: 'trellis', name: 'Trellis', has: (p) => !!p.trellis, set: (p, on) => { p.trellis = on ? { sides: ['back'], height: 1200, spacing: 250, verticals: true } : null } },
  { key: 'legs', name: 'Legs and floor', has: (p) => !!p.legs, set: (p, on) => { p.legs = on ? { height: 400 } : null } },
  { key: 'rim', name: 'Top rim', has: (p) => p.rim, set: (p, on) => { p.rim = on } },
  { key: 'hoops', name: 'Hoops', has: (p) => !!p.hoops, set: (p, on) => {
    p.hoops = on ? { count: Math.max(2, Math.round(p.length / 600) + 1), height: Math.round(p.width / 20) * 10 } : null
  } },
]

/** Square foot gardening in metric: a foot is taken as 30 cm, so a 4 × 4 foot bed is 120 × 120 cm. */
export const SQUARE = 300
/** Widest bed whose middle can be reached from both sides. */
export const REACH = 1200
export const PRESETS = [[2400, 1200], [1200, 1200], [2400, 600], [1200, 600], [900, 900]] as const

/** How many planting squares a planter of this outer size divides into, along and across. */
export const squares = (length: number, width: number) =>
  ({ along: Math.max(1, Math.round(length / SQUARE)), across: Math.max(1, Math.round(width / SQUARE)) })

export interface StockLength { length: number; priceCents: number | null }
export interface Stock { id: string; name: string; thickness: number; width: number; lengths: StockLength[] }

export interface Settings { kerf: number; maxPostGap: number; goal: 'length' | 'cost' }

export interface Plan {
  version: typeof FORMAT_VERSION
  name: string
  /** North is in degrees clockwise from the top of the plan, or null while nobody has said. */
  site: { outline: Point[]; items: SiteItem[]; north: number | null }
  planters: Planter[]
  stock: Stock[]
  /** Which wood each kind of part is cut from. */
  uses: Record<Role, string>
  settings: Settings
}

export const LIMITS = {
  side: [300, 20000],
  item: [20, 100000],
  rows: [1, 20],
  trellisHeight: [200, 3000],
  trellisSpacing: [50, 1000],
  legs: [50, 1500],
  hoops: [1, 30],
  hoopHeight: [100, 2500],
  kerf: [0, 10],
  postGap: [300, 3000],
  thickness: [5, 300],
  boardWidth: [10, 400],
  boardLength: [100, 13000],
} as const satisfies Record<string, readonly [number, number]>

export const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n))

export const newId = () => Math.random().toString(36).slice(2, 10)

export function stockFor(plan: Plan, role: Role): Stock {
  const stock = plan.stock.find((s) => s.id === plan.uses[role])
  if (!stock) throw new Error(`No wood chosen for ${role}`)
  return stock
}

export const maxLength = (stock: Stock) => Math.max(0, ...stock.lengths.map((l) => l.length))

export const wallHeight = (planter: Planter, plan: Plan) => planter.rows * stockFor(plan, 'wall').width

export function newPlanter(plan: Plan, x: number, y: number, length: number, width: number): Planter {
  const taken = new Set(plan.planters.map((p) => p.name))
  let n = 1
  while (taken.has(`Planter ${n}`)) n++
  return { id: newId(), name: `Planter ${n}`, x, y, rot: 0, length, width, rows: 2, trellis: null, legs: null, rim: false, hoops: null }
}

/** An identical planter with its own id and the next free name: "Salads" becomes "Salads 2". */
export function copyPlanter(plan: Plan, planter: Planter): Planter {
  const taken = new Set(plan.planters.map((p) => p.name))
  const root = planter.name.replace(/ \d+$/, '')
  let n = 2
  while (taken.has(`${root} ${n}`)) n++
  return { ...structuredClone(planter), id: newId(), name: `${root} ${n}` }
}

const lengths = (...mm: number[]): StockLength[] => mm.map((length) => ({ length, priceCents: null }))

export function examplePlan(): Plan {
  const base = { rot: 0, trellis: null, legs: null, rim: false, hoops: null }
  return {
    version: FORMAT_VERSION,
    name: 'Example garden',
    site: {
      outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }],
      items: [{ id: 'wall', name: 'Brick wall', kind: 'wall', x: 3000, y: -100, rot: 0, length: 6000, width: 200, height: 1800, top: null, deep: null, locked: false }],
      north: null,
    },
    planters: [
      { ...base, id: 'a', name: 'Tomatoes', x: 1500, y: 400, length: 2400, width: 700, rows: 3,
        trellis: { sides: ['back'], height: 1200, spacing: 250, verticals: true } },
      { ...base, id: 'b', name: 'Salads', x: 1300, y: 2600, length: 2000, width: 1000, rows: 2, hoops: { count: 4, height: 500 } },
      { ...base, id: 'c', name: 'Herbs', x: 4500, y: 2600, length: 1200, width: 600, rows: 2, legs: { height: 500 }, rim: true },
    ],
    stock: [
      { id: 'board', name: 'Board', thickness: 27, width: 145, lengths: lengths(2400, 3000, 4000) },
      { id: 'post', name: 'Post', thickness: 70, width: 70, lengths: lengths(2400, 3000) },
      { id: 'joist', name: 'Joist', thickness: 45, width: 70, lengths: lengths(2400, 3000) },
      { id: 'slat', name: 'Slat', thickness: 20, width: 45, lengths: lengths(2000, 2400) },
    ],
    uses: { wall: 'board', post: 'post', rim: 'board', slat: 'slat', bearer: 'joist', floor: 'board' },
    settings: { kerf: 3, maxPostGap: 1000, goal: 'length' },
  }
}
