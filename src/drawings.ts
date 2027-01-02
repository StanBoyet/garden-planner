// The sheets of the PDF. Drawings come from buildParts(), like the 3D view and the cut list, so the three agree.
import type { Board, GroupResult } from './cuts.ts'
import { bounds, corners, footprint } from './geometry.ts'
import { type Plan, type Planter, type Role, type SiteItem, stockFor, wallHeight } from './model.ts'
import { type Hoop, type Part, buildParts, pieceKey } from './parts.ts'
import { type Fonts, PAGE, Page } from './pdf.ts'

const INK = '#17130F', RED = '#A02E14', FAINT = '#5E5348', RULE = '#CDBBA6', WHITE = '#FFFFFF'
const PAPER = '#F5F1EA', SUN = '#FBE7B2'
/** Where the cover's picture goes, in millimetres. The 3D view draws it with the cover's own background. */
export const PICTURE = { x: 88, y: 0, w: 209, h: 158, paper: PAPER, sun: SUN, sunAt: { x: 198, y: 84, r: 70 } }
const SCALES = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 500, 1000]
const LEFT = 10, RIGHT = 287, FOOT = 185
const WOOD: Record<Role, string> = { wall: '#F8EDD9', post: '#EBD5B0', rim: '#FBF3E4', slat: '#F1DFC0', bearer: '#E6CDA4', floor: '#F5E8D0' }
/** Top, front and right faces in the small 3D view. */
const FACES: Record<Role | 'hoop', [string, string, string]> = {
  wall: ['#F6E6CA', '#E2C598', '#D2AE79'], post: ['#E9CFA4', '#CDA873', '#BC935B'], rim: ['#FAEFDB', '#E8CFA6', '#DABA89'],
  slat: ['#F1DDB9', '#D8B985', '#C8A269'], bearer: ['#DFC294', '#C09A64', '#AE864F'], floor: ['#F0DDBC', '#D9BA88', '#C9A46C'], hoop: [WHITE, WHITE, WHITE],
}
const GROUND: Record<SiteItem['kind'], string> = { wall: '#CDBDAA', fence: '#D8C8AE', hedge: '#A9BC96', building: '#DDD5C9', shed: '#E9D3AC', door: '#A9805F', tree: '#C3D1AE', path: '#EDE7DB', paving: '#E2D2CE' }

type XY = [number, number]
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26))

interface Row { mark: string; name: string; section: string; length: number; count: number }

/** A planter's pieces, and the same pieces counted by kind, each with its letter. */
function pieces(planter: Planter, plan: Plan) {
  const { parts, hoops } = buildParts(planter, plan)
  const rows = new Map<string, Row>()
  for (const p of parts) {
    const key = pieceKey(p)
    const s = plan.stock.find((w) => w.id === p.stockId)!
    const row = rows.get(key) ?? { mark: letter(rows.size), name: p.label, section: `${s.thickness} × ${Math.round(p.rip ?? s.width)}`, length: Math.ceil(p.length - 1e-6), count: 0 }
    row.count++
    rows.set(key, row)
  }
  return { parts, hoops, rows }
}

export const fullHeight = (p: Planter, plan: Plan) => Math.max(
  ...buildParts(p, plan).parts.map((q) => q.at[2] + q.size[2] / 2),
  (p.legs?.height ?? 0) + wallHeight(p, plan) + (p.hoops?.height ?? 0))

/**
 * A chain of dimensions along x ('h') or upwards ('v'). `at` are places on paper and `mm` the real ones,
 * `off` is where the line goes and `from` is the edge it measures.
 */
function chain(pen: Page, dir: 'h' | 'v', at: number[], mm: number[], off: number, from: number) {
  const p = (along: number, across: number): XY => (dir === 'h' ? [along, across] : [across, along])
  const away = Math.sign(off - from)
  pen.line(...p(at[0]!, off), ...p(at.at(-1)!, off), RED)
  for (const a of at) {
    pen.line(...p(a, from + away), ...p(a, off + away * 1.2), RED, 0.1)
    const [x, y] = p(a, off)
    pen.line(x - 0.8, y + 0.8, x + 0.8, y - 0.8, RED, 0.3)
  }
  const write = (along: number, across: number, text: string) => {
    const [x, y] = p(along, across)
    pen.text(x, y, text, { fill: RED, anchor: 'middle', turn: dir === 'v' })
  }
  const size = at.slice(1).map((_, i) => Math.abs(Math.round(mm[i + 1]!) - Math.round(mm[i]!)))
  const room = (i: number, j: number) => Math.abs(at[j]! - at[i]!)
  const wide = (t: string) => pen.measure(t, 2.7) + 1.1
  const last = size.length - 1
  let busy = -Infinity // how far the outer row of numbers is taken, in chain direction
  const s = Math.sign(at.at(-1)! - at[0]!)
  for (let i = 0; i <= last; i++) {
    let j = i
    const own = String(size[i])
    if (room(i, i + 1) < wide(own)) {
      // Too narrow for its number: an end carries it outside, and equal neighbours share one.
      while (j < last && Math.abs(size[j + 1]! - size[i]!) <= 1) j++
      if (j === i && last > 0 && (i === 0 || i === last)) {
        write(i === 0 ? at[0]! - s * (wide(own) / 2 + 0.5) : at.at(-1)! + s * (wide(own) / 2 + 0.5), off - 0.9, own)
        continue
      }
    }
    const run = size.slice(i, j + 1)
    const text = j === i ? own : `${run.length} × ${run.every((v) => v === run[0]) ? '' : '~'}${Math.round(sum(run) / run.length)}`
    const middle = (at[i]! + at[j + 1]!) / 2
    if (j === i && room(i, j + 1) >= wide(text)) write(middle, off - 0.9, text)
    else {
      // Shared or too wide for its place: one row further out, if that is free.
      const start = middle * s - wide(text) / 2
      if (start >= busy) { write(middle, off + (away > 0 ? 3.4 : -1.6), text); busy = start + wide(text) }
    }
    i = j
  }
}

