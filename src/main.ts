import './style.css'
import { h } from './dom.ts'
import { PlanFileError, downloadPlan, parsePlan } from './file.ts'
import { IsoView } from './iso-view.ts'
import { isPlanHash, planFromHash, planToHash } from './link.ts'
import { showMenu } from './menu.ts'
import { PRESETS, examplePlan, squares } from './model.ts'
import { Panel, deleteSelected, duplicateSelected, turnSelected } from './panel.ts'
import { store } from './store.ts'
import { TopView } from './top-view.ts'

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const top = new TopView(byId('top'))
const panel = new Panel(byId('panel'), top)

let iso: IsoView | null = null
try { iso = new IsoView(byId('iso')) } catch (error) {
  console.error(error)
  byId('iso').append(h('p', { class: 'note' }, '3D needs WebGL, which this browser has turned off. The plan and the shopping list still work.'))
}

top.onMenu = showMenu
if (iso) iso.onMenu = showMenu

// Palette
byId('palette').append(...PRESETS.map(([length, width]) => {
  const { along, across } = squares(length, width)
  let dragged = false
  let from = { x: 0, y: 0 }
  return h('button', {
    type: 'button', title: `${along} × ${across} squares of about 30 cm. Drag onto the plan, or click to add.`,
    onpointerdown: (e: PointerEvent) => {
      dragged = false
      from = { x: e.clientX, y: e.clientY }
      top.dragIn(length, width, e)
    },
    onpointermove: (e: PointerEvent) => { if (e.buttons && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) dragged = true },
    onclick: () => { if (!dragged) top.addAnywhere(length, width); dragged = false },
  }, h('i', { style: `width:${along * 5 + 4}px;height:${across * 5 + 4}px` }), `${length / 10} × ${width / 10}`)
}))

// Top bar
const nameInput = byId<HTMLInputElement>('name')
nameInput.addEventListener('change', () => store.update((p) => { p.name = nameInput.value.trim() || 'My garden' }))
byId('undo').onclick = () => store.undo()
byId('redo').onclick = () => store.redo()
byId('save').onclick = () => downloadPlan(store.plan)
byId('new').onclick = () => {
  const blank = examplePlan()
  const { stock, uses, settings, site } = store.plan
  store.open({ ...blank, name: 'My garden', planters: [], site, stock, uses, settings })
  say('New plan with the same area and wood. Undo brings the old one back.')
}
const picker = byId<HTMLInputElement>('file')
byId('open').onclick = () => picker.click()
picker.addEventListener('change', () => { void openFile(picker.files?.[0]); picker.value = '' })

byId('zoom-in').onclick = () => top.zoom(1 / 1.3)
byId('zoom-out').onclick = () => top.zoom(1.3)
byId('fit').onclick = () => top.fit()
byId('turn-left').onclick = () => iso?.turn(-1)
byId('turn-right').onclick = () => iso?.turn(1)
byId('iso-fit').onclick = () => iso?.fit()

const views = byId('views')
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  button.onclick = () => {
    views.dataset.show = button.dataset.view
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) b.setAttribute('aria-pressed', String(b === button))
  }
}

const sync = () => {
  if (document.activeElement !== nameInput) nameInput.value = store.plan.name
  byId<HTMLButtonElement>('undo').disabled = !store.canUndo
  byId<HTMLButtonElement>('redo').disabled = !store.canRedo
  document.title = `${store.plan.name}, garden planner`
}
store.onChange(sync)
sync()

// Files
const message = byId('message')
let hide = 0
function say(text: string, bad = false) {
  message.textContent = text
  message.className = bad ? 'bad' : ''
  message.hidden = false
  clearTimeout(hide)
  hide = window.setTimeout(() => { message.hidden = true }, bad ? 9000 : 5000)
}

async function openFile(file: File | undefined) {
  if (!file) return
  try {
    store.open(parsePlan(await file.text()))
    top.fit()
    iso?.fit()
    say(`Opened ${file.name}.`)
  } catch (error) {
    if (!(error instanceof PlanFileError)) console.error(error)
    say(`Could not open ${file.name}. ${error instanceof PlanFileError ? error.message : 'The file could not be read.'}`, true)
  }
}

// Links
const shareLink = async () => location.origin + location.pathname + (await planToHash(store.plan))

byId('share').onclick = async () => {
  const link = shareLink()
  try {
    // Safari only allows copying straight from the click, so hand it the promise.
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then((t) => new Blob([t], { type: 'text/plain' })) })])
    say('Link copied. It holds the plan as it is now, so send a new one after changes.')
  } catch {
    history.replaceState(null, '', await link)
    say('The browser blocked copying. The link is now in the address bar, so copy it from there.', true)
  }
}

async function openLink() {
  const hash = location.hash
  if (!isPlanHash(hash)) return
  try {
    const plan = await planFromHash(hash)
    if (JSON.stringify(plan) === JSON.stringify(store.plan)) return
    store.open(plan, true)
    top.fit()
    iso?.fit()
    say('Opened a shared plan. Undo brings yours back. Changing this one replaces yours.')
  } catch (error) {
    if (!(error instanceof PlanFileError)) console.error(error)
    say(`Could not open the shared plan. ${error instanceof PlanFileError ? error.message : ''}`, true)
  }
}
addEventListener('hashchange', () => void openLink())
// Once the plan differs from the link, a reload should show the visitor's version, not the link's.
store.onChange(() => { if (isPlanHash(location.hash) && !store.showsShared) history.replaceState(null, '', location.pathname) })
void openLink()

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add('dropping') } })
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping') })
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return
  e.preventDefault()
  document.body.classList.remove('dropping')
  void openFile(e.dataTransfer?.files[0])
})

// Keyboard
addEventListener('keydown', (e) => {
  const typing = (e.target as Element).closest?.('input, select, textarea')
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  const run = (fn: () => void) => { e.preventDefault(); fn() }
  if (mod && key === 's') return run(() => downloadPlan(store.plan))
  if (mod && key === 'o') return run(() => picker.click())
  if (typing) return
  if (mod && key === 'z') return run(() => (e.shiftKey ? store.redo() : store.undo()))
  if (!store.selected || store.dragging) return
  if (mod && key === 'd') return run(duplicateSelected)
  if (mod) return
  if (key === 'delete' || key === 'backspace') return run(deleteSelected)
  if (key === 'r') return run(turnSelected)
  if (key === 'escape') return run(() => store.select(null))
  const step = e.shiftKey ? 10 : 50
  const by = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key]
  if (by && (e.target as Element).closest?.('.plan, body > :not(aside)') && (store.planter || (top.areaUnlocked && !store.locked))) {
    run(() => store.edit((b) => { b.x += by[0]!; b.y += by[1]! }))
  }
})

void panel
