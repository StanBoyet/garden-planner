import { type Plan, type Stock, stockFor } from './model.ts'
import { type Part, buildParts, pieceKey } from './parts.ts'

/** One length to saw off. `pieces` says what it becomes: more than one when it is ripped into narrower ones. */
export interface Cut { length: number; planter: string; label: string; pieces?: { planter: string; key: string }[] }
export interface Option { length: number; priceCents: number | null }
export interface Group { stockId: string; cuts: Cut[]; options: Option[]; kerf: number; goal: 'length' | 'cost' }

export interface Board { length: number; cuts: Cut[]; offcut: number }
export interface GroupResult {
  stockId: string
  boards: Board[]
  tooLong: Cut[]
  optimal: boolean
  bought: number
  used: number
  costCents: number | null
}

export const canMinimiseCost = (plan: Plan) => {
  const used = new Set(Object.values(plan.uses))
  return plan.stock.filter((s) => used.has(s.id)).every((s) => s.lengths.every((l) => l.priceCents !== null))
}

export function cutGroups(plan: Plan): Group[] {
  const byStock = new Map<string, Cut[]>()
  const ripped: Ripped[] = []
  for (const planter of plan.planters) {
    for (const part of buildParts(planter, plan).parts) {
      // Rounding up keeps a piece from being planned shorter than it is drawn.
      const cut = { length: Math.ceil(part.length - 1e-6), planter: planter.name, label: part.label, pieces: [{ planter: planter.id, key: pieceKey(part) }] }
      if (part.rip) { ripped.push({ part, cut }); continue }
      byStock.set(part.stockId, [...(byStock.get(part.stockId) ?? []), cut])
    }
  }
  for (const [stockId, cuts] of ripped.length ? pairRipped(ripped, plan) : []) byStock.set(stockId, [...(byStock.get(stockId) ?? []), ...cuts])
  const goal = plan.settings.goal === 'cost' && canMinimiseCost(plan) ? 'cost' : 'length'
  return plan.stock.filter((s) => byStock.has(s.id)).map((s) => ({
    stockId: s.id, cuts: byStock.get(s.id)!, options: s.lengths, kerf: plan.settings.kerf, goal,
  }))
}

interface Ripped { part: Part; cut: Cut }

/** Narrow pieces of the same length share a board's width where they fit side by side. */
function pairRipped(ripped: Ripped[], plan: Plan): Map<string, Cut[]> {
  const shared: { stock: Stock; length: number; room: number; own: Ripped[] }[] = []
  for (const r of ripped.toSorted((a, b) => b.part.rip! - a.part.rip!)) {
    const stock = plan.stock.find((s) => s.id === r.part.stockId) ?? stockFor(plan, r.part.role)
    const into = shared.find((s) => s.stock === stock && s.length === r.cut.length && s.room >= r.part.rip! + plan.settings.kerf)
    if (into) { into.room -= r.part.rip! + plan.settings.kerf; into.own.push(r) }
    else shared.push({ stock, length: r.cut.length, room: stock.width - r.part.rip!, own: [r] })
  }
  const out = new Map<string, Cut[]>()
  for (const { stock, length, own } of shared) {
    const cut = {
      length, planter: [...new Set(own.map((r) => r.cut.planter))].join(' and '),
      label: `${own[0]!.cut.label} to ${own.map((r) => Math.round(r.part.rip!)).join(' + ')} mm`, pieces: own.flatMap((r) => r.cut.pieces!),
    }
    out.set(stock.id, [...(out.get(stock.id) ?? []), cut])
  }
  return out
}

interface Bin { cap: number; weight: number; length: number }
interface Pattern { bin: Bin; counts: number[] }

/**
 * Cutting stock with several board lengths.
 *
 * A saw cut is only needed between pieces, so n pieces fit when sum(length + kerf) <= board + kerf.
 * Giving every piece and every board one extra kerf turns that into plain packing.
 */