interface Seen { x0: number; x1: number; y0: number; y1: number; part: Part }

/** The parts seen from one side, farthest first. Real millimetres, y down the paper. */
function project(parts: Part[], from: 'front' | 'side' | 'top'): Seen[] {
  const near = { front: (p: Part) => p.at[1], side: (p: Part) => -p.at[0], top: (p: Part) => p.at[2] }[from]
  return [...parts].sort((a, b) => near(a) - near(b)).map((part) => {
    const [x, y, z] = part.at, [a, b, c] = part.size
    const [u, v, w, h] = from === 'front' ? [x, -z, a, c] : from === 'side' ? [y, -z, b, c] : [x, y, a, b]
    return { x0: u - w / 2, x1: u + w / 2, y0: v - h / 2, y1: v + h / 2, part }
  })
}

function tube(pen: Page, points: XY[], wide: number) {
  const w = Math.max(0.5, wide)
  pen.poly(points, { stroke: INK, width: w + 0.2 }, false)
  pen.poly(points, { stroke: WHITE, width: w - 0.15 }, false)
}

const arch = (x: number, y: number, rx: number, ry: number): XY[] =>
  Array.from({ length: 41 }, (_, i) => { const t = (Math.PI * i) / 40; return [x - Math.cos(t) * rx, y - Math.sin(t) * ry] })

function isometric(pen: Page, parts: Part[], hoops: Hoop[], box: { x: number; y: number; w: number; h: number }) {
  const C = Math.cos(Math.PI / 6)
  const at = (x: number, y: number, z: number): XY => [(x - y) * C, (x + y) / 2 - z]
  const feet = hoops.flatMap((h) => [-1, 1].map((side) => ({ role: 'hoop' as const, at: [h.x, (side * h.span) / 2, h.top - h.foot / 2], size: [20, 20, h.foot] })))
  const blocks = [...parts, ...feet].map(({ role, at: c, size }) => {
    const lo = c.map((v, i) => v - size[i]! / 2), hi = c.map((v, i) => v + size[i]! / 2)
    const [a, b, d] = lo as [number, number, number], [e, f, g] = hi as [number, number, number]
    return { role, lo, hi, u0: at(a, f, 0)[0], u1: at(e, b, 0)[0], v0: at(a, b, g)[1], v1: at(e, f, d)[1], behind: [] as number[], done: false }
  })
  type Block = (typeof blocks)[number]
  const before = (b: Block, a: Block) => b.hi.some((v, i) => v <= a.lo[i]! + 1)
  for (const a of blocks) blocks.forEach((b, j) => {
    if (a === b || a.u0 >= b.u1 || b.u0 >= a.u1 || a.v0 >= b.v1 || b.v0 >= a.v1) return
    if (before(b, a) && !before(a, b)) a.behind.push(j)
  })
  const order: Block[] = []
  const visit = (b: Block) => { if (b.done) return; b.done = true; for (const j of b.behind) visit(blocks[j]!); order.push(b) }
  blocks.forEach(visit)
  const arcs = hoops.map((h) => Array.from({ length: 33 }, (_, i) => { const t = (Math.PI * i) / 32; return at(h.x, (-Math.cos(t) * h.span) / 2, h.top + Math.sin(t) * h.height) }))
  const us = [...blocks.flatMap((b) => [b.u0, b.u1]), ...arcs.flat().map((p) => p[0])]
  const vs = [...blocks.flatMap((b) => [b.v0, b.v1]), ...arcs.flat().map((p) => p[1])]
  const u0 = Math.min(...us), v0 = Math.min(...vs), du = Math.max(...us) - u0, dv = Math.max(...vs) - v0
  const k = Math.min(box.w / du, box.h / dv)
  const place = ([u, v]: XY): XY => [box.x + (box.w - k * du) / 2 + (u - u0) * k, box.y + (box.h - k * dv) / 2 + (v - v0) * k]
  const P = (x: number, y: number, z: number) => place(at(x, y, z))
  for (const { role, lo, hi } of order) {
    const [a, b, c] = lo as [number, number, number], [d, e, f] = hi as [number, number, number]
    const [top, front, side] = FACES[role]
    const edge = { stroke: INK, width: 0.14 }
    pen.poly([P(a, b, f), P(d, b, f), P(d, e, f), P(a, e, f)], { fill: top, ...edge })
    pen.poly([P(a, e, c), P(d, e, c), P(d, e, f), P(a, e, f)], { fill: front, ...edge })
    pen.poly([P(d, b, c), P(d, e, c), P(d, e, f), P(d, b, f)], { fill: side, ...edge })
  }
  for (const a of arcs) tube(pen, a.map(place), 20 * k)
}

function mark(pen: Page, x: number, y: number, text: string, hidden = false) {
  pen.ellipse(x, y, 1.9, 1.9, { fill: WHITE, stroke: INK, width: 0.2, ...(hidden ? { dash: [0.7, 0.45] } : {}) })
  pen.text(x, y + 0.95, text, { face: 'bold', anchor: 'middle', max: 3.2 })
}

interface Sheet { number: number; of: number; date: string; plan: Plan }

