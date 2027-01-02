import { cm, compact, h, hours } from './dom.ts'
import { openMenu, showMenu, type Entry } from './menu.ts'
import { wallHeight } from './model.ts'
import { duplicateSelected, deleteSelected, turnSelected, type Panel } from './panel.ts'
import { store } from './store.ts'
import { sunState } from './sun-state.ts'

const HALF = '46dvh'
const TALL = '82dvh'

/** What a phone needs on top of the normal page: the sheet, the bar for the selection and the file menu. */
export function setUpMobile({ panel, palette, bar, more, files }: {
  panel: Panel; palette: HTMLElement; bar: HTMLElement; more: HTMLElement; files: () => Entry[]
}) {
  const desktopHome = palette.parentElement!
  const place = () => {
    if (compact.matches) panel.sheet.insertBefore(palette, panel.sheet.lastElementChild)
    else desktopHome.append(palette)
    panel.openSheet(null)
  }
  compact.addEventListener('change', place)
  place()

  more.onclick = () => {
    const r = more.getBoundingClientRect()
    openMenu(files(), r.right, r.bottom + 4, 'File')
  }

  // The selection's most used actions, so the sheet can stay closed.
  const draw = () => {
    const box = store.selected
    bar.hidden = !box
    if (!box) return
    const planter = store.planter
    const size = `${cm(box.length)} × ${cm(box.width)} × ${cm(planter ? wallHeight(planter, store.plan) : store.item!.height)} cm`
    const sun = planter && sunState.minutes(planter)
    const button = (name: string, onclick: (e: MouseEvent) => void, disabled = false) => h('button', { type: 'button', onclick, disabled }, name)
    bar.replaceChildren(
      h('p', null, h('b', null, box.name), h('span', null, typeof sun === 'number' ? `${hours(sun)} of sun` : size)),
      h('div', { class: 'group' },
        button('Edit', () => panel.openSheet('panel')),
        ...(planter ? [
          button('Turn 90°', turnSelected),
          button('Duplicate', duplicateSelected),
          button('More', (e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
            showMenu({ type: 'planter', id: planter.id }, r.right, r.top)
          }),
        ] : [
          button(store.locked ? 'Unlock' : 'Lock', () => store.edit((i) => { if ('locked' in i) i.locked = !i.locked })),
          button('Turn 90°', turnSelected, store.locked),
          button('Delete', deleteSelected, store.locked),
        ])))
  }
  // Numbers change while dragging, but the buttons must survive a press, so skip redraws that change nothing.
  let drawn = ''
  const sync = () => {
    const key = JSON.stringify([store.selected, store.selected && store.plan.stock, store.plan.uses, store.planter && sunState.minutes(store.planter)])
    if (key === drawn) return
    drawn = key
    draw()
  }
  store.onChange(sync)
  sync()

  // Drag the top of the sheet to make it taller, shorter or close it.
  const grip = panel.sheetBar
  const setHeight = (value: string) => document.body.style.setProperty('--sheet', value)
  grip.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('button') || !matchMedia('(orientation: portrait)').matches) return
    grip.setPointerCapture(e.pointerId)
    const start = panel.sheet.offsetHeight
    let height = start
    const move = (ev: PointerEvent) => {
      height = Math.max(48, Math.min(innerHeight * 0.82, start + e.clientY - ev.clientY))
      setHeight(`${height}px`)
    }
    const stop = (ev: PointerEvent) => {
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', stop)
      grip.removeEventListener('pointercancel', stop)
      const tapped = Math.abs(height - start) < 6
      const wasTall = start > innerHeight * 0.62
      if (ev.type === 'pointercancel') setHeight(wasTall ? TALL : HALF)
      else if (tapped) setHeight(wasTall ? HALF : TALL)
      else if (height < innerHeight * 0.24) { setHeight(HALF); panel.openSheet(null) }
      else setHeight(height > innerHeight * 0.6 ? TALL : HALF)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', stop)
    grip.addEventListener('pointercancel', stop)
  })

  // Done on the on-screen keyboard should put it away.
  addEventListener('keydown', (e) => {
    if (compact.matches && e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur()
  })
}
