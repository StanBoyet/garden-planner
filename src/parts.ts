import { type Plan, type Planter, type Role, type Side, maxLength, stockFor, wallHeight } from './model.ts'

/** One piece of wood. The 3D view draws it and the cut list counts it. */
export interface Part {
  role: Role
  label: string
  stockId: string
  /** Cut length, measured along `axis`. */
  length: number
  axis: 'x' | 'y' | 'z'
  /** Centre and size in the planter's own frame: origin at its centre, on the ground. */
  at: [number, number, number]
  size: [number, number, number]
  /** Width to rip the board down to, when it isn't used at its full width. */
  rip?: number
}

/** Pieces with the same key are cut the same. */
export const pieceKey = (p: Part) => [p.label, p.stockId, p.length, p.rip ?? ''].join('|')

export interface Hoop { x: number; span: number; height: number; foot: number; top: number; length: number }

/** Gaps between floor boards, in millimetres: wide enough to drain, too narrow to lose soil. */
const FLOOR_GAP = { least: 3, usual: 5, most: 10 }

/** Ripped widths go in steps of 5 mm, so that one fence setting does for several boards. */
const by5 = (v: number) => Math.floor(v / 5) * 5

/**
 * Boards side by side from one position to another. Gaps are shared out evenly, and one or two
 * boards are ripped narrower when whole ones would leave the gaps too wide.
 */
export function courses(from: number, to: number, board: number, tight = false): { at: number; width: number }[] {
  const span = to - from
  if (tight && span <= board) return [{ at: (from + to) / 2, width: span }]
  const n = Math.max(0, Math.floor((span - FLOOR_GAP.least) / (board + FLOOR_GAP.least)))
  let widths = Array.from({ length: n }, () => board)
  if ((span - n * board) / (n + 1) > FLOOR_GAP.most) {
    const rest = by5(span - n * board - (n + 2) * FLOOR_GAP.usual)
    // A sliver is no use, so two boards share the narrowing instead.
    if (rest >= 30 || !n) widths.push(Math.max(1, rest))
    else { const half = by5((board + rest) / 2); widths = [...widths.slice(1), half, half] }
  }
  const gap = (span - widths.reduce((sum, w) => sum + w, 0)) / (widths.length + 1)
  let x = from
  return widths.map((width) => { const at = x + gap + width / 2; x += gap + width; return { at, width } })
}

/** Evenly spaced positions from a to b, no further apart than `gap`. */
function spread(a: number, b: number, gap: number): number[] {
  const n = Math.max(1, Math.ceil((b - a) / gap - 1e-9))
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
}

/** Post centres along a run [-half, half]. Adds posts if boards are too short to reach between them. */
function postLine(half: number, inset: number, gap: number, longest: number): number[] {
  const end = half - inset
  for (let g = Math.min(gap, 2 * end); ; g *= 0.8) {
    const posts = spread(-end, end, g)
    if (2 * half <= longest || posts[1]! + half <= longest || g < 100) return posts
  }
}

/** Splits [from, to] into pieces no longer than `longest`, joining only at `joints`. */
export function splitRun(from: number, to: number, joints: number[], longest: number, fromEnd = false): [number, number][] {
  if (fromEnd) {
    return splitRun(-to, -from, joints.map((j) => -j), longest).map(([a, b]): [number, number] => [-b, -a]).toReversed()
  }
  const pieces: [number, number][] = []
  let start = from
  while (to - start > longest) {
    const reachable = joints.filter((j) => j > start + 1 && j < to - 1 && j - start <= longest)
    // Nothing to join on: keep it whole, and the optimiser reports it as too long.
    if (!reachable.length) break
    const next = Math.max(...reachable)
    pieces.push([start, next])
    start = next
  }
  pieces.push([start, to])
  return pieces
}

/** Joints fall on rounded millimetres so that the pieces still add up to the full run. */
const roundAll = (values: number[]) => values.map(Math.round)

