import './style.css'
import { setUpCompass } from './compass.ts'
import { compact, h } from './dom.ts'
import { exportPdf } from './export.ts'
import { PlanFileError, downloadPlan, parsePlan } from './file.ts'
import { IsoView } from './iso-view.ts'
import { isPlanHash, planFromHash, planToHash } from './link.ts'
import { showMenu } from './menu.ts'
import { setUpMobile } from './mobile.ts'
import { PRESETS, examplePlan, squares } from './model.ts'
import { Panel, deleteSelected, duplicateSelected, turnSelected } from './panel.ts'
import { store } from './store.ts'
import { setUpSun } from './sun-view.ts'
import { TopView } from './top-view.ts'
import { CUT, cuttable } from './walls.ts'

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const top = new TopView(byId('top'))
const panel = new Panel(byId('panel'), top)

let iso: IsoView | null = null
try { iso = new IsoView(byId('iso')) } catch (error) {
  console.error(error)
  byId('iso').append(h('p', { class: 'note' }, '3D needs WebGL, which this browser has turned off. The plan and the shopping list still work.'))
}

// Only offered when there is something to cut.
const cut = byId<HTMLButtonElement>('cut')
let cutting = false
try { cutting = localStorage.getItem('garden-planner-cut') === 'yes' } catch { /* Starts whole. */ }
const syncCut = () => {
  cut.hidden = !iso || !store.plan.site.items.some((i) => cuttable(i) && i.height > CUT)
  cut.setAttribute('aria-pressed', String(cutting))
  iso?.setCut(cutting)
}
cut.onclick = () => {
  cutting = !cutting
  try { localStorage.setItem('garden-planner-cut', cutting ? 'yes' : 'no') } catch { /* Only a convenience. */ }
  syncCut()
}
store.onChange(syncCut)
syncCut()

const showCompass = setUpCompass(byId('top'))
if (iso) {
  setUpSun({ iso, toggle: byId('sun-toggle'), bar: byId('sun'), stage: byId('iso'), setNorth: () => {
    // On a phone the plan may be out of sight, or the bar for the selection may lie over the compass.
    if (compact.matches) {
      store.select(null)
      panel.openSheet(null)
      document.querySelector<HTMLButtonElement>('[data-view=top]')!.click()
    }
    showCompass()
  } })
} else byId('sun-toggle').hidden = true

top.onMenu = showMenu
if (iso) iso.onMenu = showMenu

// Palette
byId('palette').append(...PRESETS.map(([length, width]) => {
  const { along, across } = squares(length, width)
  let dragged = false
  const add = () => { top.addAnywhere(length, width); panel.openSheet(null) }
  let from = { x: 0, y: 0 }
  return h('button', {
    type: 'button', title: `${along} × ${across} squares of about 30 cm. Drag onto the plan, or click to add.`,
    onpointerdown: (e: PointerEvent) => {
      dragged = false
      from = { x: e.clientX, y: e.clientY }
      top.dragIn(length, width, e)
    },
    onpointermove: (e: PointerEvent) => { if (e.buttons && Math.hypot(e.clientX - from.x, e.clientY - from.y) > (e.pointerType === 'touch' ? 12 : 5)) dragged = true },
    onpointerup: () => { if (dragged && store.planter) panel.openSheet(null) },
    onclick: () => { if (!dragged) add(); dragged = false },
  }, h('i', { style: `width:${along * 5 + 4}px;height:${across * 5 + 4}px` }), `${length / 10} × ${width / 10}`)
}))

// Top bar
const nameInput = byId<HTMLInputElement>('name')
nameInput.addEventListener('change', () => store.update((p) => { p.name = nameInput.value.trim() || 'My garden' }))
byId('undo').onclick = () => store.undo()
byId('redo').onclick = () => store.redo()
byId('save').onclick = () => downloadPlan(store.plan)
const startNew = () => {
  const blank = examplePlan()
  const { stock, uses, settings, site } = store.plan
  store.open({ ...blank, name: 'My garden', planters: [], site, stock, uses, settings })
  say('New plan with the same area and wood. Undo brings the old one back.')
}
byId('new').onclick = startNew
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

async function copyLink() {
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

byId('share').onclick = () => void copyLink()
byId('pdf').onclick = () => exportPdf(iso, say)

/** Phones have their own share sheet. */
async function share() {
  if (!navigator.share) return copyLink()
  try {
    await navigator.share({ title: store.plan.name, url: await shareLink() })
  } catch (error) {
    if ((error as Error).name !== 'AbortError') await copyLink()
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

// Phones
top.insets = () => {
  if (!compact.matches) return { top: 56, right: 56, bottom: 56, left: 56 }
  const sheet = !!document.body.dataset.sheet
  return matchMedia('(orientation: portrait)').matches
    ? { top: 84, right: 34, bottom: sheet ? 30 : 100, left: 34 }
    : { top: 32, right: 34, bottom: 32, left: 34 }
}
matchMedia('(orientation: portrait)').addEventListener('change', () => { if (compact.matches) top.fit() })
setUpMobile({
  panel, palette: byId('palette'), bar: byId('selection'), more: byId('more'),
  files: () => [
    { name: 'Share link', run: () => void share() },
    { name: 'Export PDF', run: () => exportPdf(iso, say) },
    { name: 'Save file', run: () => downloadPlan(store.plan) },
    { name: 'Open file', run: () => picker.click() },
    { name: 'New plan', run: startNew, line: true },
  ],
})
