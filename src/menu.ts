import { h } from './dom.ts'
import { OPTIONS } from './model.ts'
import { deleteSelected, duplicateSelected, turnSelected } from './panel.ts'
import { type Selection, store } from './store.ts'

export interface Entry { name: string; run: () => void; checked?: boolean; line?: boolean }

let open: HTMLElement | null = null
let back: HTMLElement | SVGElement | null = null

export function closeMenu() {
  const had = open?.contains(document.activeElement)
  open?.remove()
  open = null
  if (had) back?.focus({ preventScroll: true })
}

/** The right-click menu for a planter or a fixed thing. */
export function showMenu(target: NonNullable<Selection>, x: number, y: number) {
  closeMenu()
  store.select(target)
  openMenu(target.type === 'planter' ? planterEntries() : itemEntries(), x, y, store.selected?.name ?? '')
}

export function openMenu(entries: Entry[], x: number, y: number, label: string) {
  closeMenu()
  if (!entries.length) return
  back = document.activeElement as HTMLElement | null
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label },
    ...entries.map((e) => h('button', {
      type: 'button', tabindex: -1, class: e.line ? 'line' : null,
      role: e.checked === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': e.checked === undefined ? null : String(e.checked),
      onclick: () => { closeMenu(); e.run() },
    }, h('span', { class: 'tick', 'aria-hidden': 'true' }, e.checked ? '✓' : ''), e.name)))
  menu.addEventListener('contextmenu', (e) => e.preventDefault())
  menu.addEventListener('keydown', (e) => {
    // Keys belong to the menu while it is open, not to the planter behind it.
    e.stopPropagation()
    const all = [...menu.querySelectorAll('button')]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
    if (to !== undefined) { e.preventDefault(); all.at(to % all.length)?.focus() }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu() }
  })
  document.body.append(menu)
  open = menu
  menu.tabIndex = -1
  const box = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - box.width - 4))}px`
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - box.height - 4))}px`
  menu.focus({ preventScroll: true })
}

function planterEntries(): Entry[] {
  const planter = store.planter
  if (!planter) return []
  return [
    ...OPTIONS.map((o) => ({ name: o.name, checked: o.has(planter), run: () => store.editPlanter((p) => o.set(p, !o.has(p))) })),
    { name: 'Turn 90°', run: turnSelected, line: true },
    { name: 'Duplicate', run: duplicateSelected },
    { name: 'Delete', run: deleteSelected, line: true },
  ]
}

function itemEntries(): Entry[] {
  const item = store.item
  if (!item) return []
  const lockAll = (locked: boolean) => store.update((p) => { for (const i of p.site.items) i.locked = locked })
  const all = store.plan.site.items.every((i) => i.locked)
  return [
    { name: 'Locked', checked: item.locked, run: () => store.edit((i) => { if ('locked' in i) i.locked = !i.locked }) },
    { name: all ? 'Unlock all fixed things' : 'Lock all fixed things', run: () => lockAll(!all), line: true },
  ]
}

addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target as Node)) closeMenu() }, true)
addEventListener('wheel', closeMenu, { capture: true, passive: true })
addEventListener('resize', closeMenu)
addEventListener('blur', closeMenu)
