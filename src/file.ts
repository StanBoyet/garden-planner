import {
  FORMAT_VERSION, ITEM_KINDS, LIMITS, ROLES, SIDES,
  type Box, type Plan, type Planter, type SiteItem, type Stock,
} from './model.ts'

export class PlanFileError extends Error {}

type Obj = Record<string, unknown>
const fail = (path: string, want: string): never => { throw new PlanFileError(`${path} should be ${want}.`) }

const obj = (v: unknown, path: string): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(path, 'an object')
const list = <T>(v: unknown, path: string, read: (v: unknown, path: string) => T, min = 0): T[] =>
  Array.isArray(v) && v.length >= min && v.length <= 1000
    ? v.map((x, i) => read(x, `${path}[${i + 1}]`))
    : fail(path, min ? `a list of at least ${min}` : 'a list')
const text = (v: unknown, path: string): string => (typeof v === 'string' && v.length <= 200 ? v : fail(path, 'text'))
const id = (v: unknown, path: string): string => text(v, path) || fail(path, 'a non-empty id')
const flag = (v: unknown, path: string): boolean => (typeof v === 'boolean' ? v : fail(path, 'true or false'))
const num = (v: unknown, path: string, [lo, hi]: readonly [number, number] = [-1e6, 1e6]): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fail(path, `a number from ${lo} to ${hi}`)
const int = (v: unknown, path: string, range: readonly [number, number]): number =>
  Number.isInteger(num(v, path, range)) ? (v as number) : fail(path, 'a whole number')
const oneOf = <T extends string>(v: unknown, path: string, allowed: readonly T[]): T =>
  allowed.includes(v as T) ? (v as T) : fail(path, `one of ${allowed.join(', ')}`)
const optional = <T>(v: unknown, read: (v: Obj) => T, path: string): T | null =>
  v === null || v === undefined ? null : read(obj(v, path))

const box = (o: Obj, path: string, range: readonly [number, number]): Box => ({
  id: id(o.id, `${path}.id`), name: text(o.name, `${path}.name`),
  x: num(o.x, `${path}.x`), y: num(o.y, `${path}.y`), rot: num(o.rot, `${path}.rot`, [-360, 360]),
  length: int(o.length, `${path}.length`, range), width: int(o.width, `${path}.width`, range),
})

const readItem = (v: unknown, path: string): SiteItem => {
  const o = obj(v, path)
  const top = o.top === undefined || o.top === null ? null : list(o.top, `${path}.top`, (t, p) => {
    const q = obj(t, p)
    return { at: num(q.at, `${p}.at`, [0, 1]), height: int(q.height, `${p}.height`, [1, 20000]) }
  }, 2)
  return { ...box(o, path, LIMITS.item), top, deep: o.deep === undefined || o.deep === null ? null : int(o.deep, `${path}.deep`, LIMITS.item), kind: oneOf(o.kind, `${path}.kind`, ITEM_KINDS), height: top ? Math.max(...top.map((t) => t.height)) : int(o.height, `${path}.height`, [0, 20000]),
    // Files from before locking existed don't have it.
    locked: o.locked === undefined ? false : flag(o.locked, `${path}.locked`) }
}

const readPlanter = (v: unknown, path: string): Planter => {
  const o = obj(v, path)
  return {
    ...box(o, path, LIMITS.side),
    rows: int(o.rows, `${path}.rows`, LIMITS.rows),
    rim: flag(o.rim, `${path}.rim`),
    legs: optional(o.legs, (l) => ({ height: int(l.height, `${path}.legs.height`, LIMITS.legs) }), `${path}.legs`),
    hoops: optional(o.hoops, (h) => ({
      count: int(h.count, `${path}.hoops.count`, LIMITS.hoops),
      height: int(h.height, `${path}.hoops.height`, LIMITS.hoopHeight),
    }), `${path}.hoops`),
    trellis: optional(o.trellis, (t) => ({
      sides: [...new Set(list(t.sides, `${path}.trellis.sides`, (s, p) => oneOf(s, p, SIDES)))],
      height: int(t.height, `${path}.trellis.height`, LIMITS.trellisHeight),
      spacing: int(t.spacing, `${path}.trellis.spacing`, LIMITS.trellisSpacing),
      verticals: flag(t.verticals, `${path}.trellis.verticals`),
    }), `${path}.trellis`),
  }
}

const readStock = (v: unknown, path: string): Stock => {
  const o = obj(v, path)
  return {
    id: id(o.id, `${path}.id`), name: text(o.name, `${path}.name`),
    thickness: int(o.thickness, `${path}.thickness`, LIMITS.thickness),
    width: int(o.width, `${path}.width`, LIMITS.boardWidth),
    lengths: list(o.lengths, `${path}.lengths`, (l, p) => {
      const e = obj(l, p)
      return {
        length: int(e.length, `${p}.length`, LIMITS.boardLength),
        priceCents: e.priceCents === null || e.priceCents === undefined ? null : int(e.priceCents, `${p}.priceCents`, [0, 1e6]),
      }
    }, 1),
  }
}

export function parsePlan(json: string): Plan {
  let raw: unknown
  try { raw = JSON.parse(json) } catch { throw new PlanFileError('This file is not a garden plan (it is not valid JSON).') }
  const o = obj(raw, 'The file')
  if (typeof o.version === 'number' && o.version > FORMAT_VERSION) {
    throw new PlanFileError('This plan was made with a newer version of the planner. Reload the page and try again.')
  }
  if (o.version !== FORMAT_VERSION) throw new PlanFileError('This file is not a garden plan (no known version number).')
  const site = obj(o.site, 'site')
  const settings = obj(o.settings, 'settings')
  const uses = obj(o.uses, 'uses')
  const stock = list(o.stock, 'stock', readStock, 1)
  const plan: Plan = {
    version: FORMAT_VERSION,
    name: text(o.name, 'name'),
    site: {
      outline: list(site.outline, 'site.outline', (p, path) => {
        const q = obj(p, path)
        return { x: num(q.x, `${path}.x`), y: num(q.y, `${path}.y`) }
      }, 3),
      items: list(site.items, 'site.items', readItem),
      // Files from before the sun existed don't have it.
      north: site.north === undefined || site.north === null ? null : int(site.north, 'site.north', [0, 359]),
    },
    planters: list(o.planters, 'planters', readPlanter),
    stock,
    uses: Object.fromEntries(ROLES.map((r) => [r, oneOf(uses[r], `uses.${r}`, stock.map((s) => s.id))])) as Plan['uses'],
    settings: {
      kerf: int(settings.kerf, 'settings.kerf', LIMITS.kerf),
      maxPostGap: int(settings.maxPostGap, 'settings.maxPostGap', LIMITS.postGap),
      goal: oneOf(settings.goal, 'settings.goal', ['length', 'cost']),
    },
  }
  for (const [name, things] of [['planters', plan.planters], ['site.items', plan.site.items], ['stock', plan.stock]] as const) {
    if (new Set(things.map((t) => t.id)).size !== things.length) fail(name, 'a list without repeated ids')
  }
  return plan
}

export const serializePlan = (plan: Plan) => JSON.stringify(plan, null, 2) + '\n'

export function fileName(plan: Plan): string {
  const slug = plan.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${slug || 'garden'}.garden.json`
}

export function downloadPlan(plan: Plan) {
  const url = URL.createObjectURL(new Blob([serializePlan(plan)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName(plan)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