export function buildParts(planter: Planter, plan: Plan): { parts: Part[]; hoops: Hoop[] } {
  const parts: Part[] = []
  const wall = stockFor(plan, 'wall')
  const post = stockFor(plan, 'post')
  const T = wall.thickness
  const P = post.width // along the long side
  const Q = post.thickness // along the short side
  const { length: L, width: W, rows } = planter
  const base = planter.legs?.height ?? 0
  const top = base + wallHeight(planter, plan)
  const innerL = L - 2 * T
  const innerW = W - 2 * T
  const trellis = planter.trellis
  const hasTrellis = (side: Side) => !!trellis?.sides.includes(side)

  /** A piece running along x or y. `across` is its centre on the other axis, `z` its underside. */
  const lay = (role: Role, label: string, axis: 'x' | 'y', [a, b]: [number, number], across: number, z: number, depth: number, height: number) => {
    const mid = (a + b) / 2
    parts.push({
      role, label, stockId: plan.uses[role], length: b - a, axis,
      at: axis === 'x' ? [mid, across, z + height / 2] : [across, mid, z + height / 2],
      size: axis === 'x' ? [b - a, depth, height] : [depth, b - a, height],
    })
  }
  const stand = (role: Role, label: string, x: number, y: number, z: number, length: number, dx: number, dy: number) =>
    parts.push({ role, label, stockId: plan.uses[role], length, axis: 'z', at: [x, y, z + length / 2], size: [dx, dy, length] })

  const longest = maxLength(wall)
  const gap = plan.settings.maxPostGap
  const longPosts = roundAll(postLine(L / 2, T + P / 2, gap, longest))
  const shortPosts = roundAll(postLine(innerW / 2, Q / 2, gap, longest))
  const longJoints = longPosts.slice(1, -1)
  const shortJoints = shortPosts.slice(1, -1)

  // Walls. Joints alternate from row to row so they don't line up.
  for (let row = 0; row < rows; row++) {
    const z = base + row * wall.width
    const flip = row % 2 === 1
    for (const sign of [-1, 1]) {
      for (const run of splitRun(-L / 2, L / 2, longJoints, longest, flip)) {
        lay('wall', 'Long side', 'x', run, sign * (W / 2 - T / 2), z, T, wall.width)
      }
      for (const run of splitRun(-innerW / 2, innerW / 2, shortJoints, longest, flip)) {
        lay('wall', 'Short side', 'y', run, sign * (L / 2 - T / 2), z, T, wall.width)
      }
    }
  }

  // Posts. Those on a trellis side carry on up to hold it.
  const addPost = (x: number, y: number, sides: Side[]) => {
    const tall = sides.some(hasTrellis)
    stand('post', tall ? 'Trellis post' : 'Post', x, y, 0, top + (tall ? trellis!.height : 0), P, Q)
  }
  const postX = L / 2 - T - P / 2
  const postY = W / 2 - T - Q / 2
  longPosts.forEach((x, i) => {
    const end: Side[] = i === 0 ? ['left'] : i === longPosts.length - 1 ? ['right'] : []
    const px = i === 0 ? -postX : end.length ? postX : x
    addPost(px, -postY, ['back', ...end])
    addPost(px, postY, ['front', ...end])
  })
  for (const y of shortJoints) {
    addPost(-postX, y, ['left'])
    addPost(postX, y, ['right'])
  }

  if (trellis) {
    const slat = stockFor(plan, 'slat')
    const count = Math.max(1, Math.round(trellis.height / trellis.spacing))
    for (const side of trellis.sides) {
      const long = side === 'back' || side === 'front'
      const sign = side === 'back' || side === 'left' ? -1 : 1
      const axis = long ? 'x' : 'y'
      const half = (long ? innerL : innerW) / 2
      const posts = long ? longPosts : shortPosts
      const postSize = long ? P : Q
      // Horizontals are fixed to the outside face of the posts, above the wall.
      const face = (long ? W : L) / 2 - T
      for (let i = 1; i <= count; i++) {
        const z = top + (trellis.height * i) / count - slat.width
        for (const run of splitRun(-half, half, posts.slice(1, -1), maxLength(slat), i % 2 === 0)) {
          lay('slat', 'Trellis slat', axis, run, sign * (face + slat.thickness / 2), z, slat.thickness, slat.width)
        }
      }
      if (trellis.verticals) {
        const inner = Math.max(1, Math.round((2 * half) / trellis.spacing))
        for (let i = 1; i < inner; i++) {
          const along = -half + (2 * half * i) / inner
          if (posts.some((p) => Math.abs(p - along) < (postSize + slat.width) / 2)) continue
          const across = sign * (face - slat.thickness / 2)
          if (long) stand('slat', 'Trellis upright', along, across, top, trellis.height, slat.width, slat.thickness)
          else stand('slat', 'Trellis upright', across, along, top, trellis.height, slat.thickness, slat.width)
        }
      }
    }
  }

  if (planter.legs) {
    const bearer = stockFor(plan, 'bearer')
    const floor = stockFor(plan, 'floor')
    const t = bearer.thickness
    const clear = innerW / 2 - Q // from the middle to the inner face of the posts
    // Bearers run lengthwise along the inner face of the posts, and the floor boards lie across them.
    const mids = shortJoints.map((y) => Math.round(y + (y < 0 ? 1 : -1) * ((Q + t) / 2)))
    for (const y of [...(clear > t ? [t / 2 - clear, clear - t / 2] : [0]), ...mids]) {
      for (const run of splitRun(-innerL / 2, innerL / 2, longJoints, maxLength(bearer))) {
        lay('bearer', 'Floor bearer', 'x', run, y, base, t, bearer.width)
      }
    }
    const board = (x: number, width: number, run: [number, number]) => {
      if (run[1] - run[0] < 1) return
      lay('floor', width < floor.width ? 'Floor board, ripped' : 'Floor board', 'y', run, x, base + bearer.width, width, floor.thickness)
      if (width < floor.width) parts.at(-1)!.rip = width
    }
    let strip = 0
    const across = (from: number, to: number, tight: boolean, runs: [number, number][]) => {
      for (const { at, width } of courses(from, to, floor.width, tight)) for (const run of runs) board(at, width, run)
      strip++
    }
    const split = (half: number) => splitRun(-half, half, mids, maxLength(floor), strip % 2 === 1)
    const posts = longPosts.map((x, i) => (i === 0 ? -postX : i === longPosts.length - 1 ? postX : x))
    posts.forEach((x, i) => {
      // Level with the posts the boards fit between them, so nothing has to be notched.
      const end = i === 0 || i === posts.length - 1
      const between = shortPosts.slice(1).map((y, j): [number, number] => [shortPosts[j]! + Q / 2, y - Q / 2])
      if (end) { between[0]![0] = -clear; between.at(-1)![1] = clear }
      across(x - P / 2, x + P / 2, true, end ? between : split(clear))
      if (i + 1 < posts.length) across(x + P / 2, posts[i + 1]! - P / 2, false, split(innerW / 2))
    })
  }

  if (planter.rim) {
    const rim = stockFor(plan, 'rim')
    // No rim on a trellis side: its posts are in the way, so the neighbours stop against them.
    const endX = (side: Side) => L / 2 - (hasTrellis(side) ? T + P : 0)
    const endY = (side: Side) => W / 2 - (hasTrellis(side) ? T + Q : rim.width)
    for (const [side, sign] of [['back', -1], ['front', 1]] as const) {
      if (hasTrellis(side)) continue
      for (const run of splitRun(-endX('left'), endX('right'), longJoints, maxLength(rim))) {
        lay('rim', 'Rim, long side', 'x', run, sign * (W / 2 - rim.width / 2), top, rim.width, rim.thickness)
      }
    }
    for (const [side, sign] of [['left', -1], ['right', 1]] as const) {
      if (hasTrellis(side) || endY('back') + endY('front') <= 0) continue
      for (const run of splitRun(-endY('back'), endY('front'), shortJoints, maxLength(rim))) {
        lay('rim', 'Rim, short side', 'y', run, sign * (L / 2 - rim.width / 2), top, rim.width, rim.thickness)
      }
    }
  }

  const hoops: Hoop[] = []
  if (planter.hoops) {
    const { count, height } = planter.hoops
    const a = innerW / 2 - 10
    const foot = Math.min(200, top - base)
    // Half the perimeter of an ellipse (Ramanujan), plus the two straight feet.
    const arc = (Math.PI / 2) * (3 * (a + height) - Math.sqrt((3 * a + height) * (a + 3 * height)))
    const end = innerL / 2 - P - 20
    for (let i = 0; i < count; i++) {
      const x = count === 1 ? 0 : -end + (2 * end * i) / (count - 1)
      hoops.push({ x, span: 2 * a, height, foot, top, length: Math.ceil((arc + 2 * foot) / 10) * 10 })
    }
  }

  return { parts, hoops }
}
