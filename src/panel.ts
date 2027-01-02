import { type Board, type Cut, type GroupResult, canMinimiseCost } from './cuts.ts'
import { cm, compact, h, hours, metres } from './dom.ts'
import { bounds } from './geometry.ts'
import {
  ITEM_KINDS, LIMITS, OPTIONS, REACH, ROLES, SIDES, clamp, copyPlanter, newId, squares, stockFor, wallHeight, type Planter, type Role, type SiteItem,
} from './model.ts'
import { buildParts } from './parts.ts'
import { solvePlan } from './solve.ts'
import { store } from './store.ts'
import { MONTHS, dateOf, sunState } from './sun-state.ts'
import { planterWarning, type TopView } from './top-view.ts'
import { hasTop, run, setTop, startSide, thickness, type TopPoint } from './walls.ts'

const TABS = { planter: 'Planters', area: 'Area', wood: 'Wood', cuts: 'Shopping list' } as const
type Tab = keyof typeof TABS

const ROLE_NAMES: Record<Role, string> = {
  wall: 'Walls', post: 'Posts', rim: 'Top rim', slat: 'Trellis slats', bearer: 'Floor bearers', floor: 'Floor boards',
}

const sunLabel = (p: Planter) => { const m = sunState.minutes(p); return m === null ? '…' : `${hours(m)} of sun` }

export class Panel {
  private tab: Tab = 'planter'
  private body = h('div', { class: 'panel-body', role: 'tabpanel' })
  private tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Settings' })
  private title = h('h2')
  /** On a phone the settings are a sheet over the plan. These do nothing on a wide screen. */
  readonly sheetBar = h('div', { class: 'sheet-bar' }, this.title, h('button', { type: 'button', onclick: () => this.openSheet(null) }, 'Close'))
  readonly sheet = h('div', { class: 'sheet' }, this.sheetBar, this.body)
  private opened: 'add' | 'panel' | null = null
  private results: GroupResult[] | null = null
  private cutsKey = ''
  private pointerDown = false
  private queued = false

  private top: TopView