/** The strip along the foot of every sheet after the cover. */
function footer(pen: Page, { number, of, date, plan }: Sheet, title: string, facts: [string, string][], scale?: number) {
  const y = FOOT
  pen.line(LEFT, y, RIGHT, y, INK, 0.5)
  pen.text(LEFT, y + 9.4, title, { size: 8, face: 'head', max: 82 })
  pen.text(LEFT, y + 15, `${plan.name}. All sizes in mm.`, { size: 3, fill: FAINT, max: 82 })
  const cell = (x: number, name: string, value: string, max: number) => {
    pen.line(x - 4, y + 3, x - 4, y + 15, RULE, 0.15)
    pen.text(x, y + 5.8, name, { size: 2.5, fill: FAINT, max })
    pen.text(x, y + 11, value, { size: 3.8, face: 'bold', max })
  }
  let x = 100
  for (const [name, value] of facts) { cell(x, name, value, scale ? 43 : 30); x += scale ? 49 : 36 }
  if (scale) {
    cell(x, 'Scale on A4', `1:${scale}`, 15)
    const bar = [100, 200, 500, 1000, 2000, 5000, 10000].findLast((b) => b / scale <= 26) ?? 100
    const unit = bar / scale
    pen.rect(x + 16, y + 9, unit / 2, 1.4, { fill: INK, stroke: INK, width: 0.15 })
    pen.rect(x + 16 + unit / 2, y + 9, unit / 2, 1.4, { fill: WHITE, stroke: INK, width: 0.15 })
    pen.text(x + 17.5 + unit, y + 10.7, `${bar} mm`, { size: 2.5 })
  }
  cell(240, 'Drawn', date, 30)
  cell(276, 'Sheet', `${number} / ${of}`, 11)
}