export function solveGroup(group: Group, timeLimitMs = 1500): GroupResult {
  const deadline = performance.now() + timeLimitMs
  const longest = Math.max(0, ...group.options.map((o) => o.length))
  const tooLong = group.cuts.filter((c) => c.length > longest)
  const cuts = group.cuts.filter((c) => c.length <= longest)

  // One number to minimise: total length then board count, or price then total length.
  const weigh = (o: Option) => (group.goal === 'cost' ? (o.priceCents ?? 0) * 1e5 + o.length : o.length * 1e3 + 1)
  const cheapest = new Map<number, Bin>()
  for (const o of group.options) {
    const bin = { cap: o.length + group.kerf, weight: weigh(o), length: o.length }
    const known = cheapest.get(o.length)
    if (!known || bin.weight < known.weight) cheapest.set(o.length, bin)
  }
  const bins = [...cheapest.values()].sort((a, b) => a.cap - b.cap)

  const sizes = [...new Set(cuts.map((c) => c.length))].sort((a, b) => b - a)
  const need = sizes.map((s) => cuts.filter((c) => c.length === s).length)
  const item = sizes.map((s) => s + group.kerf)

  const { patterns, optimal } = pack(bins, item, need, deadline)

  const waiting = new Map(sizes.map((s) => [s, cuts.filter((c) => c.length === s)]))
  const boards = patterns.map(({ bin, counts }): Board => {
    const own = counts.flatMap((n, i) => waiting.get(sizes[i]!)!.splice(0, n))
    const used = own.reduce((sum, c) => sum + c.length, 0) + group.kerf * (own.length - 1)
    return { length: bin.length, cuts: own, offcut: bin.length - used }
  }).sort((a, b) => b.length - a.length || a.offcut - b.offcut)

  const prices = boards.map((b) => {
    const offers = group.options.filter((o) => o.length === b.length)
    return offers.some((o) => o.priceCents === null) ? null : Math.min(...offers.map((o) => o.priceCents!))
  })
  return {
    stockId: group.stockId, boards, tooLong, optimal,
    bought: boards.reduce((sum, b) => sum + b.length, 0),
    used: cuts.reduce((sum, c) => sum + c.length, 0),
    costCents: prices.includes(null) ? null : prices.reduce<number>((sum, p) => sum + p!, 0),
  }
}

