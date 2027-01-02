import { h, s } from './dom.ts'
import type { IsoView } from './iso-view.ts'
import { HORIZON, PLACE, daylight, daysIn, moment, sunAt, sunDirection, wind } from './sun.ts'
import { store } from './store.ts'

const KEY = 'garden-planner-sun'
/** Playing a day, in milliseconds. */
const PLAY = 12_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
const year = new Date().getFullYear()
const days = daysIn(year)

const two = (n: number) => String(n).padStart(2, '0')
const time = (minutes: number) => { const m = Math.round(minutes); return `${two(Math.floor(m / 60))}:${two(m % 60)}` }
const span = (minutes: number) => { const m = Math.round(minutes); return `${Math.floor(m / 60)} h ${two(m % 60)} min` }
const dateOf = (day: number) => { const d = new Date(Date.UTC(year, 0, day)); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }
const today = () => { const d = new Date(); return Math.round((Date.UTC(year, d.getMonth(), d.getDate()) - Date.UTC(year, 0, 1)) / 86_400_000) + 1 }

/** The date and time sliders under the 3D view, and the small sky that shows where the sun is. */
export function setUpSun({ iso, toggle, bar, stage, setNorth }: {
  iso: IsoView; toggle: HTMLButtonElement; bar: HTMLElement; stage: HTMLElement; setNorth: () => void
}) {
  let on = false
  let day = today()
  let minute = 720
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    on = saved.on === true
    if (Number.isInteger(saved.day) && Number(saved.day) >= 1 && Number(saved.day) <= days) day = Number(saved.day)
    if (Number.isInteger(saved.minute) && Number(saved.minute) >= 0 && Number(saved.minute) < 1440) minute = Number(saved.minute)
  } catch { /* Start with today. */ }

  const date = h('b')
  const length = h('span')
  const clock = h('b')
  const where = h('span')
  const months = h('input', { type: 'range', min: 1, max: days, step: 1, 'aria-label': 'Day of the year' })
  const hours = h('input', { type: 'range', min: 0, max: 1435, step: 5, 'aria-label': 'Time of day', class: 'hours' })
  const rise = h('span')
  const set = h('span')
  const play = h('button', { type: 'button' }, 'Play day')
  const unset = h('p', { class: 'north' }, h('span', null, 'North isn’t set, so the top of the plan counts as north.'), h('button', { type: 'button', onclick: setNorth }, 'Set north'))
  bar.append(
    h('div', null,
      h('p', null, date, length), months,
      h('div', { class: 'months', 'aria-hidden': 'true' }, ...MONTHS.map((m, i) =>
        h('span', { style: `flex:${new Date(Date.UTC(year, i + 1, 0)).getUTCDate()}` }, m[0], h('i', null, m.slice(1, 3)))))),
    h('div', null,
      h('p', null, clock, where, play), hours,
      h('div', { class: 'edges' }, rise, set)),
    unset)

  const horizon = s('polygon', { class: 'horizon' })
  const path = s('polyline', { class: 'path' })
  const needle = s('line', { class: 'needle' })
  const ball = s('circle', { class: 'ball', r: 5 })
  const north = s('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' }, 'N')
  const sky = s('svg', { class: 'sky', viewBox: '-50 -50 100 100', role: 'img' }, horizon, needle, path, ball, north)
  stage.append(sky)

  let playing = 0
  /** Paused halfway: playing goes on from there. Otherwise it starts at sunrise. */
  let paused = false
  const stop = () => {
    cancelAnimationFrame(playing)
    playing = 0
    play.textContent = 'Play day'
  }

  /** Redraws the small sky. Also runs when the camera turns. */
  const drawSky = () => {
    if (!on) return
    const turn = store.plan.site.north ?? 0
    const at = (altitude: number, azimuth: number, r = 34) => {
      const d = sunDirection({ altitude, azimuth }, turn)
      const p = iso.onScreen(d.x, d.y, d.z)
      return { x: p.x * r, y: -p.y * r }
    }
    const list = (points: { x: number; y: number }[]) => points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    horizon.setAttribute('points', list(Array.from({ length: 48 }, (_, i) => at(0, i * 7.5))))
    const light = daylight(year, day)
    path.setAttribute('points', list(Array.from({ length: 41 }, (_, i) => {
      const spot = sunAt(moment(year, day, light.rise + (light.length * i) / 40))
      return at(Math.max(0, spot.altitude), spot.azimuth)
    })))
    const n = at(0, 0, 43)
    north.setAttribute('x', n.x.toFixed(1))
    north.setAttribute('y', n.y.toFixed(1))
    const spot = sunAt(moment(year, day, minute))
    const up = spot.altitude > HORIZON
    const b = at(Math.max(0, spot.altitude), spot.azimuth)
    for (const [k, v] of Object.entries({ cx: b.x, cy: b.y })) ball.setAttribute(k, v.toFixed(1))
    for (const [k, v] of Object.entries({ x1: 0, y1: 0, x2: b.x, y2: b.y })) needle.setAttribute(k, v.toFixed(1))
    ball.style.display = needle.style.display = up ? '' : 'none'
  }

  const draw = () => {
    toggle.setAttribute('aria-pressed', String(on))
    bar.hidden = !on
    sky.style.display = on ? '' : 'none'
    if (!on) { stop(); iso.setSun(null); return }
    const spot = sunAt(moment(year, day, minute))
    const light = daylight(year, day)
    const up = spot.altitude > HORIZON
    const position = up ? `${wind(spot.azimuth)}, ${Math.max(0, Math.round(spot.altitude))}° high` : 'Sun is down'
    iso.setSun({ ...sunDirection(spot, store.plan.site.north ?? 0), altitude: spot.altitude })
    date.textContent = dateOf(day)
    length.textContent = `${span(light.length)} of daylight`
    clock.textContent = time(minute)
    where.textContent = position
    months.value = String(day)
    months.setAttribute('aria-valuetext', `${dateOf(day)}, ${span(light.length)} of daylight`)
    hours.value = String(minute)
    hours.setAttribute('aria-valuetext', `${time(minute)}. ${position}`)
    sky.setAttribute('aria-label', `The sun's path over ${PLACE.name}. ${position}.`)
    const share = (m: number) => `${((m / 1435) * 100).toFixed(2)}%`
    bar.style.setProperty('--rise', share(light.rise))
    bar.style.setProperty('--set', share(light.set))
    rise.textContent = `Sunrise ${time(light.rise)}`
    set.textContent = `Sunset ${time(light.set)}`
    unset.hidden = store.plan.site.north !== null
    drawSky()
  }

  let timer = 0
  const save = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify({ on, day, minute })) } catch { /* Only a convenience. */ }
    }, 300)
  }
  const change = () => { draw(); save() }

  toggle.onclick = () => { on = !on; change() }
  months.oninput = () => { day = months.valueAsNumber; change() }
  hours.oninput = () => { stop(); paused = false; minute = hours.valueAsNumber; change() }
  play.onclick = () => {
    if (playing) { paused = true; return stop() }
    play.textContent = 'Pause'
    let last = performance.now()
    let at = paused ? minute : daylight(year, day).rise
    paused = false
    const step = (now: number) => {
      const light = daylight(year, day)
      at += ((now - last) / PLAY) * light.length
      last = now
      minute = Math.min(1435, Math.round(Math.min(at, light.set)))
      playing = at < light.set ? requestAnimationFrame(step) : 0
      if (!playing) stop()
      change()
    }
    playing = requestAnimationFrame(step)
  }
  iso.onTurn = drawSky
  let was = store.plan.site.north
  store.onChange(() => { if (store.plan.site.north !== was) { was = store.plan.site.north; draw() } })
  draw()
}