function planterSheet(pen: Page, planter: Planter, sheet: Sheet) {
  const { plan } = sheet
  const { parts, hoops, rows } = pieces(planter, plan)
  const wall = stockFor(plan, 'wall'), post = stockFor(plan, 'post')
  const { length: L, width: W } = planter
  const H = fullHeight(planter, plan), base = planter.legs?.height ?? 0, top = base + wallHeight(planter, plan)
  const rim = planter.rim && parts.some((p) => p.role === 'rim') ? stockFor(plan, 'rim').thickness : 0

  // First-angle projection: the top view goes under the front view, and the view from the left on its right.
  const area = { x: 9, y: 10, w: 206, h: 170 }
  const m = { left: 21, mid: 13, right: 13, above: 15, between: 18, below: 13 }
  const scale = SCALES.find((v) => m.left + m.mid + m.right + (L + W) / v <= area.w && m.above + m.between + m.below + (H + W) / v <= area.h) ?? SCALES.at(-1)!
  const k = 1 / scale
  const sx = (area.w - (m.left + m.mid + m.right + (L + W) * k)) / 3, sy = (area.h - (m.above + m.between + m.below + (H + W) * k)) / 3
  const fl = area.x + m.left + sx, fr = fl + L * k, fx = (fl + fr) / 2
  const gl = fr + m.mid + sx / 2, gr = gl + W * k, gx = (gl + gr) / 2
  const ft = area.y + m.above + sy, fy = ft + H * k
  const tt = fy + m.between + sy / 2, tb = tt + W * k, ty = (tt + tb) / 2
  const views = [
    { x: fx, y: fy, seen: project(parts, 'front'), bonus: 6 },
    { x: gx, y: fy, seen: project(parts, 'side'), bonus: 0 },
    { x: fx, y: ty, seen: project(parts, 'top'), bonus: 0 },
  ]
  for (const v of views) {
    const box = (r: Seen) => [v.x + r.x0 * k, v.y + r.y0 * k, (r.x1 - r.x0) * k, (r.y1 - r.y0) * k] as const
    for (const r of v.seen) pen.rect(...box(r), { fill: WOOD[r.part.role], stroke: INK, width: 0.22 })
    const hidden = new Map(v.seen.filter((r) => r.part.role === 'post' || r.part.role === 'bearer').map((r) => [[r.x0, r.x1, r.y0, r.y1].map(Math.round).join(), r]))
    for (const r of hidden.values()) pen.rect(...box(r), { stroke: INK, width: 0.13, dash: [1.1, 0.7] })
  }
  for (const h of hoops) {
    const x = fx + h.x * k
    tube(pen, [[x, fy - h.top * k], [x, fy - (h.top + h.height) * k]], 20 * k)
    tube(pen, [[x, ty - (h.span / 2) * k], [x, ty + (h.span / 2) * k]], 20 * k)
  }
  const hoop = hoops[0]
  if (hoop) tube(pen, arch(gx, fy - hoop.top * k, (hoop.span / 2) * k, hoop.height * k), 20 * k)
  pen.line(fl - 3, fy, fr + 3, fy, INK, 0.35)
  pen.line(gl - 3, fy, gr + 3, fy, INK, 0.35)

  // Dimensions
  const xs = (v: number[]) => v.map((q) => fx + q * k), zs = (v: number[]) => v.map((q) => fy - q * k)
  const sorted = (v: number[]) => [...new Set(v.map((q) => Math.round(q * 10) / 10))].sort((a, b) => a - b)
  const across = (v: number[]) => { const all = sorted([-L / 2, ...v, L / 2]); return [all, all.map((c) => c + L / 2)] as const }
  chain(pen, 'h', [fl, fr], [0, L], fy + 8, fy)
  chain(pen, 'h', [gl, gr], [0, W], fy + 8, fy)
  chain(pen, 'v', [tb, tt], [0, W], fl - 7, fl)
  const steps = sorted([0, base, top, H])
  if (steps.length > 2) chain(pen, 'v', zs(steps), steps, fl - 7, fl)
  chain(pen, 'v', zs([0, H]), [0, H], steps.length > 2 ? fl - 14 : fl - 7, fl)
  const levels = sorted([0, base, ...Array.from({ length: planter.rows }, (_, i) => base + (i + 1) * wall.width), top + rim,
    ...parts.filter((p) => p.label === 'Trellis slat').map((p) => p.at[2] + p.size[2] / 2)])
  chain(pen, 'v', zs(levels), levels, gr + 8, gr)
  const [centres, centresMm] = across(parts.filter((p) => p.role === 'post' && p.at[1] > 0).map((p) => p.at[0]).filter((x, i, all) => i === all.findIndex((o) => Math.abs(o - x) < 2)))
  chain(pen, 'h', xs(centres), centresMm, tb + 8, tb)
  const uprights = parts.filter((p) => p.label === 'Trellis upright' && p.size[0] > p.size[1]).map((p) => p.at[0])
  const above = uprights.length ? uprights : hoops.length > 1 ? hoops.map((h) => h.x) : []
  const [crown, crownMm] = across(above)
  if (above.length) chain(pen, 'h', xs(crown), crownMm, ft - 5, ft)
  const title = { size: 3.6, face: 'head' } as const
  const ny = ft - (above.length ? 12 : rim || steps.length > 2 ? 5 : 4)
  pen.text(fl, ny, 'Front', title)
  pen.text(gl, ny, 'Left side', title)
  pen.text(fl, tt - 2.2, 'Top', title)

  // Each kind of piece gets its letter on the clearest one in sight.
  const placed: XY[] = []
  for (const [key, row] of rows) {
    let best: { score: number; x: number; y: number; clear: boolean } | null = null
    for (const v of views) v.seen.forEach((r, i) => {
      if (pieceKey(r.part) !== key) return
      const w = (r.x1 - r.x0) * k, h = (r.y1 - r.y0) * k
      for (const f of [0.5, 0.3, 0.7, 0.15, 0.85, 0.4, 0.6]) for (const g of [0.5, 0.25, 0.75]) {
        const X = r.x0 + (r.x1 - r.x0) * f, Y = r.y0 + (r.y1 - r.y0) * g
        const x = v.x + X * k, y = v.y + Y * k
        if (placed.some(([a, b]) => Math.hypot(a - x, b - y) < 4.6)) continue
        const clear = !v.seen.slice(i + 1).some((o) => o.x0 <= X && X <= o.x1 && o.y0 <= Y && Y <= o.y1)
        const score = (clear ? 100 : 0) + Math.min(5, w, h) * 4 + v.bonus - Math.abs(f - (w > 12 ? 0.3 : 0.5)) * 12 - (g === 0.5 ? 0 : 2)
        if (!best || score > best.score) best = { score, x, y, clear }
      }
    })
    const b = best as { x: number; y: number; clear: boolean } | null
    if (!b) continue
    placed.push([b.x, b.y])
    mark(pen, b.x, b.y, row.mark, !b.clear)
  }

  // Right column: the planter in 3D, then what to cut for it.
  const cx = 220, end = RIGHT
  const list = [...rows.values()]
  const lines = list.length + (hoop ? 1 : 0)
  const step = Math.min(6, 108 / lines)
  const ly = 180 - 13 - lines * step
  isometric(pen, parts, hoops, { x: cx, y: 14, w: end - cx, h: Math.min(ly - 24, 84) })
  const small = { size: 2.5, fill: FAINT } as const
  const col = { qty: cx + 13, name: cx + 15.5, section: cx + 54, length: end }
  pen.text(cx, ly, 'Cut list', title)
  pen.text(col.qty, ly + 5.5, 'Qty', { ...small, anchor: 'end' })
  pen.text(col.name, ly + 5.5, 'Part', small)
  pen.text(col.section, ly + 5.5, 'Section', { ...small, anchor: 'end' })
  pen.text(col.length, ly + 5.5, 'Length', { ...small, anchor: 'end' })
  pen.line(cx, ly + 7, end, ly + 7, INK, 0.3)
  const size = Math.min(3, step * 0.62)
  const put = (i: number, code: string, count: number, name: string, section: string, length: number) => {
    const y = ly + 7 + (i + 0.68) * step
    if (code) { if (step > 4.4) mark(pen, cx + 2, y - 0.95, code); else pen.text(cx + 2, y, code, { size, face: 'bold', anchor: 'middle' }) }
    pen.text(col.qty, y, count, { size, face: 'bold', anchor: 'end' })
    pen.text(col.name, y, name, { size, max: 24 })
    pen.text(col.section, y, section, { size, anchor: 'end', max: 15 })
    pen.text(col.length, y, length, { size, face: 'bold', anchor: 'end' })
    pen.line(cx, ly + 7 + (i + 1) * step, end, ly + 7 + (i + 1) * step, RULE, 0.15)
  }
  list.forEach((r, i) => put(i, r.mark, r.count, r.name, r.section, r.length))
  if (hoop) put(list.length, '', hoops.length, 'Hoop, bent tube', '', hoop.length)

  // Notes go in the quarter that the projection leaves free.
  const room = cx - 4 - gl
  const facts: [string, string][] = [
    ['Inside', `${L - 2 * wall.thickness} × ${W - 2 * wall.thickness}`],
    ['Posts', `${parts.filter((p) => p.role === 'post').length}, ${post.thickness} × ${post.width}`],
    ['Boards high', String(planter.rows)],
  ]
  const wide = Math.max(...facts.map(([a]) => pen.measure(a, 2.7))) + 3
  facts.forEach(([name, value], i) => {
    const y = tt + 2.2 + i * 4.6
    pen.text(gl, y, name, { fill: FAINT })
    pen.text(gl + wide, y, value, { face: 'bold', max: room - wide })
  })
  footer(pen, sheet, planter.name, [['Length × width × height', `${L} × ${W} × ${Math.round(H)}`]], scale)
  // How the views are laid out: first angle.
  pen.line(207, FOOT + 3, 207, FOOT + 15, RULE, 0.15)
  const s = { stroke: INK, width: 0.22 }, cy = FOOT + 9.2, axis = [2, 0.5, 0.5, 0.5]
  pen.poly([[211, cy - 1.8], [219, cy - 3.8], [219, cy + 3.8], [211, cy + 1.8]], s)
  pen.ellipse(226, cy, 3.8, 3.8, s)
  pen.ellipse(226, cy, 1.8, 1.8, s)
  pen.line(209.5, cy, 231.5, cy, INK, 0.1, axis)
  pen.line(226, cy - 5.2, 226, cy + 5.2, INK, 0.1, axis)
}