  constructor(host: HTMLElement, top: TopView) {
    this.top = top
    host.append(this.tabs, this.sheet)
    // Redrawing between pointer down and up would swallow the click, so wait for it.
    addEventListener('pointerdown', () => { this.pointerDown = true }, true)
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => setTimeout(() => { this.pointerDown = false; if (this.queued) this.queue() }), true)
    let selected = store.selection
    store.onChange(() => {
      if (store.selection !== selected) {
        selected = store.selection
        if (selected) this.show(selected.type === 'planter' ? 'planter' : 'area')
      }
      this.queue()
    })
    this.render()
  }

  openSheet(what: 'add' | 'panel' | null) {
    this.opened = what
    document.body.dataset.sheet = what ?? ''
    this.queue()
  }

  show(tab: Tab) {
    this.tab = tab
    this.top.areaUnlocked = tab === 'area'
    this.body.scrollTop = 0
    this.queue()
  }

  private queue() {
    if (this.queued && !this.pointerDown) { this.queued = false }
    if (this.queued) return
    this.queued = true
    // Dragging on the plan also holds the pointer down, but should update the numbers live.
    if (this.pointerDown && !store.dragging) return
    requestAnimationFrame(() => { this.queued = false; this.render() })
  }

  private render() {
    const active = document.activeElement
    const key = active instanceof HTMLElement && (this.body.contains(active) || this.tabs.contains(active)) ? active.dataset.key : undefined
    const small = compact.matches
    this.title.textContent = this.opened === 'add' ? 'Add a planter' : (this.tab === 'planter' && store.planter?.name) || TABS[this.tab]
    this.tabs.replaceChildren(
      ...(small ? [h('button', { role: 'tab', 'aria-selected': String(this.opened === 'add'), 'data-key': 'tab-add', onclick: () => this.openSheet(this.opened === 'add' ? null : 'add') }, 'Add')] : []),
      ...Object.entries(TABS).map(([id, name]) => {
        const current = id === this.tab && (!small || this.opened === 'panel')
        return h('button', { role: 'tab', 'aria-selected': String(current), 'data-key': `tab-${id}`, onclick: () => {
          if (small && current) return this.openSheet(null)
          this.show(id as Tab)
          this.openSheet('panel')
          store.refresh()
        } }, name)
      }))
    const content = { planter: () => this.planterTab(), area: () => this.areaTab(), wood: () => this.woodTab(), cuts: () => this.cutsTab() }[this.tab]()
    const scroll = this.body.scrollTop
    this.body.replaceChildren(...content)
    this.body.scrollTop = scroll
    if (key) {
      const again = [...this.tabs.children, ...this.body.querySelectorAll<HTMLElement>('[data-key]')].find((e) => (e as HTMLElement).dataset.key === key) as HTMLElement | undefined
      again?.focus({ preventScroll: true })
      if (again instanceof HTMLInputElement && again.type !== 'checkbox') again.select()
    }
  }

  // Fields

  private field(name: string, control: Node, hint?: string) {
    return h('label', { class: 'field' }, h('span', null, name), control, hint ? h('small', null, hint) : null)
  }

  private number(key: string, value: number, range: readonly [number, number], set: (n: number) => void, { unit = 'cm', step = 0, disabled = false } = {}) {
    const per = unit === 'cm' ? 10 : 1
    const input = h('input', {
      type: 'number', 'data-key': key, disabled, value: value / per, min: range[0] / per, max: range[1] / per, step: step || (per === 10 ? 'any' : 1), inputmode: 'decimal',
      onchange: () => {
        const n = input.valueAsNumber
        if (Number.isFinite(n)) set(Math.round(clamp(n * per, range)))
        else input.value = String(value / per)
        this.queue()
      },
    })
    return h('span', { class: 'number' }, input, unit ? h('span', { class: 'unit' }, unit) : null)
  }

  private textInput(key: string, value: string, set: (v: string) => void) {
    const input = h('input', { type: 'text', 'data-key': key, value, maxlength: 60, onchange: () => set(input.value.trim() || value) })
    return input
  }

  private check(key: string, name: string, checked: boolean, set: (on: boolean) => void) {
    const input = h('input', { type: 'checkbox', 'data-key': key, checked, onchange: () => set(input.checked) })
    return h('label', { class: 'check' }, input, h('span', null, name))
  }

  private select<T extends string>(key: string, value: T, options: readonly (readonly [T, string])[], set: (v: T) => void) {
    const el = h('select', { 'data-key': key, onchange: () => set(el.value as T) }, ...options.map(([v, name]) => h('option', { value: v, selected: v === value }, name)))
    return el
  }

  private button(key: string, name: string, onclick: () => void, props: Record<string, unknown> = {}) {
    return h('button', { type: 'button', class: 'plain', 'data-key': key, onclick, ...props }, name)
  }

  private option(key: (typeof OPTIONS)[number]['key'], planter: Planter) {
    const o = OPTIONS.find((x) => x.key === key)!
    return this.check(key, o.name, o.has(planter), (on) => store.editPlanter((q) => o.set(q, on)))
  }

  private turnField(box: { rot: number }, disabled = false) {
    return this.field('Rotation', h('span', { class: 'row' },
      this.number('rot', box.rot, [-360, 360], (n) => store.edit((b) => { b.rot = ((n % 360) + 360) % 360 }), { unit: '°', disabled }),
      this.button('turn', 'Turn 90°', turnSelected, { disabled })))
  }

  // Tabs

  private planterTab(): Node[] {
    const p = store.planter
    if (!p) {
      const all = store.plan.planters
      if (!all.length) return [h('p', { class: 'note' }, compact.matches ? 'No planters yet. Tap Add to choose a size.' : 'No planters yet. Drag one of the sizes above the plan onto it.')]
      return [
        h('p', { class: 'note' }, 'Pick a planter here or on the plan to change it.', sunState.on ? ` Shown with the direct sun on ${dateOf(sunState.day)}.` : ''),
        h('ul', { class: 'picks' }, ...all.map((q) => h('li', null,
          h('button', { type: 'button', 'data-key': `pick-${q.id}`, onclick: () => store.select({ type: 'planter', id: q.id }) },
            h('b', null, q.name), h('span', null, sunState.on ? sunLabel(q) : `${cm(q.length)} × ${cm(q.width)} × ${cm(wallHeight(q, store.plan))} cm`)),
          planterWarning(q) ? h('span', { class: 'warn' }, planterWarning(q)) : null))),
      ]
    }
    const plan = store.plan
    const board = stockFor(plan, 'wall').width
    const edit = (fn: (p: Planter) => void) => store.editPlanter(fn)
    const warning = planterWarning(p)
    const { along, across } = squares(p.length, p.width)
    const T = stockFor(plan, 'wall').thickness
    const t = p.trellis
    const { hoops } = buildParts(p, plan)
    return [
      warning ? h('p', { class: 'warn', role: 'status' }, warning) : null,
      this.field('Name', this.textInput('name', p.name, (v) => edit((q) => { q.name = v }))),
      this.field('Length', this.number('length', p.length, LIMITS.side, (n) => edit((q) => { q.length = n }))),
      this.field('Width', this.number('width', p.width, LIMITS.side, (n) => edit((q) => { q.width = n }))),
      this.field('Wall height', h('span', { class: 'row' },
        this.button('rows-less', '−', () => edit((q) => { q.rows-- }), { disabled: p.rows <= LIMITS.rows[0], 'aria-label': 'One board lower' }),
        this.number('height', p.rows * board, [board, board * LIMITS.rows[1]], (n) => edit((q) => { q.rows = clamp(Math.round(n / board), LIMITS.rows) })),
        this.button('rows-more', '+', () => edit((q) => { q.rows++ }), { disabled: p.rows >= LIMITS.rows[1], 'aria-label': 'One board higher' })),
        `${p.rows} ${p.rows === 1 ? 'board' : 'boards'} of ${cm(board)} cm`),
      this.turnField(p),
      ...this.sunFields(p),
      h('details', { class: 'squares' }, h('summary', null, `${along} × ${across} planting squares`),
        h('p', null, `Square foot gardening splits a bed into squares of about 30 cm. Here each is about ${Math.round((p.length - 2 * T) / along / 10)} × ${Math.round((p.width - 2 * T) / across / 10)} cm.`),
        h('p', null, 'Plants per square: 1 tomato, pepper or cabbage; 4 lettuces; 9 beets, spinach or bush beans; 16 carrots or radishes.')),
      Math.min(p.length, p.width) > REACH ? h('p', { class: 'note' }, `Wider than ${cm(REACH)} cm, so the middle is hard to reach.`) : null,
      h('fieldset', null,
        this.option('trellis', p),
        ...(t ? [
          h('div', { class: 'sides', role: 'group', 'aria-label': 'Trellis sides' }, ...SIDES.map((side) =>
            this.check(`side-${side}`, side[0]!.toUpperCase() + side.slice(1), t.sides.includes(side), (on) => edit((q) => {
              const sides = on ? [...t.sides, side] : t.sides.filter((s) => s !== side)
              q.trellis = sides.length ? { ...t, sides } : null
            })))),
          h('small', null, 'Sides turn with the planter. Back is the top edge at 0°.'),
          this.field('Height above the wall', this.number('t-height', t.height, LIMITS.trellisHeight, (n) => edit((q) => { q.trellis!.height = n }))),
          this.field('Slat spacing', this.number('t-spacing', t.spacing, LIMITS.trellisSpacing, (n) => edit((q) => { q.trellis!.spacing = n }))),
          this.check('t-vert', 'Upright slats too', t.verticals, (on) => edit((q) => { q.trellis!.verticals = on })),
        ] : [])),
      h('fieldset', null,
        this.option('legs', p),
        p.legs ? this.field('Leg height', this.number('l-height', p.legs.height, LIMITS.legs, (n) => edit((q) => { q.legs!.height = n })), 'Below the walls. The floor boards lie across, between the posts.') : null),
      h('fieldset', null,
        this.option('rim', p),
        p.rim && t ? h('small', null, 'Trellis sides get no rim, because the posts are in the way.') : null),
      h('fieldset', null,
        this.option('hoops', p),
        ...(p.hoops ? [
          this.field('Number', this.number('h-count', p.hoops.count, LIMITS.hoops, (n) => edit((q) => { q.hoops!.count = n }), { unit: '' })),
          this.field('Height above the wall', this.number('h-height', p.hoops.height, LIMITS.hoopHeight, (n) => edit((q) => { q.hoops!.height = n })), `${hoops.length} tubes of ${cm(hoops[0]!.length)} cm`),
        ] : [])),
      h('div', { class: 'row actions' },
        this.button('copy', 'Duplicate', duplicateSelected),
        this.button('remove', 'Delete', deleteSelected),
        this.button('wood', 'Choose the wood', () => { this.show('wood'); store.refresh() }),
        this.button('done', 'All planters', () => store.select(null))),
    ].filter((n) => n !== null)
  }

  private sunFields(p: Planter): Node[] {
    if (!sunState.on) return [h('p', { class: 'note' }, 'Turn on Sun above the 3D view to see how much sun this planter gets.')]
    const sun = sunState.of(p)
    if (!sun) return [h('p', { class: 'note' }, 'Working out the sun…')]
    const most = Math.max(...sun.months, 60)
    return [h('fieldset', { class: 'sun' },
      h('p', null, h('b', null, hours(sun.today)), ` of direct sun on ${dateOf(sunState.day)}`),
      h('ol', { class: 'year', 'aria-label': 'Hours of direct sun by month' }, ...sun.months.map((m, i) =>
        h('li', { 'aria-label': `${MONTHS[i]}: ${hours(m)}` }, h('span', null, String(Math.round(m / 60))), h('i', { style: `height:${((m / most) * 3).toFixed(2)}rem` }), h('small', null, MONTHS[i]![0]!)))),
      h('p', null, h('b', null, sun.suits.name), ` in the growing season: ${hours(sun.season)} a day on average from April to September. ${sun.suits.plants}`),
      h('small', null, 'Under a clear sky. Clouds take away more than half of that in Belgium.'))]
  }

  private areaTab(): Node[] {
    const { outline, items, north } = store.plan.site
    const b = bounds(outline)
    const rect = outline.length === 4 && outline.every((p) => (p.x === b.x0 || p.x === b.x1) && (p.y === b.y0 || p.y === b.y1))
    const item = store.item
    const edit = (fn: (i: SiteItem) => void) => store.edit((x) => fn(x as SiteItem))
    const range = [500, 100000] as const
    return [
      h('h2', null, 'Outline'),
      ...(rect ? [
        this.field('Length', this.number('a-l', b.x1 - b.x0, range, (n) => store.update((p) => { for (const q of p.site.outline) if (q.x === b.x1) q.x = b.x0 + n }))),
        this.field('Depth', this.number('a-w', b.y1 - b.y0, range, (n) => store.update((p) => { for (const q of p.site.outline) if (q.y === b.y1) q.y = b.y0 + n }))),
      ] : []),
      h('details', { ...(rect ? {} : { open: true }) }, h('summary', null, 'Corners'),
        h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Across'), h('th', null, 'Down'), h('th', null, h('span', { class: 'sr' }, 'Actions')))),
          h('tbody', null, ...outline.map((p, i) => h('tr', null,
            h('td', null, this.number(`c${i}x`, p.x, [-100000, 100000], (n) => store.update((q) => { q.site.outline[i]!.x = n }))),
            h('td', null, this.number(`c${i}y`, p.y, [-100000, 100000], (n) => store.update((q) => { q.site.outline[i]!.y = n }))),
            h('td', { class: 'row' },
              this.button(`c${i}add`, 'Add after', () => store.update((q) => {
                const next = outline[(i + 1) % outline.length]!
                q.site.outline.splice(i + 1, 0, { x: Math.round((p.x + next.x) / 2), y: Math.round((p.y + next.y) / 2) })
              }), { 'aria-label': `Add a corner after corner ${i + 1}` }),
              this.button(`c${i}del`, 'Delete', () => store.update((q) => { q.site.outline.splice(i, 1) }), { disabled: outline.length <= 3, 'aria-label': `Delete corner ${i + 1}` }))))))),
      h('h2', null, 'North'),
      this.field('Direction of north', this.number('north', north ?? 0, [-360, 360], (n) => store.update((p) => { p.site.north = (n + 360) % 360 }), { unit: '°' }),
        `${north === null ? 'Not set yet. ' : ''}${compact.matches ? 'Or turn the compass on the plan.' : 'Or turn the compass in the corner of the plan.'} 0 is the top of the plan, 90 the right.`),
      h('h2', null, 'Fixed things'),
      h('p', { class: 'note' }, 'Walls, doors, trees and paths. You can move them on the plan while this tab is open, unless they are locked.'),
      h('ul', { class: 'picks' }, ...items.map((i) => h('li', null,
        h('button', { type: 'button', 'data-key': `item-${i.id}`, 'aria-pressed': String(i.id === item?.id), onclick: () => store.select(i.id === item?.id ? null : { type: 'item', id: i.id }) },
          h('b', null, i.name), h('span', null, `${i.locked ? 'Locked, ' : ''}${cm(i.length)} × ${cm(i.width)} × ${cm(i.height)} cm`)),
        i.id === item?.id ? h('div', { class: 'sub' },
          this.check('i-lock', 'Locked in place', i.locked, (on) => edit((x) => { x.locked = on })),
          this.field('Name', this.textInput('i-name', i.name, (v) => edit((x) => { x.name = v }))),
          this.field('Kind', this.select('i-kind', i.kind, ITEM_KINDS.map((k) => [k, k[0]!.toUpperCase() + k.slice(1)] as const), (v) => edit((x) => { x.kind = v }))),
          this.field('Length', this.number('i-l', i.length, LIMITS.item, (n) => edit((x) => { x.length = n }), { disabled: i.locked })),
          this.field('Width', this.number('i-w', i.width, LIMITS.item, (n) => edit((x) => { x.width = n }), { disabled: i.locked })),
          ...this.heightFields(i, edit),
          ...(i.kind === 'building' ? [this.field('Full depth', this.number('i-deep', Math.max(i.deep ?? 0, thickness(i)), LIMITS.item, (n) => edit((x) => { x.deep = n > thickness(x) ? n : null }), { disabled: i.locked }),
            'How far the house goes back from the garden. It counts for the shadows. The plan only shows the wall.')] : []),
          this.turnField(i, i.locked),
          h('div', { class: 'row actions' }, this.button('i-del', 'Delete', deleteSelected, { disabled: i.locked }))) : null))),
      h('div', { class: 'row actions' }, this.button('i-add', 'Add a fixed thing', () => {
        const id = newId()
        store.update((p) => { p.site.items.push({ id, name: 'Tree', kind: 'tree', x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2), rot: 0, length: 1000, width: 1000, height: 2500, top: null, deep: null, locked: false }) })
        store.select({ type: 'item', id })
      })),
    ]
  }

  /** One height, or for a wall that isn't level, a height at each point along it. */
  private heightFields(i: SiteItem, edit: (fn: (i: SiteItem) => void) => void): Node[] {
    const range = [1, 20000] as const
    const level = this.field('Height', this.number('i-h', i.height, [0, 20000], (n) => edit((x) => { x.height = n }), { disabled: i.locked }))
    if (!hasTop(i)) return [level]
    if (!i.top) return [level, h('div', { class: 'row' }, this.button('i-slope', 'Slope the top', () => edit((x) => setTop(x, [{ at: 0, height: x.height }, { at: 1, height: x.height }])), { disabled: i.locked }))]
    const top = i.top
    const all = run(i)
    const change = (fn: (points: TopPoint[]) => void) => edit((x) => { const points = structuredClone(top); fn(points); setTop(x, points) })
    return [
      h('table', null,
        h('thead', null, h('tr', null, h('th', null, `From the ${startSide(i)} end`), h('th', null, 'Height'), h('th', null, h('span', { class: 'sr' }, 'Actions')))),
        h('tbody', null, ...top.map((p, n) => h('tr', null,
          h('td', null, this.number(`t${n}a`, Math.round(p.at * all), [0, all], (v) => change((q) => { q[n]!.at = v / all }), { disabled: i.locked })),
          h('td', null, this.number(`t${n}h`, p.height, range, (v) => change((q) => { q[n]!.height = v }), { disabled: i.locked })),
          h('td', null, this.button(`t${n}d`, 'Delete', () => change((q) => { q.splice(n, 1) }), { disabled: i.locked || top.length <= 2, 'aria-label': `Delete height ${n + 1}` })))))),
      h('div', { class: 'row actions' },
        this.button('i-point', 'Add a height', () => change((q) => {
          // In the widest stretch, on the line that is already there.
          let k = 1
          for (let j = 2; j < q.length; j++) if (q[j]!.at - q[j - 1]!.at > q[k]!.at - q[k - 1]!.at) k = j
          const [a, b] = [q[k - 1]!, q[k]!]
          q.splice(k, 0, { at: (a.at + b.at) / 2, height: Math.round((a.height + b.height) / 2) })
        }), { disabled: i.locked || top.length >= 20 }),
        this.button('i-level', 'Make it level', () => edit((x) => setTop(x, null)), { disabled: i.locked })),
    ]
  }

  private woodTab(): Node[] {
    const plan = store.plan
    const inUse = new Set(Object.values(plan.uses))
    const usedFor = (id: string) => {
      const roles = ROLES.filter((r) => plan.uses[r] === id).map((r) => ROLE_NAMES[r].toLowerCase())
      return roles.length ? `Used for ${roles.join(', ')}` : 'Not used yet. Choose what it is for below.'
    }
    const edit = (i: number, fn: (s: typeof plan.stock[number]) => void) => store.update((p) => fn(p.stock[i]!))
    return [
      h('h2', null, 'Wood you can buy'),
      h('p', { class: 'note' }, 'Set each wood once. Every planter uses it, and links and saved files include it. Changing the width of the wall boards changes the height of the planters.'),
      ...plan.stock.map((s, i) => h('section', { class: 'stock' },
        h('p', { class: 'note' }, usedFor(s.id)),
        this.field('Name', this.textInput(`s${i}n`, s.name, (v) => edit(i, (x) => { x.name = v }))),
        this.field('Section', h('span', { class: 'row' },
          this.number(`s${i}t`, s.thickness, LIMITS.thickness, (n) => edit(i, (x) => { x.thickness = n }), { unit: 'mm' }), '×',
          this.number(`s${i}w`, s.width, LIMITS.boardWidth, (n) => edit(i, (x) => { x.width = n }), { unit: 'mm' }))),
        h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Length'), h('th', null, 'Price each'), h('th', null, h('span', { class: 'sr' }, 'Actions')))),
          h('tbody', null, ...s.lengths.map((l, j) => h('tr', null,
            h('td', null, this.number(`s${i}l${j}`, l.length, LIMITS.boardLength, (n) => edit(i, (x) => { x.lengths[j]!.length = n }))),
            h('td', null, this.price(`s${i}p${j}`, l.priceCents, (c) => edit(i, (x) => { x.lengths[j]!.priceCents = c }))),
            h('td', null, this.button(`s${i}d${j}`, 'Delete', () => edit(i, (x) => { x.lengths.splice(j, 1) }), { disabled: s.lengths.length < 2, 'aria-label': `Delete the ${cm(l.length)} cm length` })))))),
        h('div', { class: 'row actions' },
          this.button(`s${i}a`, 'Add a length', () => edit(i, (x) => { x.lengths.push({ length: Math.min(LIMITS.boardLength[1], Math.max(...x.lengths.map((l) => l.length)) + 600), priceCents: null }) })),
          this.button(`s${i}x`, 'Delete this wood', () => store.update((p) => { p.stock.splice(i, 1) }), { disabled: inUse.has(s.id), title: inUse.has(s.id) ? 'Still used below' : null })))),
      h('div', { class: 'row actions' }, this.button('s-add', 'Add another wood', () => store.update((p) => {
        p.stock.push({ id: newId(), name: 'New wood', thickness: 27, width: 145, lengths: [{ length: 3000, priceCents: null }] })
      }))),
      h('h2', null, 'What it is used for'),
      ...ROLES.map((role) => this.field(ROLE_NAMES[role], this.select(`use-${role}`, plan.uses[role],
        plan.stock.map((s) => [s.id, `${s.name} ${s.thickness} × ${s.width}`] as const), (v) => store.update((p) => { p.uses[role] = v })))),
      h('h2', null, 'Building'),
      this.field('Saw cut width', this.number('kerf', plan.settings.kerf, LIMITS.kerf, (n) => store.update((p) => { p.settings.kerf = n }), { unit: 'mm' }), 'Wood lost to the blade at each cut.'),
      this.field('Largest gap between posts', this.number('gap', plan.settings.maxPostGap, LIMITS.postGap, (n) => store.update((p) => { p.settings.maxPostGap = n }))),
    ]
  }

  private price(key: string, cents: number | null, set: (c: number | null) => void) {
    const input = h('input', {
      type: 'number', 'data-key': key, value: cents === null ? '' : (cents / 100).toFixed(2), min: 0, step: 'any', placeholder: 'optional', inputmode: 'decimal',
      onchange: () => set(Number.isFinite(input.valueAsNumber) ? Math.round(clamp(input.valueAsNumber * 100, [0, 1e6])) : null),
    })
    return h('span', { class: 'number' }, input, h('span', { class: 'unit' }, '€'))
  }

  // Shopping list

  private solve() {
    const job = solvePlan(store.plan)
    if (job.key !== this.cutsKey) {
      this.cutsKey = job.key
      job.done.then(() => this.queue(), () => {
        this.cutsKey = ''
        this.body.replaceChildren(h('p', { class: 'warn' }, 'The calculation failed. Change something in the plan to try again.'))
      })
    }
    this.results = job.results
  }

  private cutsTab(): Node[] {
    const plan = store.plan
    if (!plan.planters.length) return [h('p', { class: 'note' }, 'Add a planter to get a shopping list.')]
    if (!store.dragging) this.solve()
    const results = this.results
    if (!results) return [h('p', { class: 'note', role: 'status' }, 'Working out the cuts…')]

    const priced = canMinimiseCost(plan)
    const bought = results.reduce((n, r) => n + r.bought, 0)
    const offcut = bought - results.reduce((n, r) => n + r.used, 0)
    const cost = results.some((r) => r.costCents === null) ? null : results.reduce((n, r) => n + r.costCents!, 0)
    const tooLong = results.flatMap((r) => r.tooLong.map((c) => ({ ...c, wood: plan.stock.find((s) => s.id === r.stockId)?.name ?? '' })))
    const tubes = new Map<number, number>()
    for (const p of plan.planters) for (const hoop of buildParts(p, plan).hoops) tubes.set(hoop.length, (tubes.get(hoop.length) ?? 0) + 1)
    const stockOf = (r: GroupResult) => plan.stock.find((s) => s.id === r.stockId)

    return [
      tooLong.length ? h('div', { class: 'warn', role: 'alert' },
        h('p', null, 'These pieces are longer than any length you can buy, so they are missing from the list:'),
        h('ul', null, ...grouped(tooLong, (c) => `${c.planter}: ${c.label.toLowerCase()}, ${cm(c.length)} cm (${c.wood})`).map(([t, n]) => h('li', null, `${n} × ${t}`)))) : null,
      h('h2', null, 'To buy'),
      h('table', { class: 'buy' }, h('tbody', null,
        ...results.flatMap((r) => {
          const s = stockOf(r)
          return grouped(r.boards, (b) => String(b.length)).map(([length, n]) =>
            h('tr', null, h('td', { class: 'count' }, n), h('td', null, `${s?.name} ${s?.thickness} × ${s?.width} mm`), h('td', { class: 'end' }, `${cm(Number(length))} cm`)))
        }),
        ...[...tubes].map(([length, n]) => h('tr', null, h('td', { class: 'count' }, n), h('td', null, 'Hoop tube'), h('td', { class: 'end' }, `${cm(length)} cm`))))),
      h('p', { class: 'total' }, `${metres(bought)} of wood, ${metres(offcut)} of it offcuts (${bought ? ((offcut / bought) * 100).toFixed(1) : 0}%)${cost === null ? '' : `. ${(cost / 100).toFixed(2)} €`}`),
      h('p', { class: 'note' }, results.every((r) => r.optimal)
        ? `This is the ${plan.settings.goal === 'cost' && priced ? 'cheapest' : 'shortest'} possible total for these pieces.`
        : 'This is the best answer found in the time allowed. A slightly better one may exist.'),
      priced ? this.field('Aim for', this.select('goal', plan.settings.goal, [['length', 'Least wood'], ['cost', 'Lowest price']], (v) => store.update((p) => { p.settings.goal = v }))) : null,
      h('div', { class: 'row actions' }, this.button('print', 'Print', () => print())),
      h('h2', null, 'How to cut it'),
      ...results.flatMap((r) => {
        const s = stockOf(r)
        if (!r.boards.length) return []
        const longest = Math.max(...r.boards.map((b) => b.length))
        return [
          h('h3', null, `${s?.name} ${s?.thickness} × ${s?.width} mm`),
          ...sameBoards(r.boards).map(({ board, count }) => h('div', { class: 'board' },
            h('p', null, h('b', null, `${count} × ${cm(board.length)} cm`), h('span', null, board.offcut > 0 ? `${cm(board.offcut)} cm left` : 'nothing left')),
            h('div', { class: 'bar', style: `width:${(board.length / longest) * 100}%` },
              ...board.cuts.map((c) => h('span', { style: `flex:${c.length}`, title: `${cm(c.length)} cm, ${c.label.toLowerCase()}` }, c.length / longest > 0.09 ? cm(c.length) : '')),
              board.offcut > 0 ? h('i', { style: `flex:${board.offcut}` }) : null),
            h('ul', null, ...grouped(boardsLike(r.boards, board).flatMap((b) => b.cuts), (c) => `${cm(c.length)} cm  ${c.planter}, ${c.label.toLowerCase()}`).map(([t, n]) => h('li', null, `${n} × ${t}`)))))]
      }),
    ].filter((n) => n !== null)
  }
}

