import { toWorld } from './geometry.ts'
import { type Plan, type Planter, type SiteItem, stockFor, wallHeight } from './model.ts'
import { buildParts } from './parts.ts'
import { daylight, moment, sunAt, sunDirection } from './sun.ts'
import { run, runsAlong, thickness, topLine, whole } from './walls.ts'

// Counts direct sun on the soil of each planter: from spots spread over the bed, look at the sun
// through the day and see whether anything on the plan is in the way.

/** Centre and half size in the blocker's own frame. */
type Cuboid = readonly [x: number, y: number, z: number, hx: number, hy: number, hz: number]

interface Blocker {
  x: number; y: number; cos: number; sin: number
  /** Around everything it has, to rule it out quickly. */
  around: Cuboid
  parts: Cuboid[] | null
  /** A finer test, given where the ray enters and leaves `around`. */
  hit: ((p: number[], d: number[], from: number, to: number) => boolean) | null
}

/** Minutes between two looks at the sun. */
const STEP = 10
const SPOTS = { along: 5, across: 3 }

const span: [number, number] = [0, 0]
/** Whether a ray meets a cuboid, leaving where in `span`. */
function meets(p: number[], d: number[], b: Cuboid): boolean {
  let from = 1e-6
  let to = Infinity
  for (let i = 0; i < 3; i++) {
    const at = p[i]! - b[i]!
    const half = b[i + 3]!
    const v = d[i]!
    if (Math.abs(v) < 1e-9) { if (Math.abs(at) >= half) return false; continue }
    const a = (-half - at) / v
    const c = (half - at) / v
    from = Math.max(from, Math.min(a, c))
    to = Math.min(to, Math.max(a, c))
    if (from >= to) return false
  }
  span[0] = from
  span[1] = to
  return true
}

const place = (box: { x: number; y: number; rot: number }) => {
  const a = (box.rot * Math.PI) / 180
  return { x: box.x, y: box.y, cos: Math.cos(a), sin: Math.sin(a) }
}

function around(parts: Cuboid[]): Cuboid {
  const lo = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p[i]! - p[i + 3]!)))
  const hi = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p[i]! + p[i + 3]!)))
  const mid = lo.map((v, i) => (v + hi[i]!) / 2)
  const half = lo.map((v, i) => (hi[i]! - v) / 2)
  return [mid[0]!, mid[1]!, mid[2]!, half[0]!, half[1]!, half[2]!]
}

function blockItem(item: SiteItem, plan: Plan): Blocker | null {
  const { length: L, width: W, height: H } = item
  const box = (l: number, w: number, low: number, high: number): Cuboid => [0, 0, (low + high) / 2, l / 2, w / 2, (high - low) / 2]
  const solid = (...parts: Cuboid[]): Blocker => ({ ...place(item), around: around(parts), parts, hit: null })
  switch (item.kind) {
    case 'path': case 'paving': return null
    case 'door': case 'hedge': return solid(box(L, W, 0, H))
    // Boards on both sides leave nothing to see through.
    case 'fence': return solid(runsAlong(item) === 'length' ? box(L, W * 0.6, 0, H) : box(L * 0.6, W, 0, H))
    case 'shed': { const slab = Math.min(120, H / 4); return solid(box(L, W, 0, H - slab), box(L + 200, W + 200, H - slab, H)) }
    case 'tree': {
      // The same crown and trunk as in 3D. Trees count as in leaf all year.
      const r = Math.max(L, W) / 2
      const up = Math.min(0.8 * r, H / 2)
      const trunk = r * 0.09 + 25
      const stem: Cuboid = [0, 0, (H - up) / 2, trunk, trunk, (H - up) / 2]
      return { ...place(item), around: around([stem, box(L, W, H - 2 * up, H)]), parts: null, hit: (p, d) => {
        if (meets(p, d, stem)) return true
        const q = [p[0]! / (L / 2), p[1]! / (W / 2), (p[2]! - H + up) / up]
        const v = [d[0]! / (L / 2), d[1]! / (W / 2), d[2]! / up]
        const a = v[0]! ** 2 + v[1]! ** 2 + v[2]! ** 2
        const b = q[0]! * v[0]! + q[1]! * v[1]! + q[2]! * v[2]!
        const c = q[0]! ** 2 + q[1]! ** 2 + q[2]! ** 2 - 1
        return c < 0 || (b < 0 && b * b >= a * c)
      } }
    }
    default: {
      const line = topLine(item)
      const all = run(item)
      const { thick, shift } = item.kind === 'building' ? whole(item, plan.site.outline) : { thick: thickness(item), shift: { x: 0, y: 0 } }
      const axis = runsAlong(item) === 'length' ? 0 : 1
      const high = Math.max(...line.map((p) => p.height))
      const top = (u: number) => {
        const at = Math.min(1, Math.max(0, u / all + 0.5))
        const i = Math.max(1, line.findIndex((p) => p.at >= at))
        const [a, b] = [line[i - 1]!, line[i]!]
        return b.at > a.at ? a.height + ((b.height - a.height) * (at - a.at)) / (b.at - a.at) : Math.max(a.height, b.height)
      }
      return { ...place({ ...toWorld(item, shift), rot: item.rot }), around: axis ? box(thick, all, 0, high) : box(all, thick, 0, high), parts: null, hit: (p, d, from, to) => {
        const below = (t: number) => p[2]! + d[2]! * t < top(p[axis]! + d[axis]! * t)
        // Ray and roof are both straight between the roof's corners, so those are the only places to look.
        if (below(from) || below(to)) return true
        return line.some((c) => {
          const t = ((c.at - 0.5) * all - p[axis]!) / d[axis]!
          return t > from && t < to && below(t)
        })
      } }
    }
  }
}