const siteBounds = (plan: Plan) => bounds([...plan.site.outline, ...plan.site.items.flatMap(footprint), ...plan.planters.flatMap(corners)])

/** The garden from above, fitted in a box. Returns its scale and how to place a point on it. */
function garden(pen: Page, plan: Plan, box: { x: number; y: number; w: number; h: number }, scales?: number[]) {
  const all = siteBounds(plan)
  const need = Math.max((all.x1 - all.x0) / box.w, (all.y1 - all.y0) / box.h)
  const scale = scales?.find((v) => v >= need) ?? need
  const k = 1 / scale
  const ox = box.x + (box.w - (all.x1 - all.x0) * k) / 2 - all.x0 * k, oy = box.y + (box.h - (all.y1 - all.y0) * k) / 2 - all.y0 * k
  const at = (p: { x: number; y: number }): XY => [ox + p.x * k, oy + p.y * k]
  pen.poly(plan.site.outline.map(at), { fill: '#EEF0DF' })
  const ground = (i: SiteItem) => i.kind === 'paving' || i.kind === 'path'
  const label = (name: string, points: XY[], style: { size: number; face: 'plain' | 'bold'; fill: string }, second?: string) => {
    const b = bounds(points.map(([x, y]) => ({ x, y })))
    const w = b.x1 - b.x0, h = b.y1 - b.y0
    const turn = h > w * 1.3 && pen.measure(name, style.size, style.face) > w - 2
    const room = (turn ? h : w) - 2, deep = turn ? w : h
    const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2
    if (deep < style.size + 0.4 || room < 6) return
    const two = second && deep > style.size + 5
    const put = (text: string, shift: number, s: object) => pen.text(turn ? x + shift : x, turn ? y : y + shift, text, { ...style, anchor: 'middle', turn, max: room, ...s })
    put(name, two ? -0.3 : style.size * 0.35, {})
    if (two) put(second, 3.3, { size: 2.5, face: 'plain' })
  }
  for (const item of [...plan.site.items].sort((a, b) => Number(ground(b)) - Number(ground(a)))) {
    const shape = footprint(item).map(at)
    pen.poly(shape, { fill: GROUND[item.kind], stroke: FAINT, width: 0.15 })
  }
  pen.poly(plan.site.outline.map(at), { stroke: INK, width: 0.45 })
  return { scale, at, label, all, ground }
}

function planters(pen: Page, plan: Plan, { at, label, scale }: ReturnType<typeof garden>) {
  for (const p of plan.planters) {
    const inside = 2 * stockFor(plan, 'wall').thickness
    pen.poly(corners(p).map(at), { fill: '#EBD5B0', stroke: INK, width: 0.3 })
    if (p.length > inside && p.width > inside && scale < 120) pen.poly(corners({ ...p, length: p.length - inside, width: p.width - inside }).map(at), { fill: '#FBF3E4', stroke: INK, width: 0.13 })
    label(p.name, corners(p).map(at), { size: 3.2, face: 'bold', fill: INK }, `${p.length} × ${p.width}`)
  }
}