function grouped<T>(list: T[], name: (t: T) => string): [string, number][] {
  const out = new Map<string, number>()
  for (const t of list) out.set(name(t), (out.get(name(t)) ?? 0) + 1)
  return [...out]
}

const signature = (b: Board) => `${b.length}:${b.cuts.map((c: Cut) => c.length).join()}`
const boardsLike = (boards: Board[], b: Board) => boards.filter((x) => signature(x) === signature(b))
function sameBoards(boards: Board[]) {
  const first = new Map<string, { board: Board; count: number }>()
  for (const board of boards) {
    const known = first.get(signature(board))
    if (known) known.count++
    else first.set(signature(board), { board, count: 1 })
  }
  return [...first.values()]
}

// Actions shared with the keyboard

export function turnSelected() {
  if (store.locked) return
  store.edit((b) => { b.rot = (((b.rot + 90) % 360) + 360) % 360 })
}

export function deleteSelected() {
  const sel = store.selection
  if (!sel || store.locked) return
  store.update((p) => {
    if (sel.type === 'planter') p.planters = p.planters.filter((x) => x.id !== sel.id)
    else p.site.items = p.site.items.filter((x) => x.id !== sel.id)
  })
}

export function duplicateSelected() {
  const p = store.planter
  if (!p) return
  const copy = copyPlanter(store.plan, p)
  // Next to the original, on whichever side is free.
  const turned = p.rot % 180 !== 0
  const dx = (turned ? p.width : p.length) + 300
  const dy = (turned ? p.length : p.width) + 300
  const spots = [[dx, 0], [-dx, 0], [0, dy], [0, -dy]].map(([x, y]) => ({ x: p.x + x!, y: p.y + y! }))
  Object.assign(copy, spots.find((s) => !planterWarning({ ...copy, ...s })) ?? { x: p.x + 200, y: p.y + 200 })
  store.update((plan) => { plan.planters.push(copy) })
  store.select({ type: 'planter', id: copy.id })
}