/** Every piece of wood counts, so a trellis lets through what its openings let through. Hoops are too thin to matter. */
const blockPlanter = (planter: Planter, plan: Plan): Blocker => {
  const parts = buildParts(planter, plan).parts.map(({ at, size }): Cuboid => [at[0], at[1], at[2], size[0] / 2, size[1] / 2, size[2] / 2])
  return { ...place(planter), around: around(parts), parts, hit: null }
}

/** Spots on the soil that can be seen from above, in plan coordinates. */
function spotsOn(planter: Planter, plan: Plan): number[][] {
  const edge = planter.rim ? stockFor(plan, 'rim').width : stockFor(plan, 'wall').thickness
  const l = Math.max(20, planter.length - 2 * edge)
  const w = Math.max(20, planter.width - 2 * edge)
  const z = (planter.legs?.height ?? 0) + wallHeight(planter, plan) - 40
  const long = planter.length >= planter.width
  const [n, m] = long ? [SPOTS.along, SPOTS.across] : [SPOTS.across, SPOTS.along]
  return Array.from({ length: n * m }, (_, i) => {
    const at = toWorld(planter, { x: (((i % n) + 0.5) / n - 0.5) * l, y: ((Math.floor(i / n) + 0.5) / m - 0.5) * w })
    return [at.x, at.y, z]
  })
}

/** Works out minutes of direct sun under a clear sky, averaged over the soil, for any planter on any day. */
export function sunMeter(plan: Plan): (planter: Planter, year: number, day: number) => number {
  const blockers = [...plan.site.items.map((i) => blockItem(i, plan)), ...plan.planters.map((p) => blockPlanter(p, plan))].filter((b) => b !== null)
  const north = plan.site.north ?? 0
  const suns = new Map<string, { minutes: number; directions: number[][][] }>()
  const sunsOn = (year: number, day: number) => {
    const key = `${year} ${day}`
    let found = suns.get(key)
    if (!found) {
      const { rise, length } = daylight(year, day)
      const n = Math.ceil(length / STEP)
      const directions = Array.from({ length: n }, (_, i) => {
        const spot = sunAt(moment(year, day, rise + ((i + 0.5) / n) * length))
        const d = sunDirection({ ...spot, altitude: Math.max(0.01, spot.altitude) }, north)
        // The same direction as each blocker sees it.
        return blockers.map((b) => [d.x * b.cos + d.y * b.sin, -d.x * b.sin + d.y * b.cos, d.z])
      })
      suns.set(key, found = { minutes: length / n, directions })
    }
    return found
  }
  return (planter, year, day) => {
    const { minutes, directions } = sunsOn(year, day)
    const spots = spotsOn(planter, plan)
    let lit = 0
    for (const spot of spots) {
      const seen = blockers.map((b) => {
        const x = spot[0]! - b.x
        const y = spot[1]! - b.y
        return [x * b.cos + y * b.sin, -x * b.sin + y * b.cos, spot[2]!]
      })
      for (const sun of directions) {
        const dark = blockers.some((b, i) => {
          const p = seen[i]!
          const d = sun[i]!
          if (!meets(p, d, b.around)) return false
          const [from, to] = span
          return b.hit ? b.hit(p, d, from, to) : b.parts!.some((part) => meets(p, d, part))
        })
        if (!dark) lit++
      }
    }
    return (lit * minutes) / spots.length
  }
}

/** The usual gardener's classes, by hours of direct sun a day in the growing season. */
export function suits(minutes: number): { name: string; plants: string } {
  if (minutes >= 360) return { name: 'Full sun', plants: 'Good for tomatoes, peppers, courgettes and beans.' }
  if (minutes >= 180) return { name: 'Part shade', plants: 'Good for lettuce, spinach, chard, peas, beets and radishes.' }
  return { name: 'Shade', plants: 'Most vegetables will struggle. Try mint, chives, sorrel or wild garlic.' }
}