function pack(bins: Bin[], item: number[], need: number[], deadline: number): { patterns: Pattern[]; optimal: boolean } {
  const total = item.reduce((sum, s, i) => sum + s * need[i]!, 0)
  if (!total) return { patterns: [], optimal: true }

  // Lower bound: the cheapest set of boards whose usable capacity covers what is left.
  // "Usable" is the fullest a board can actually get with these pieces.
  const maxCap = bins.at(-1)!.cap
  const reach = new Int32Array(maxCap + 1).fill(-1) // copies of the current size used, -1 = unreachable
  const reachable = new Uint8Array(maxCap + 1)
  reachable[0] = 1
  item.forEach((size, i) => {
    for (let c = 0; c <= maxCap; c++) {
      if (reachable[c]) reach[c] = 0
      else {
        const before = c >= size ? reach[c - size]! : -1
        reach[c] = before >= 0 && before < need[i]! ? before + 1 : -1
      }
    }
    for (let c = 0; c <= maxCap; c++) if (reach[c]! >= 0) reachable[c] = 1
  })
  const usable = bins.map((b) => { let c = b.cap; while (!reachable[c]) c--; return c })
  const bound = new Float64Array(total + 1)
  for (let c = 1; c <= total; c++) {
    let best = Infinity
    bins.forEach((b, i) => {
      if (usable[i]) best = Math.min(best, b.weight + bound[Math.max(0, c - usable[i]!)]!)
    })
    bound[c] = best
  }

  let best: Pattern[] = []
  let bestWeight = Infinity
  const keep = (patterns: Pattern[], weight: number) => {
    if (weight < bestWeight) { best = patterns; bestWeight = weight }
  }
  const proven = () => bestWeight <= bound[total]!

  // Starting answers: best-fit decreasing, then greedy fills with a little randomness.
  const random = mulberry32(1)
  const greedyUntil = performance.now() + (deadline - performance.now()) * 0.3
  for (let round = 0; round < 400 && !proven() && (round < 3 || performance.now() < greedyUntil); round++) {
    const patterns = greedy(bins, item, need, round === 0 ? 0 : 0.25 * random(), random)
    keep(patterns, patterns.reduce((sum, p) => sum + p.bin.weight, 0))
  }

  // Exact search: the largest piece left must go somewhere, so try every full board that holds it.
  let timedOut = false
  const seen = new Map<string, number>()
  const search = (left: number[], rest: number, weight: number, chosen: Pattern[]) => {
    if (timedOut || proven()) return
    if (!rest) { keep([...chosen], weight); return }
    if (weight + bound[rest]! >= bestWeight) return
    const key = left.join()
    if ((seen.get(key) ?? Infinity) <= weight) return
    if (seen.size < 300_000) seen.set(key, weight)

    const first = left.findIndex((n) => n > 0)
    const options: { pattern: Pattern; fill: number; loss: number }[] = []
    for (const bin of bins) {
      if (bin.cap < item[first]!) continue
      const counts = item.map(() => 0)
      const fill = (i: number, room: number) => {
        if (timedOut) return
        if ((options.length & 255) === 0 && performance.now() > deadline) { timedOut = true; return }
        if (i === item.length) {
          // Skip boards with room for another piece: a fuller one is never worse.
          if (left.some((n, j) => n > counts[j]! && item[j]! <= room)) return
          const used = bin.cap - room
          options.push({ pattern: { bin, counts: [...counts] }, fill: used, loss: bin.weight + bound[rest - used]! })
          return
        }
        const most = Math.min(left[i]!, Math.floor(room / item[i]!))
        for (let n = most; n >= (i === first ? 1 : 0); n--) {
          counts[i] = n
          fill(i + 1, room - n * item[i]!)
        }
        counts[i] = 0
      }
      fill(first, bin.cap)
    }
    options.sort((a, b) => a.loss - b.loss || b.fill - a.fill)
    for (const { pattern, fill } of options) {
      if (timedOut || proven()) return
      chosen.push(pattern)
      search(left.map((n, i) => n - pattern.counts[i]!), rest - fill, weight + pattern.bin.weight, chosen)
      chosen.pop()
    }
  }
  if (!proven()) search(need, total, 0, [])
  return { patterns: best, optimal: proven() || !timedOut }
}

/** Fills boards one at a time, largest piece first, choosing the board with the best value for what it holds. */
function greedy(bins: Bin[], item: number[], need: number[], noise: number, random: () => number): Pattern[] {
  const left = [...need]
  const patterns: Pattern[] = []
  for (;;) {
    const first = left.findIndex((n) => n > 0)
    if (first < 0) return patterns
    let best: Pattern | null = null
    let bestValue = Infinity
    for (const bin of bins) {
      if (bin.cap < item[first]!) continue
      const counts = item.map(() => 0)
      let room = bin.cap
      for (let i = first; i < item.length; i++) {
        let n = Math.min(left[i]!, Math.floor(room / item[i]!))
        if (i > first && n && random() < noise) n = Math.floor(random() * (n + 1))
        else if (i === first && n > 1 && random() < noise) n = 1 + Math.floor(random() * n)
        counts[i] = n
        room -= n * item[i]!
      }
      const value = (bin.weight / (bin.cap - room)) * (1 + noise * 0.2 * random())
      if (value < bestValue) { bestValue = value; best = { bin, counts } }
    }
    best!.counts.forEach((n, i) => { left[i]! -= n })
    patterns.push(best!)
  }
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
