import { HOLD, cm, s } from './dom.ts'
import {
  GRID, bounds, contains, corners, dirOf, footprint, isInside, isSquare, overlaps, rayDistance, snapShift, snapValue, toLocal, toWorld,
} from './geometry.ts'
import { LIMITS, clamp, copyPlanter, isGround, newPlanter, squares, stockFor, type Box, type Planter, type Point } from './model.ts'
import { type Selection, store } from './store.ts'
import { sunState } from './sun-state.ts'

const SNAP_PX = 9

type Drag =
  | { kind: 'move'; grab: Point; start: Box; moved: boolean; copyOf?: string }
  | { kind: 'size'; ex: -1 | 0 | 1; ey: -1 | 0 | 1; start: Box; off: Point }
  | { kind: 'pan'; from: Point; view: View; moved: boolean; tap: Selection }
  | { kind: 'pinch'; mid: Point; apart: number; view: View }

interface View { x: number; y: number; scale: number } // mm at the top-left corner, mm per pixel

export function planterWarning(planter: Planter): string | null {
  const shape = corners(planter)
  const { site, planters } = store.plan
  const hit = [
    ...planters.filter((p) => p.id !== planter.id).map((p) => ({ name: p.name, shape: corners(p) })),
    ...site.items.filter((i) => !isGround(i)).map((i) => ({ name: i.name, shape: footprint(i) })),
  ].find((o) => overlaps(shape, o.shape))
  if (hit) return `Overlaps ${hit.name}`
  return isInside(site.outline, planter) ? null : 'Outside the area'
}

export class TopView {
  /** Fixed items only move while the area is being edited, so they can't be nudged by accident. */
  areaUnlocked = false
  /** Called on a right-click on a planter or fixed thing. */
  onMenu: (target: NonNullable<Selection>, x: number, y: number) => void = () => {}
  /** Pixels to keep free around the plan when it is fitted, for labels and for buttons lying over it. */
  insets = () => ({ top: 56, right: 56, bottom: 56, left: 56 })
  private host: HTMLElement
  private svg: SVGSVGElement
  private view: View = { x: 0, y: 0, scale: 10 }
  private drag: Drag | null = null
  /** Whether the view still shows the whole plan, so it should follow the window size. */
  private following = true
  private size = { w: 0, h: 0 }
  /** Whether the last pointer was a finger: handles are larger then, and only the selection can be dragged. */
  private touch = matchMedia('(pointer: coarse)').matches
  private fingers = new Map<number, Point>()
  private hold = 0

