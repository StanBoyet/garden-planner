import { h } from './dom.ts'
import { fileName } from './file.ts'
import type { IsoView } from './iso-view.ts'
import { planToHash } from './link.ts'
import { solvePlan } from './solve.ts'
import { store } from './store.ts'

const KEY = 'garden-planner-pdf'
type Choice = { layout: boolean; shopping: boolean }

/** What was ticked last time. Both pages are in until someone leaves one out. */
function remembered(): Choice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice>
    return { layout: saved.layout !== false, shopping: saved.shopping !== false }
  } catch { return { layout: true, shopping: true } }
}

const load = async (url: string) => {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`)
  return new Uint8Array(await answer.arrayBuffer())
}

async function makePdf({ layout, shopping }: Choice, iso: IsoView | null): Promise<Blob> {
  const plan = structuredClone(store.plan)
  // Only needed here, so the page itself stays light.
  const [{ readFont, writePdf }, { PICTURE, drawSheets }, plain, bold, head, hash, cuts] = await Promise.all([
    import('./pdf.ts'), import('./drawings.ts'),
    load('/fonts/pdf/figtree-400.ttf'), load('/fonts/pdf/figtree-700.ttf'), load('/fonts/pdf/gabarito-800.ttf'),
    planToHash(plan), shopping && plan.planters.length ? solvePlan(plan).done : null,
  ])
  const fonts = { plain: readFont(plain), bold: readFont(bold), head: readFont(head) }
  const jpeg = await iso?.picture(PICTURE) ?? null
  const pages = drawSheets(fonts, {
    plan, layout, cuts, picture: !!jpeg, link: location.origin + location.pathname + hash,
    date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  })
  return new Blob([await writePdf(pages, fonts, plan.name, jpeg) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
}

/** Asks which pages to include, then downloads the PDF. */
export function exportPdf(iso: IsoView | null, say: (text: string, bad?: boolean) => void) {
  if (document.querySelector('dialog')) return
  const chosen = remembered()
  const none = !store.plan.planters.length
  const check = (id: string, name: string, hint: string, checked: boolean, disabled = false) => {
    const input = h('input', { type: 'checkbox', id, checked, disabled })
    return { input, row: h('label', { class: 'check' }, input, h('span', null, name, h('small', null, hint))) }
  }
  const layout = check('pdf-layout', 'Garden layout', 'The area from above, with the position of every planter.', chosen.layout)
  const shopping = check('pdf-shopping', 'Shopping list', none ? 'Add a planter first.' : 'What to buy, and how to cut each board.', chosen.shopping && !none, none)
  const go = h('button', { type: 'submit', class: 'primary' }, 'Export PDF')
  const cancel = h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel')
  const form = h('form', { method: 'dialog' },
    h('h2', { id: 'pdf-title' }, 'Export PDF'),
    h('p', { class: 'note' }, none ? 'The PDF has a cover with a link to the 3D view.' : 'The PDF has a cover with a link to the 3D view, then a drawing of each planter with its dimensions and cut list.'),
    h('fieldset', null, h('legend', null, 'Also include'), layout.row, shopping.row),
    h('div', { class: 'row' }, cancel, go))
  const dialog = h('dialog', { 'aria-labelledby': 'pdf-title' }, form)
  let busy = false
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (busy) return
    busy = true
    const choice = { layout: layout.input.checked, shopping: shopping.input.checked }
    try { localStorage.setItem(KEY, JSON.stringify(none ? { ...choice, shopping: chosen.shopping } : choice)) } catch { /* Only a convenience. */ }
    for (const el of [layout.input, shopping.input, cancel, go]) el.disabled = true
    go.textContent = 'Making the PDF…'
    try {
      const url = URL.createObjectURL(await makePdf(choice, iso))
      h('a', { href: url, download: fileName(store.plan).replace(/\.garden\.json$/, '.pdf') }).click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      say('PDF saved to your downloads.')
    } catch (error) {
      console.error(error)
      say('Could not make the PDF. Check your connection and try again.', true)
    }
    busy = false
    dialog.close()
  })
  dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault() })
  // Keys belong to the dialog, not to the planter behind it.
  dialog.addEventListener('keydown', (e) => e.stopPropagation())
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  go.focus()
}
