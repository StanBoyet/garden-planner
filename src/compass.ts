import { h, s } from './dom.ts'
import { store } from './store.ts'
import { wind } from './sun.ts'

const SNAP = 4
const whole = (deg: number) => ((Math.round(deg) % 360) + 360) % 360
/** Quarter and half-quarter turns are the likely ones, so they catch. */
const snap = (deg: number) => { const near = Math.round(deg / 45) * 45; return whole(Math.abs(deg - near) <= SNAP ? near : deg) }

/** A compass lying on the plan. Turning it says where north is. Returns a function that draws attention to it. */
export function setUpCompass(stage: HTMLElement): () => void {
  const needle = s('path', { d: 'M0-23 5.5 0h-11z', class: 'to-north' })
  const tail = s('path', { d: 'M0 23 5.5 0h-11z', class: 'to-south' })
  const pointer = s('g', null, needle, tail)
  const letters = ['N', 'E', 'S', 'W'].map((name) => s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', class: name === 'N' ? 'n' : null }, name))
  const dial = s('svg', { viewBox: '-44 -44 88 88', role: 'slider', tabindex: 0, 'aria-label': 'Direction of north on the plan', 'aria-valuemin': 0, 'aria-valuemax': 359 },
    s('circle', { r: 42 }), pointer, ...letters)
  const label = h('span')
  const box = h('div', { class: 'compass' }, dial, label)
  stage.append(box)

  let drag: { id: number; angle: number; from: number } | null = null
  const angleOf = (e: PointerEvent) => {
    const r = dial.getBoundingClientRect()
    return (Math.atan2(e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY) * 180) / Math.PI
  }
  const set = (north: number) => { if (north !== store.plan.site.north) store.update((p) => { p.site.north = north }) }

  let drawn = ''
  const draw = () => {
    const { north } = store.plan.site
    const key = `${north} ${!!drag}`
    if (key === drawn) return
    drawn = key
    const turn = north ?? 0
    pointer.setAttribute('transform', `rotate(${turn})`)
    letters.forEach((letter, i) => {
      const a = ((turn + i * 90) * Math.PI) / 180
      letter.setAttribute('x', (Math.sin(a) * 32).toFixed(1))
      letter.setAttribute('y', (-Math.cos(a) * 32).toFixed(1))
    })
    dial.setAttribute('aria-valuenow', String(turn))
    // What matters to a gardener is which way the top of the plan looks.
    dial.setAttribute('aria-valuetext', north === null ? 'Not set' : `${turn}°. The top of the plan faces ${wind(-turn).toLowerCase()}`)
    label.textContent = drag ? `${turn}°` : north === null ? 'Turn N to north' : ''
    label.hidden = !label.textContent
  }

  dial.addEventListener('pointerdown', (e) => {
    if (drag || e.button !== 0 || store.dragging) return
    e.stopPropagation()
    dial.setPointerCapture(e.pointerId)
    box.classList.remove('look')
    drag = { id: e.pointerId, angle: angleOf(e), from: store.plan.site.north ?? 0 }
    store.begin()
    draw()
  })
  dial.addEventListener('pointermove', (e) => { if (drag?.id === e.pointerId) set(snap(drag.from + angleOf(e) - drag.angle)) })
  const stop = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return
    drag = null
    if (e.type === 'pointerup') store.end()
    else store.cancel()
    draw()
  }
  dial.addEventListener('pointerup', stop)
  dial.addEventListener('pointercancel', stop)
  dial.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
    if (!by || drag) return
    e.preventDefault()
    // These keys turn the compass, not move the selected planter.
    e.stopPropagation()
    set(whole((store.plan.site.north ?? 0) + by * (e.shiftKey ? 15 : 1)))
  })
  box.addEventListener('animationend', () => box.classList.remove('look'))
  store.onChange(draw)
  draw()
  return () => {
    box.classList.remove('look')
    void box.offsetWidth
    box.classList.add('look')
    dial.focus({ preventScroll: true })
  }
}