function layoutSheet(pen: Page, sheet: Sheet, first: number) {
  const { plan } = sheet
  const view = garden(pen, plan, { x: 26, y: 24, w: 168, h: 138 }, SCALES)
  const { at, scale, label, all, ground } = view
  const area = bounds(plan.site.outline)
  const names = plan.site.items.filter((i) => !ground(i) || !plan.planters.some((p) => corners(p).some((c) => { const b = bounds(footprint(i)); return c.x > b.x0 && c.x < b.x1 && c.y > b.y0 && c.y < b.y1 })))

  // Gaps to whatever planter, or edge of the area, comes first towards the left and the top.
  const boxes = plan.planters.map((p) => bounds(corners(p)))
  const gaps: { from: XY; to: XY; mm: number; turn: boolean }[] = []
  for (const b of boxes) {
    const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2
    const left = Math.max(area.x0, ...boxes.filter((o) => o !== b && o.y0 < y && y < o.y1 && o.x1 <= b.x0).map((o) => o.x1))
    const up = Math.max(area.y0, ...boxes.filter((o) => o !== b && o.x0 < x && x < o.x1 && o.y1 <= b.y0).map((o) => o.y1))
    gaps.push({ from: at({ x: left, y }), to: at({ x: b.x0, y }), mm: b.x0 - left, turn: false }, { from: at({ x, y: up }), to: at({ x, y: b.y0 }), mm: b.y0 - up, turn: true })
  }
  const taken: number[][] = []
  const drawn = gaps.filter((g) => g.mm / scale > pen.measure(String(Math.round(g.mm)), 2.7) + 1.5)
  for (const { from, to, mm, turn } of drawn) {
    pen.line(...from, ...to, RED)
    for (const [x, y] of [from, to]) pen.line(x - 0.8, y + 0.8, x + 0.8, y - 0.8, RED, 0.3)
    // The crossing line of another gap may run through the middle, so look for a free spot along the line.
    const text = String(Math.round(mm)), half = pen.measure(text, 2.7) / 2 + 0.4
    const spot = [0.5, 0.3, 0.7, 0.2, 0.8].map((f): { box: number[]; x: number; y: number; ok: boolean } => {
      const x = from[0] + (to[0] - from[0]) * f - (turn ? 0.9 : 0), y = from[1] + (to[1] - from[1]) * f - (turn ? 0 : 0.9)
      const box = turn ? [x - 2, y - half, x, y + half] : [x - half, y - 2, x + half, y]
      const hit = (o: number[]) => box[0]! < o[2]! && o[0]! < box[2]! && box[1]! < o[3]! && o[1]! < box[3]!
      const crossing = drawn.some((g) => g.turn !== turn && hit([Math.min(g.from[0], g.to[0]), Math.min(g.from[1], g.to[1]), Math.max(g.from[0], g.to[0]), Math.max(g.from[1], g.to[1])]))
      return { box, x, y, ok: !crossing && !taken.some(hit) }
    }).find((s) => s.ok)
    if (!spot) continue
    taken.push(spot.box)
    pen.text(spot.x, spot.y, text, { fill: RED, anchor: 'middle', turn })
  }
  for (const i of names) {
    const shape = footprint(i).map(at), b = bounds(shape.map(([x, y]) => ({ x, y })))
    const busy = pen.measure(i.name, 2.7) / 2
    const mid = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2] as const
    if (ground(i) && taken.some((t) => t[0]! < mid[0] + busy && mid[0] - busy < t[2]! && t[1]! < mid[1] + busy && mid[1] - busy < t[3]!)) continue
    label(i.name, shape, { size: 2.7, face: 'plain', fill: FAINT })
  }
  planters(pen, plan, view)

  const [x0, y0] = at({ x: area.x0, y: area.y0 }), [x1, y1] = at({ x: area.x1, y: area.y1 })
  const [ox, ] = at({ x: all.x0, y: all.y0 }), [, oy] = at({ x: all.x1, y: all.y1 })
  chain(pen, 'h', [x0, x1], [0, area.x1 - area.x0], oy + 8, oy)
  chain(pen, 'v', [y1, y0], [0, area.y1 - area.y0], ox - 7, ox)
  pen.text(LEFT + 11, 16, 'Garden layout', { size: 3.6, face: 'head' })

  // Positions
  const cx = 212, end = RIGHT
  pen.text(cx, 16, 'Planter positions', { size: 3.6, face: 'head' })
  const turned = plan.planters.some((p) => p.rot % 180 !== 0)
  const col = turned ? { left: cx + 47, top: cx + 61, turn: end } : { left: cx + 58, top: end, turn: end }
  const small = { size: 2.5, fill: FAINT } as const
  pen.text(cx, 22, 'Planter', small)
  pen.text(col.left, 22, 'From left', { ...small, anchor: 'end' })
  pen.text(col.top, 22, 'From top', { ...small, anchor: 'end' })
  if (turned) pen.text(col.turn, 22, 'Turned', { ...small, anchor: 'end' })
  pen.line(cx, 23.5, end, 23.5, INK, 0.3)
  const step = Math.min(6, 134 / Math.max(1, plan.planters.length)), size = Math.min(3, step * 0.62)
  plan.planters.forEach((p, i) => {
    const b = boxes[i]!, y = 23.5 + (i + 0.68) * step
    pen.text(cx, y, p.name, { size, face: 'bold', max: 32 })
    pen.text(col.left, y, Math.round(b.x0 - area.x0), { size, anchor: 'end' })
    pen.text(col.top, y, Math.round(b.y0 - area.y0), { size, anchor: 'end' })
    if (turned) pen.text(col.turn, y, `${((Math.round(p.rot * 10) / 10) % 360 + 360) % 360}°`, { size, anchor: 'end' })
    pen.line(cx, 23.5 + (i + 1) * step, end, 23.5 + (i + 1) * step, RULE, 0.15)
    pen.link(cx, 23.5 + i * step, end - cx, step, first + i)
  })
  const y = 23.5 + plan.planters.length * step + 6
  pen.text(cx, y, 'Measured from the left and top edges of the area', { size: 2.7, fill: FAINT })
  pen.text(cx, y + 4, 'to the nearest edge of each planter.', { size: 2.7, fill: FAINT })
  footer(pen, sheet, 'Garden layout', [['Area, length × width', `${Math.round(area.x1 - area.x0)} × ${Math.round(area.y1 - area.y0)}`]], scale)
}

const stockName = (plan: Plan, id: string) => { const s = plan.stock.find((w) => w.id === id); return s ? `${s.name} ${s.thickness} × ${s.width}` : '' }