  constructor(host: HTMLElement) {
    this.host = host
    this.svg = s('svg', { class: 'plan', role: 'application', 'aria-label': 'Plan seen from above. Arrow keys move the selected planter, R turns it.', tabindex: 0 })
    host.append(this.svg)
    this.svg.addEventListener('pointerdown', (e) => this.down(e))
    this.svg.addEventListener('pointermove', (e) => this.move(e))
    this.svg.addEventListener('pointerup', (e) => this.up(e))
    this.svg.addEventListener('pointercancel', (e) => { clearTimeout(this.hold); this.fingers.delete(e.pointerId); store.cancel(); this.drag = null })
    this.svg.addEventListener('contextmenu', (e) => this.menu(e))
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault()
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      this.zoom(Math.exp(clamp(step, [-60, 60]) * 0.006), e)
    }, { passive: false })
    new ResizeObserver(() => {
      const old = this.size
      this.size = { w: host.clientWidth, h: host.clientHeight }
      if (this.following) return this.fit()
      if (!this.size.w || !this.size.h) { this.size = old; return }
      // Keep the middle in the middle, and the selection in sight.
      const k = this.view.scale
      if (old.w) this.view = { ...this.view, x: this.view.x + ((old.w - this.size.w) * k) / 2, y: this.view.y + ((old.h - this.size.h) * k) / 2 }
      this.reveal()
      this.draw()
    }).observe(host)
    store.onChange(() => this.draw())
    const showCopy = (e: KeyboardEvent) => this.svg.classList.toggle('copying', e.altKey)
    addEventListener('keydown', showCopy)
    addEventListener('keyup', showCopy)
    addEventListener('blur', () => this.svg.classList.remove('copying'))
  }

  fit() {
    const { clientWidth: w, clientHeight: ht } = this.host
    if (!w || !ht) return
    const all = [...store.plan.site.outline, ...store.plan.site.items.flatMap(footprint), ...store.plan.planters.flatMap(corners)]
    const b = bounds(all)
    const i = this.insets()
    const scale = Math.max((b.x1 - b.x0) / Math.max(50, w - i.left - i.right), (b.y1 - b.y0) / Math.max(50, ht - i.top - i.bottom), 0.2)
    this.view = { scale, x: (b.x0 + b.x1) / 2 - ((w + i.left - i.right) * scale) / 2, y: (b.y0 + b.y1) / 2 - ((ht + i.top - i.bottom) * scale) / 2 }
    this.following = true
    this.draw()
  }

  /** Moves the view just enough to bring the selection out from under the edges and buttons. */
  private reveal() {
    const box = store.selected
    if (!box) return
    const b = bounds('kind' in box ? footprint(box) : corners(box))
    const i = this.insets()
    const { x, y, scale } = this.view
    const shift = (from: number, to: number, lo: number, hi: number) => (to - from > hi - lo ? 0 : from < lo ? from - lo : to > hi ? to - hi : 0)
    const dx = shift(b.x0, b.x1, x + i.left * scale, x + (this.host.clientWidth - i.right) * scale)
    const dy = shift(b.y0, b.y1, y + i.top * scale, y + (this.host.clientHeight - i.bottom) * scale)
    if (!dx && !dy) return
    this.view = { scale, x: x + dx, y: y + dy }
    this.following = false
  }

  zoom(factor: number, at?: { clientX: number; clientY: number }) {
    const r = this.svg.getBoundingClientRect()
    const px = at ? at.clientX - r.left : r.width / 2
    const py = at ? at.clientY - r.top : r.height / 2
    this.following = false
    const scale = clamp(this.view.scale * factor, [0.3, 200])
    this.view = { scale, x: this.view.x + px * (this.view.scale - scale), y: this.view.y + py * (this.view.scale - scale) }
    this.draw()
  }

  /** Starts dragging a new planter in from the palette. Dropping it outside the plan cancels. */
  dragIn(length: number, width: number, e: PointerEvent) {
    const button = e.currentTarget as HTMLElement
    button.setPointerCapture(e.pointerId)
    let placed = false
    const inside = (ev: PointerEvent) => {
      const r = this.svg.getBoundingClientRect()
      return ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom
    }
    const move = (ev: PointerEvent) => {
      const p = this.at(ev)
      if (!placed) {
        if (!inside(ev)) return
        placed = true
        store.begin()
        const planter = newPlanter(store.plan, p.x, p.y, length, width)
        store.update((plan) => plan.planters.push(planter))
        store.select({ type: 'planter', id: planter.id })
        this.drag = { kind: 'move', grab: p, start: planter, moved: true }
      }
      this.applyMove(p)
    }
    const stop = (ev: PointerEvent) => {
      button.removeEventListener('pointermove', move)
      button.removeEventListener('pointerup', stop)
      button.removeEventListener('pointercancel', stop)
      this.drag = null
      if (!placed) return
      if (ev.type === 'pointerup' && inside(ev)) store.end()
      else store.cancel()
    }
    button.addEventListener('pointermove', move)
    button.addEventListener('pointerup', stop)
    button.addEventListener('pointercancel', stop)
  }

  /** Adds a planter without dragging: in the first free spot, or the middle if there is none. */
  addAnywhere(length: number, width: number) {
    const b = bounds(store.plan.site.outline)
    const planter = newPlanter(store.plan, 0, 0, length, width)
    const paving = store.plan.site.items.filter(isGround).map(footprint)
    const free = (bare: boolean) => {
      for (let y = b.y0 + width / 2; y <= b.y1 - width / 2; y += 2 * GRID) {
        for (let x = b.x0 + length / 2; x <= b.x1 - length / 2; x += 2 * GRID) {
          Object.assign(planter, { x, y })
          if (!planterWarning(planter) && !(bare && paving.some((p) => overlaps(corners(planter), p)))) return true
        }
      }
      return false
    }
    // Open ground first, then paving.
    if (!free(true) && !free(false)) Object.assign(planter, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })
    store.update((plan) => plan.planters.push(planter))
    store.select({ type: 'planter', id: planter.id })
  }

  private at(e: { clientX: number; clientY: number }): Point {
    const r = this.svg.getBoundingClientRect()
    return { x: this.view.x + (e.clientX - r.left) * this.view.scale, y: this.view.y + (e.clientY - r.top) * this.view.scale }
  }

  private menu(e: MouseEvent) {
    // Not every phone sends this for a long press, so fingers have their own timer.
    if (this.fingers.size || (e as PointerEvent).pointerType === 'touch') return e.preventDefault()
    const body = (e.target as Element).closest<SVGElement>('[data-id]')
    // The keyboard's menu key has no pointer position, so it acts on the selection.
    const keyboard = e.button !== 2 && e.target === this.svg
    const target = body ? { type: body.dataset.type as 'planter' | 'item', id: body.dataset.id! }
      : keyboard || (e.target as Element).closest('.handles') ? store.selection : null
    if (!target) return
    e.preventDefault()
    this.onMenu(target, e.clientX, e.clientY)
  }

  private down(e: PointerEvent) {
    // Control-click is a right-click on a Mac.
    if (e.ctrlKey && e.button === 0) return
    if (e.button !== 0 && e.button !== 1) return
    clearTimeout(this.hold)
    const touch = e.pointerType === 'touch'
    if (touch !== this.touch) {
      this.touch = touch
      // Redrawing replaces what was pressed, so look it up again below.
      this.draw()
    }
    if (touch) {
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.svg.setPointerCapture(e.pointerId)
      if (this.fingers.size === 2) {
        // A second finger means zooming, so put back whatever the first one was moving.
        store.cancel()
        this.drag = { kind: 'pinch', ...this.spread(), view: this.view }
      }
      if (this.fingers.size > 1) return
    }
    if (this.drag) return
    const target = (e.target as Element).isConnected ? e.target as Element : document.elementFromPoint(e.clientX, e.clientY) ?? this.svg
    const handle = target.closest<SVGElement>('[data-ex]')
    const body = target.closest<SVGElement>('[data-id]')
    this.svg.setPointerCapture(e.pointerId)
    // Focus is for the arrow keys. A finger only needs the on-screen keyboard to go away.
    if (touch) (document.activeElement as HTMLElement | null)?.blur()
    else this.svg.focus({ preventScroll: true })
    const pressed: Selection = body ? { type: body.dataset.type as 'planter' | 'item', id: body.dataset.id! } : handle ? store.selection : null
    if (touch && pressed) {
      this.hold = window.setTimeout(() => {
        store.cancel()
        this.drag = null
        this.onMenu(pressed, e.clientX, e.clientY)
      }, HOLD.time)
    }
    if (handle && store.selected && e.button === 0) {
      store.begin()
      const start = store.selected
      const ex = Number(handle.dataset.ex) as 0
      const ey = Number(handle.dataset.ey) as 0
      // Where it was grabbed, seen from the handle's middle, so the edge doesn't jump to the pointer.
      const p = this.at(e)
      const middle = toWorld(start, { x: (ex * start.length) / 2, y: (ey * start.width) / 2 })
      this.drag = { kind: 'size', ex, ey, start, off: { x: p.x - middle.x, y: p.y - middle.y } }
      return
    }
    // With a finger, a planter has to be picked before it can be dragged. Otherwise moving around the plan would shift things.
    if (body && e.button === 0 && !(touch && pressed?.id !== store.selection?.id)) {
      store.select(pressed)
      if (store.planter || (this.areaUnlocked && !store.locked)) {
        store.begin()
        const original = store.planter
        if (e.altKey && original) {
          // Option-drag leaves the original in place and moves a copy.
          const copy = copyPlanter(store.plan, original)
          store.update((plan) => plan.planters.push(copy))
          store.select({ type: 'planter', id: copy.id })
          this.drag = { kind: 'move', grab: this.at(e), start: copy, moved: false, copyOf: original.id }
        } else this.drag = { kind: 'move', grab: this.at(e), start: store.selected!, moved: false }
        return
      }
    }
    this.drag = { kind: 'pan', from: { x: e.clientX, y: e.clientY }, view: this.view, moved: !!body && !touch, tap: pressed }
  }

  /** The middle of two fingers on the plan, in pixels, and how far apart they are. */
  private spread() {
    const [a, b] = [...this.fingers.values()] as [Point, Point]
    const r = this.svg.getBoundingClientRect()
    return { mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, apart: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }
  }

  private move(e: PointerEvent) {
    const finger = this.fingers.get(e.pointerId)
    if (finger) this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const d = this.drag
    if (!d) return
    if (d.kind === 'pinch') {
      if (!finger || this.fingers.size < 2) return
      const { mid, apart } = this.spread()
      const scale = clamp((d.view.scale * d.apart) / apart, [0.3, 200])
      this.view = { scale, x: d.view.x + d.mid.x * d.view.scale - mid.x * scale, y: d.view.y + d.mid.y * d.view.scale - mid.y * scale }
      this.following = false
      this.draw()
    } else if (d.kind === 'pan') {
      const dx = e.clientX - d.from.x
      const dy = e.clientY - d.from.y
      if (Math.hypot(dx, dy) > (this.touch ? HOLD.slack : 3)) d.moved = true
      if (!d.moved) return
      clearTimeout(this.hold)
      this.following = false
      this.view = { ...d.view, x: d.view.x - dx * d.view.scale, y: d.view.y - dy * d.view.scale }
      this.draw()
    } else if (d.kind === 'move') this.applyMove(this.at(e))
    else {
      if (Math.hypot(e.movementX, e.movementY) > 2) clearTimeout(this.hold)
      this.applySize(d, this.at(e))
    }
  }

  private up(e: PointerEvent) {
    clearTimeout(this.hold)
    this.fingers.delete(e.pointerId)
    const d = this.drag
    if (d?.kind === 'pinch') {
      const left = [...this.fingers.values()]
      if (left.length > 1) this.drag = { kind: 'pinch', ...this.spread(), view: this.view }
      else this.drag = left[0] ? { kind: 'pan', from: left[0], view: this.view, moved: true, tap: null } : null
      return
    }
    this.drag = null
    if (!d) return
    if (d.kind === 'pan') {
      if (d.moved) return
      store.select(d.tap)
      if (d.tap) { this.reveal(); this.draw() }
    }
    else if (d.kind === 'move' && d.copyOf && !d.moved) {
      // Only a click: don't leave a copy hidden on top of the original.
      store.cancel()
      store.select({ type: 'planter', id: d.copyOf })
    } else store.end()
  }

  /** Lines worth snapping to: the outline's corners and the edges of everything else. */
  private lines(id: string) {
    const { site, planters } = store.plan
    const boxes = [...planters.filter((p) => p.id !== id).map(corners), ...site.items.filter((i) => i.id !== id).map(footprint)].map(bounds)
    return {
      x: [...site.outline.map((p) => p.x), ...boxes.flatMap((b) => [b.x0, b.x1])],
      y: [...site.outline.map((p) => p.y), ...boxes.flatMap((b) => [b.y0, b.y1])],
    }
  }

  private applyMove(p: Point) {
    const d = this.drag
    if (d?.kind !== 'move') return
    const dx = p.x - d.grab.x
    const dy = p.y - d.grab.y
    // A click shouldn't shift anything, so wait for a real drag.
    if (!d.moved && Math.hypot(dx, dy) < (this.touch ? HOLD.slack : 4) * this.view.scale) return
    d.moved = true
    clearTimeout(this.hold)
    const next = { ...d.start, x: d.start.x + dx, y: d.start.y + dy }
    const b = bounds(corners(next))
    const reach = SNAP_PX * this.view.scale
    const lines = this.lines(d.start.id)
    store.edit((box) => {
      box.x = half(next.x + snapShift(b.x0, b.x1, lines.x, reach))
      box.y = half(next.y + snapShift(b.y0, b.y1, lines.y, reach))
    })
  }

  private applySize(d: Extract<Drag, { kind: 'size' }>, p: Point) {
    const { start, ex, ey } = d
    const local = toLocal(start, { x: p.x - d.off.x, y: p.y - d.off.y })
    const dir = dirOf(start.rot)
    const lines = this.lines(start.id)
    const reach = SNAP_PX * this.view.scale
    const range = store.selection?.type === 'item' ? LIMITS.item : LIMITS.side

    const resize = (size: number, sign: -1 | 0 | 1, along: number, axis: Point): [number, number] => {
      if (!sign) return [size, 0]
      let edge = along
      if (isSquare(start.rot)) {
        // Snap the edge where it lies on the plan, then bring it back to the planter's own frame.
        const k = axis.x ? 'x' : 'y'
        edge = (snapValue(start[k] + along * axis[k], lines[k], reach) - start[k]) * axis[k]
      } else edge = sign * (Math.round((sign * along + size / 2) / GRID) * GRID - size / 2)
      const next = Math.round(clamp(sign * edge + size / 2, range))
      return [next, (sign * (next - size)) / 2]
    }
    const [length, mx] = resize(start.length, ex, local.x, dir)
    const [width, my] = resize(start.width, ey, local.y, { x: -dir.y, y: dir.x })
    const centre = toWorld(start, { x: mx, y: my })
    store.edit((box) => Object.assign(box, { length, width, x: half(centre.x), y: half(centre.y) }))
  }

  private draw() {
    const { clientWidth: w, clientHeight: ht } = this.host
    if (!w || !ht) return
    const { x, y, scale } = this.view
    const k = scale // one screen pixel in plan units
    this.svg.setAttribute('viewBox', `${x} ${y} ${w * k} ${ht * k}`)
    const { site, planters } = store.plan
    const sel = store.selected
    const poly = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(' ')

    const grid = s('g', { class: 'grid' })
    const step = [100, 500, 1000, 5000, 10000].find((g) => g / k >= 14) ?? 50000
    for (let gx = Math.ceil(x / step) * step; gx < x + w * k; gx += step) grid.append(s('line', { x1: gx, x2: gx, y1: y, y2: y + ht * k, class: gx % 1000 ? null : 'major' }))
    for (let gy = Math.ceil(y / step) * step; gy < y + ht * k; gy += step) grid.append(s('line', { y1: gy, y2: gy, x1: x, x2: x + w * k, class: gy % 1000 ? null : 'major' }))

    const label = (at: Point, text: string, cls: string, turn = 0) =>
      s('text', { class: cls, 'font-size': 13 * k, transform: `translate(${at.x} ${at.y}) rotate(${upright(turn)})`, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'stroke-width': 4 * k }, text)

    const outlineLabels = site.outline.map((a, i) => {
      const b = site.outline[(i + 1) % site.outline.length]!
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len / k < 50) return null
      const n = { x: (b.y - a.y) / len, y: (a.x - b.x) / len }
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const out = contains(site.outline, { x: mid.x + n.x, y: mid.y + n.y }) ? -1 : 1
      // Clear of anything standing on the edge itself, such as a wall.
      const push = 16 * k + Math.max(0, ...site.items.filter((it) => it.kind !== 'tree').map((it) => {
        const t = footprint(it).map((p) => ({ off: ((p.x - mid.x) * n.x + (p.y - mid.y) * n.y) * out, along: ((p.x - mid.x) * (b.x - a.x) + (p.y - mid.y) * (b.y - a.y)) / len }))
        const near = Math.min(...t.map((q) => q.off)) < 1 && Math.min(...t.map((q) => q.along)) < 0 && Math.max(...t.map((q) => q.along)) > 0
        const far = Math.max(...t.map((q) => q.off))
        return near && far < 1000 ? far : 0
      }))
      return label({ x: mid.x + n.x * out * push, y: mid.y + n.y * out * push }, `${cm(len)} cm`, 'dim', (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI)
    })

    const items = site.items.map((item) => {
      const thin = Math.min(item.length, item.width) / k < 16
      return s('g', { class: `item ${item.kind}${item.id === sel?.id ? ' selected' : ''}${this.areaUnlocked && !item.locked ? ' movable' : ''}`, 'data-id': item.id, 'data-type': 'item' },
        s('polygon', { points: poly(footprint(item)) }),
        thin ? null : label(item, item.name, 'name', item.length >= item.width ? item.rot : item.rot + 90))
    })

    const beds = planters.map((p) => this.drawPlanter(p, label, k))
    this.svg.replaceChildren(
      ...[grid, s('polygon', { class: 'outline', points: poly(site.outline) }), ...outlineLabels, ...items, ...beds].filter((n) => n !== null),
      ...(sel && (store.planter || (this.areaUnlocked && !store.locked)) ? [this.drawHandles(sel, label, k)] : []),
    )
  }

  private drawPlanter(p: Planter, label: (at: Point, t: string, c: string, turn?: number) => SVGTextElement, k: number) {
    const plan = store.plan
    const { length: L, width: W } = p
    const T = p.rim ? stockFor(plan, 'rim').width : stockFor(plan, 'wall').thickness
    const warning = planterWarning(p)
    const inner = { l: Math.max(0, L - 2 * T), w: Math.max(0, W - 2 * T) }
    const g = s('g', { transform: `translate(${p.x} ${p.y}) rotate(${p.rot})` },
      s('rect', { class: 'timber', x: -L / 2, y: -W / 2, width: L, height: W }),
      s('rect', { class: 'soil', x: -inner.l / 2, y: -inner.w / 2, width: inner.l, height: inner.w }))
    const { along, across } = squares(L, W)
    const cell = { l: inner.l / along, w: inner.w / across }
    if (Math.min(cell.l, cell.w) / k > 9) {
      for (let i = 1; i < along; i++) g.append(s('line', { class: 'square', x1: i * cell.l - inner.l / 2, x2: i * cell.l - inner.l / 2, y1: -inner.w / 2, y2: inner.w / 2, 'stroke-width': k }))
      for (let i = 1; i < across; i++) g.append(s('line', { class: 'square', y1: i * cell.w - inner.w / 2, y2: i * cell.w - inner.w / 2, x1: -inner.l / 2, x2: inner.l / 2, 'stroke-width': k }))
    }
    if (p.hoops) {
      for (let i = 0; i < p.hoops.count; i++) {
        const hx = p.hoops.count === 1 ? 0 : -inner.l / 2 + 90 + ((inner.l - 180) * i) / (p.hoops.count - 1)
        g.append(s('line', { class: 'hoop', x1: hx, x2: hx, y1: -inner.w / 2, y2: inner.w / 2, 'stroke-width': 2 * k }))
      }
    }
    for (const side of p.trellis?.sides ?? []) {
      const long = side === 'back' || side === 'front'
      const sign = side === 'back' || side === 'left' ? -1 : 1
      const off = 35
      g.append(long
        ? s('line', { class: 'trellis', x1: -L / 2, x2: L / 2, y1: sign * (W / 2 - off), y2: sign * (W / 2 - off), 'stroke-width': Math.max(40, 4 * k) })
        : s('line', { class: 'trellis', y1: -W / 2, y2: W / 2, x1: sign * (L / 2 - off), x2: sign * (L / 2 - off), 'stroke-width': Math.max(40, 4 * k) }))
    }
    g.append(s('rect', { class: 'edge', x: -L / 2, y: -W / 2, width: L, height: W, 'stroke-width': (p.id === store.selection?.id ? 2.5 : 1.25) * k }))
    const turn = L >= W ? p.rot : p.rot + 90
    const fits = Math.max(L, W) / k > p.name.length * 7 + 12 && Math.min(L, W) / k > 20
    const minutes = sunState.minutes(p)
    const long = Math.max(L, W) / k
    const short = Math.min(L, W) / k
    const sun = minutes === null ? null : `${(minutes / 60).toFixed(1)} h${long > 76 ? ' sun' : ''}`
    // The selected planter also has its size along its edges.
    const room = sun && long > 44 && short > (p.id === store.selection?.id ? 84 : fits ? 38 : 20)
    // Under the name, as it is read.
    const a = upright(turn) * (Math.PI / 180)
    const shift = (by: number) => ({ x: p.x - Math.sin(a) * by * k, y: p.y + Math.cos(a) * by * k })
    return s('g', { class: `planter${warning ? ' bad' : ''}`, 'data-id': p.id, 'data-type': 'planter' },
      s('title', null, warning ? `${p.name}: ${warning}` : p.name), g,
      fits ? label(room ? shift(-8) : p, p.name, 'name', turn) : null, room ? label(shift(fits ? 8 : 0), sun, 'name sun-hours', turn) : null)
  }

  private drawHandles(box: Box, label: (at: Point, t: string, c: string, turn?: number) => SVGTextElement, k: number) {
    const g = s('g', { class: 'handles' })
    const d = dirOf(box.rot)
    const L = box.length / 2
    const W = box.width / 2

    // Free space on each side, measured from the middle and level with every nearby corner,
    // so a neighbour that only faces part of the side still counts.
    if (isPlanterSelection(store.selection)) {
      const shapes = [store.plan.site.outline, ...store.plan.site.items.filter((i) => !isGround(i)).map(footprint), ...store.plan.planters.filter((p) => p.id !== box.id).map(corners)]
      for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const dir = { x: ux * d.x - uy * d.y, y: ux * d.y + uy * d.x }
        const reach = ux ? W : L
        const levels = shapes.flat().flatMap((p) => {
          const q = toLocal(box, p)
          const along = (ux ? q.y : q.x)
          return [(along - 2) / reach, (along + 2) / reach]
        })
        const found = [0, -0.98, 0.98, ...levels].filter((t) => Math.abs(t) < 1).flatMap((t) => {
          const from = toWorld(box, { x: ux * L + Math.abs(uy) * t * L, y: uy * W + Math.abs(ux) * t * W })
          const gap = rayDistance(from, dir, shapes)
          return gap === null ? [] : [{ from, gap }]
        }).sort((a, b) => Math.round(a.gap) - Math.round(b.gap))[0]
        if (!found || found.gap / k < 44) continue
        const to = { x: found.from.x + dir.x * found.gap, y: found.from.y + dir.y * found.gap }
        g.append(s('line', { class: 'gap', x1: found.from.x, y1: found.from.y, x2: to.x, y2: to.y, 'stroke-width': k, 'stroke-dasharray': `${4 * k} ${3 * k}` }),
          label({ x: (found.from.x + to.x) / 2, y: (found.from.y + to.y) / 2 }, cm(found.gap), 'dim gapdim'))
      }
    }

    const hs = (this.touch ? 14 : 10) * k
    // A finger gets a large target that lies mostly outside the box, so the box itself can still be dragged.
    const reach = (e: number): [number, number] => (!this.touch ? [-hs * 1.2, hs * 2.4] : e ? [(e > 0 ? -12 : -32) * k, 44 * k] : [-22 * k, 44 * k])
    for (const ex of [-1, 0, 1] as const) {
      for (const ey of [-1, 0, 1] as const) {
        if (!ex && !ey) continue
        if (this.touch && ((!ex && box.length / k < 110) || (!ey && box.width / k < 110))) continue
        const [hx, hw] = reach(ex)
        const [hy, hh] = reach(ey)
        const at = toWorld(box, { x: ex * L, y: ey * W })
        const angle = (Math.round(((Math.atan2(ey * (ex ? 1 : 1), ex) * 180) / Math.PI + box.rot) / 45) * 45 + 720) % 180
        const cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][angle / 45]
        g.append(s('g', { 'data-ex': ex, 'data-ey': ey, style: `cursor:${cursor}`, transform: `translate(${at.x} ${at.y}) rotate(${box.rot})` },
          s('rect', { class: 'hit', x: hx, y: hy, width: hw, height: hh }),
          s('rect', { class: 'handle', x: -hs / 2, y: -hs / 2, width: hs, height: hs, 'stroke-width': 1.5 * k })))
      }
    }
    const inset = 16 * k
    if (box.length / k > 70 && box.width / k > 60) g.append(label(toWorld(box, { x: 0, y: W - inset }), cm(box.length), 'dim size', box.rot))
    if (box.width / k > 70 && box.length / k > 110) g.append(label(toWorld(box, { x: -L + inset, y: 0 }), cm(box.width), 'dim size', box.rot + 90))
    return g
  }
}

const isPlanterSelection = (sel: Selection) => sel?.type === 'planter'
/** Centres may sit on half millimetres, when a length is odd. */
const half = (n: number) => Math.round(n * 2) / 2
/** Keeps text from being upside down. */
const upright = (deg: number) => { const a = ((deg % 180) + 180) % 180; return a > 90 ? a - 180 : a === 90 ? -90 : a }
