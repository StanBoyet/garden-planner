import { parsePlan, serializePlan } from './file.ts'
import { examplePlan, type Plan, type Planter, type SiteItem } from './model.ts'

const KEY = 'garden-planner'
const HISTORY = 100

export type Selection = { type: 'planter' | 'item'; id: string } | null
type Listener = () => void

/** Holds the current plan. Plans are never changed in place, so history is just a list of them. */
class Store {
  plan: Plan
  selection: Selection = null
  /** Set while dragging: many small changes that undo as one. */
  private before: Plan | null = null
  /** A plan opened from a link. It isn't saved over the visitor's own plan until they change it. */
  private shared: Plan | null = null
  private undoStack: Plan[] = []
  private redoStack: Plan[] = []
  private listeners: Listener[] = []
  private saveTimer = 0

  constructor() {
    this.plan = restore() ?? examplePlan()
    addEventListener('pagehide', () => this.save())
  }

  onChange(fn: Listener) { this.listeners.push(fn) }
  /** Redraws without changing the plan. */
  refresh() { this.emit() }
  private emit() { for (const fn of this.listeners) fn() }

  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }
  get showsShared() { return this.plan === this.shared }
  get dragging() { return this.before !== null }

  get planter(): Planter | undefined {
    return this.selection?.type === 'planter' ? this.plan.planters.find((p) => p.id === this.selection!.id) : undefined
  }
  get item(): SiteItem | undefined {
    return this.selection?.type === 'item' ? this.plan.site.items.find((p) => p.id === this.selection!.id) : undefined
  }
  get selected(): Planter | SiteItem | undefined { return this.planter ?? this.item }

  /** Whether the selection is a fixed thing that has been locked in place. */
  get locked(): boolean { return this.item?.locked ?? false }

  select(selection: Selection) {
    if (selection?.id === this.selection?.id) return
    this.selection = selection
    this.emit()
  }

  update(change: (plan: Plan) => void) {
    const next = structuredClone(this.plan)
    change(next)
    if (!this.before) this.remember(this.plan)
    this.plan = next
    this.changed()
  }

  /** Changes the selected planter or item. */
  edit(change: (box: Planter | SiteItem) => void) {
    const sel = this.selection
    if (!sel) return
    this.update((plan) => {
      const all: (Planter | SiteItem)[] = sel.type === 'planter' ? plan.planters : plan.site.items
      const box = all.find((b) => b.id === sel.id)
      if (box) change(box)
    })
  }

  editPlanter(change: (planter: Planter) => void) {
    if (this.planter) this.edit((b) => change(b as Planter))
  }

  begin() { this.before ??= this.plan }
  end() {
    const before = this.before
    this.before = null
    if (before && before !== this.plan) this.remember(before)
    this.changed()
  }
  cancel() {
    if (!this.before) return
    this.plan = this.before
    this.before = null
    this.changed()
  }

  undo() { this.step(this.undoStack, this.redoStack) }
  redo() { this.step(this.redoStack, this.undoStack) }
  private step(from: Plan[], to: Plan[]) {
    if (this.before) return
    const plan = from.pop()
    if (!plan) return
    to.push(this.plan)
    this.plan = plan
    this.changed()
  }

  /** Replaces the whole plan, for example with an opened file. Can be undone. */
  open(plan: Plan, shared = false) {
    this.save()
    this.shared = shared ? plan : null
    this.before = null
    this.remember(this.plan)
    this.plan = plan
    this.selection = null
    this.changed()
  }

  private remember(plan: Plan) {
    this.undoStack.push(plan)
    if (this.undoStack.length > HISTORY) this.undoStack.shift()
    this.redoStack = []
  }

  private changed() {
    if (this.selection && !this.selected) this.selection = null
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.save(), 300)
    this.emit()
  }

  private save() {
    const plan = this.before ?? this.plan
    if (plan === this.shared) return
    // A full or blocked localStorage must not stop the app: files still work.
    try { localStorage.setItem(KEY, serializePlan(plan)) } catch { /* see above */ }
  }
}

function restore(): Plan | null {
  try {
    const saved = localStorage.getItem(KEY)
    return saved ? parsePlan(saved) : null
  } catch { return null }
}

export const store = new Store()