function shoppingSheets(newPage: () => Page, sheetOf: (page: Page) => Sheet, plan: Plan, results: GroupResult[], first: number): Page[] {
  // What every piece is called on the planter sheets: sheet number, then letter.
  const code = new Map<string, string>()
  plan.planters.forEach((p, i) => { for (const [key, row] of pieces(p, plan).rows) code.set(`${p.id}|${key}`, `${first + i + 1}${row.mark}`) })
  const codeOf = (c: Board['cuts'][number]) => {
    const all = (c.pieces ?? []).map((p) => code.get(`${p.planter}|${p.key}`) ?? '')
    return [...new Set(all)].map((x) => { const n = all.filter((y) => y === x).length; return n > 1 ? `${n} × ${x}` : x }).join(' + ')
  }
  const pages: Page[] = []
  let pen: Page
  let y = 0, x = 0, wide = 0
  // Squeezes a little when that saves a page.
  const kinds = results.map((r) => new Set(r.boards.map((b) => `${b.length}:${b.cuts.map((c) => c.length + codeOf(c)).join()}`)).size).filter((n) => n)
  const need = sum(kinds.map((n) => 8.5 + n * 9.6))
  const tight = need > 158 && need * 0.76 <= 158 ? 158 / need : 1
  const longest = Math.max(1, ...results.flatMap((r) => r.boards.map((b) => b.length)))
  const title = { size: 3.6, face: 'head' } as const
  const open = () => {
    pen = newPage()
    pages.push(pen)
    // The first page shares its width with the list of what to buy.
    x = pages.length === 1 ? 104 : LEFT
    wide = RIGHT - x - 26
    pen.text(x, 16, pages.length === 1 ? 'How to cut it' : 'How to cut it, continued', title)
    y = 21
  }
  open()
  buyList(pen!, plan, results)

  for (const r of results) {
    if (!r.boards.length) continue
    const rows = new Map<string, { board: Board; names: string[]; count: number }>()
    for (const board of r.boards) {
      const names = board.cuts.map(codeOf)
      const key = `${board.length}:${board.cuts.map((c, i) => c.length + names[i]!).join()}`
      const row = rows.get(key)
      if (row) row.count++
      else rows.set(key, { board, names, count: 1 })
    }
    if (y + 15 > 180) open()
    pen!.text(x, y + 3.4, stockName(plan, r.stockId), { size: 3, face: 'bold', max: 90 })
    y += 6 * tight
    for (const { board, names, count } of rows.values()) {
      if (y + 7.6 * tight > 180) { open(); pen!.text(x, y + 3.4, stockName(plan, r.stockId), { size: 3, face: 'bold', max: 90 }); y += 6 }
      const k = wide / longest, left = x + 26, h = 7.6 * tight
      pen!.text(x + 8, y + h * 0.645, `${count} ×`, { size: 3.6, face: 'bold', anchor: 'end' })
      pen!.text(x + 23.5, y + h * 0.645, board.length, { size: 3.2, anchor: 'end' })
      pen!.rect(left, y, board.length * k, h, { fill: WHITE })
      let at = left
      board.cuts.forEach((c, i) => {
        const w = c.length * k
        pen!.rect(at, y, w, h, { fill: '#F1DFC0', stroke: INK, width: 0.2 })
        if (w > 5.5) {
          pen!.text(at + w / 2, y + h * 0.46, c.length, { size: 2.7, face: 'bold', anchor: 'middle', max: w - 0.8 })
          pen!.text(at + w / 2, y + h * 0.84, names[i]!, { size: 2.3, fill: FAINT, anchor: 'middle', max: w - 0.8 })
        }
        at += w + plan.settings.kerf * k
      })
      const right = left + board.length * k
      if (board.offcut > 0 && right - at > 0.3) {
        const from = at
        pen!.clip(from, y, right - from, h, () => { for (let d = from - h; d < right; d += 1.6) pen!.line(d, y + h, d + h, y, RULE, 0.15) })
        pen!.rect(from, y, right - from, h, { stroke: FAINT, width: 0.15 })
        const text = String(board.offcut), tw = pen!.measure(text, 2.5) + 1.4
        if (right - from > tw) {
          pen!.rect((from + right - tw) / 2, y + h / 2 - 1.6, tw, 3.2, { fill: WHITE })
          pen!.text((from + right) / 2, y + h / 2 + 0.9, text, { size: 2.5, fill: FAINT, anchor: 'middle' })
        }
      }
      y += 9.6 * tight
    }
    y += 2.5 * tight
  }
  const bought = sum(results.map((r) => r.bought)), spare = bought - sum(results.map((r) => r.used))
  const cost = results.some((r) => r.costCents === null) ? null : sum(results.map((r) => r.costCents!))
  for (const p of pages) footer(p, sheetOf(p), 'Shopping list', [['Wood to buy', `${(bought / 1000).toFixed(2)} m`], ['Offcuts', `${(spare / 1000).toFixed(2)} m, ${bought ? ((100 * spare) / bought).toFixed(0) : 0}%`], ['Saw cut', `${plan.settings.kerf} mm`], ...(cost === null ? [] : [['Price', `${(cost / 100).toFixed(2)} €`] as [string, string]])])
  return pages
}

function buyList(pen: Page, plan: Plan, results: GroupResult[]) {
  const end = 94
  const rows: [number, string, number][] = []
  const count = (lengths: number[], name: string) => { for (const l of [...new Set(lengths)].sort((a, b) => b - a)) rows.push([lengths.filter((v) => v === l).length, name, l]) }
  for (const r of results) count(r.boards.map((b) => b.length), stockName(plan, r.stockId))
  count(plan.planters.flatMap((p) => buildParts(p, plan).hoops.map((h) => h.length)), 'Hoop tube')
  pen.text(LEFT, 16, 'To buy', { size: 3.6, face: 'head' })
  pen.line(LEFT, 19, end, 19, INK, 0.3)
  const step = Math.min(8, 108 / Math.max(1, rows.length)), size = Math.min(3.4, step * 0.6)
  rows.forEach(([n, name, length], i) => {
    const y = 19 + (i + 0.66) * step
    pen.text(LEFT + 9, y, `${n} ×`, { size, face: 'bold', anchor: 'end' })
    pen.text(LEFT + 12, y, name, { size, max: 54 })
    pen.text(end, y, length, { size, face: 'bold', anchor: 'end' })
    pen.line(LEFT, 19 + (i + 1) * step, end, 19 + (i + 1) * step, RULE, 0.15)
  })
  let y = 19 + rows.length * step + 7
  const say = (text: string, style = {}) => { if (y < 181) pen.text(LEFT, y, text, { size: 2.7, fill: FAINT, max: end - LEFT, ...style }); y += 4 }
  const long = results.flatMap((r) => r.tooLong.map((c) => `${c.planter}: ${c.label.toLowerCase()}, ${c.length}`))
  if (long.length) {
    say('Too long for any length you can buy, so not in this list:', { fill: RED, face: 'bold' })
    const each = [...new Set(long)]
    for (const t of each.slice(0, 4)) say(`${long.filter((l) => l === t).length} × ${t}`, { fill: RED })
    if (each.length > 4) say(`and ${each.length - 4} more`, { fill: RED })
    y += 2
  }
  say('Each piece has the number of its sheet and its letter there.')
  say('Hatched ends are offcuts. Saw cuts are already counted.')
  say(results.every((r) => r.optimal) ? `This is the ${results.length && plan.settings.goal === 'cost' && results.every((r) => r.costCents !== null) ? 'cheapest' : 'shortest'} possible total for these pieces.` : 'This is the best answer found. A slightly better one may exist.')
}

function coverSheet(pen: Page, plan: Plan, link: string, date: string, picture: boolean, first: number) {
  const x = 16, n = plan.planters.length
  pen.rect(0, 0, PAGE.w, PAGE.h, { fill: PAPER })
  // Up to four planters get a large entry each. More go in a tighter list.
  const big = n <= 4
  const cols = big ? Math.max(3, n) : 4
  const shown = Math.min(n, 20)
  const pitch = big ? 20 : 6
  const top = n ? 191 - Math.ceil(shown / cols) * pitch : 191
  const lift = Math.min(1, (top - 6) / 165) // a long list makes the picture smaller
  const { w, h } = PICTURE
  if (picture) pen.picture(297 - w * lift, 0, w * lift, h * lift)
  else {
    pen.ellipse(198, 84 * lift, 70 * lift, 70 * lift, { fill: SUN })
    planters(pen, plan, garden(pen, plan, { x: 110, y: 20, w: 170, h: 128 * lift }))
  }
  const lines: string[] = []
  const size = 16.5
  for (const word of plan.name.trim().split(/\s+/)) {
    const last = lines.at(-1)
    if (last !== undefined && pen.measure(`${last} ${word}`, size, 'head') <= 74) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  const kept = lines.length > 4 ? [...lines.slice(0, 3), lines.slice(3).join(' ')] : lines
  kept.forEach((l, i) => pen.text(x, 32 + i * 15.5, l, { size, face: 'head', max: 78 }))
  let y = 29 + kept.length * 15.5
  pen.text(x, y, 'Workshop drawings', { size: 5, fill: '#2A241E' })
  y += 11
  pen.rect(x, y, 37, 11, { fill: INK })
  pen.text(x + 18.5, y + 7.1, 'See in 3D', { size: 4.4, face: 'bold', fill: PAPER, anchor: 'middle' })
  pen.link(x, y, 37, 11, link)

  const w1 = (PAGE.w - 2 * x) / cols
  if (n) pen.line(x, top - 1, PAGE.w - x, top - 1, INK, 0.5)
  plan.planters.slice(0, shown).forEach((p, i) => {
    const cx = x + (i % cols) * w1, cy = top + Math.floor(i / cols) * pitch
    const dims = `${p.length} × ${p.width} × ${Math.round(fullHeight(p, plan))}`
    if (big) {
      pen.text(cx, cy + 7, p.name, { size: 5.4, face: 'head', max: w1 - 5 })
      pen.text(cx, cy + 12.2, `${dims} mm`, { size: 3.3 })
      pen.text(cx, cy + 16.8, `Sheet ${first + i + 1}`, { size: 3.3, fill: FAINT })
    } else {
      const wide = pen.text(cx, cy + 5, p.name, { size: 3.3, face: 'bold', max: w1 - 36 })
      pen.text(cx + wide + 2, cy + 5, dims, { size: 2.9, fill: FAINT })
    }
    pen.link(cx, cy, w1 - 4, pitch, first + i)
  })
  pen.text(x, 201, n > shown ? `and ${n - shown} more. ${date}` : date, { size: 3, fill: FAINT })
  pen.text(PAGE.w - x, 201, 'grdn.stqn.tech', { size: 3, fill: FAINT, anchor: 'end' })
}

export interface Contents { plan: Plan; link: string; date: string; picture: boolean; layout: boolean; /** The worked out cuts, or null to leave the shopping list out. */ cuts: GroupResult[] | null }

/** Every page of the document, in order: cover, garden layout, one sheet per planter, shopping list. */
export function drawSheets(fonts: Fonts, { plan, link, date, picture, layout, cuts }: Contents): Page[] {
  const pages: Page[] = []
  const newPage = () => new Page(fonts)
  const open = () => { const p = newPage(); pages.push(p); return p }
  const first = layout ? 2 : 1 // index of the first planter's page
  // The shopping list is drawn first, because its length is part of every sheet's "2 / 7".
  const sheet = (page: Page): Sheet => ({ plan, date, number: pages.indexOf(page) + 1, of: pages.length })
  const cover = open()
  const site = layout ? open() : null
  const own = plan.planters.map(() => open())
  if (cuts && plan.planters.length) shoppingSheets(open, sheet, plan, cuts, first)
  coverSheet(cover, plan, link, date, picture, first)
  if (site) layoutSheet(site, sheet(site), first)
  plan.planters.forEach((p, i) => planterSheet(own[i]!, p, sheet(own[i]!)))
  return pages
}
