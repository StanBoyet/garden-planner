import type { Planter } from './model.ts'
import { store } from './store.ts'
import { suits, sunMeter } from './sun-hours.ts'
import { daysIn } from './sun.ts'

export const year = new Date().getFullYear()
export const days = daysIn(year)
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
export const dateOf = (day: number) => { const d = new Date(Date.UTC(year, 0, day)); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }
/** The 21st stands for its month, as the longest and shortest days fall on one. */
const middle = (month: number) => Math.round((Date.UTC(year, month, 21) - Date.UTC(year, 0, 1)) / 86_400_000) + 1

export interface PlanterSun { today: number; months: number[]; season: number; suits: ReturnType<typeof suits> }

/** Hours of sun on each planter for the day on the slider. Worked out a moment after something changes. */
class SunState {
  on = false
  day = 1
  private key = ''
  private timer = 0
  private meter: ReturnType<typeof sunMeter> | null = null
  private planKey = ''
  private today = new Map<string, number>()
  private months = new Map<string, number[]>()

  constructor() { store.onChange(() => this.check()) }

  set(on: boolean, day: number) {
    if (on === this.on && day === this.day) return
    this.on = on
    this.day = day
    this.check()
    store.refresh()
  }

  /** Minutes of sun on this day, or null while it is being worked out or the sun is off. */
  minutes(planter: Planter): number | null { return this.on ? this.today.get(planter.id) ?? null : null }

  /** The selected planter through the year. */
  of(planter: Planter): PlanterSun | null {
    const today = this.minutes(planter)
    const months = this.months.get(planter.id)
    if (today === null || !months) return null
    // April to September, when nearly everything grows.
    const season = months.slice(3, 9).reduce((a, b) => a + b, 0) / 6
    return { today, months, season, suits: suits(season) }
  }

  private check() {
    if (!this.on) return
    const { planters, site, stock, uses, settings } = store.plan
    const planKey = JSON.stringify([planters.map(({ name: _name, ...p }) => p), site, stock, uses, settings.maxPostGap])
    const key = `${this.day} ${store.planter?.id} ${planKey}`
    if (key === this.key || this.timer) return
    // Not at every step of a drag or a slider, but often enough to follow it.
    this.timer = window.setTimeout(() => {
      this.timer = 0
      const fresh = planKey !== this.planKey
      if (fresh) { this.meter = null; this.planKey = planKey }
      this.key = key
      this.work(fresh)
      store.refresh()
    }, 60)
  }

  private work(fresh: boolean) {
    const plan = store.plan
    this.meter ??= sunMeter(plan)
    this.today = new Map(plan.planters.map((p) => [p.id, this.meter!(p, year, this.day)]))
    if (fresh) this.months.clear()
    const chosen = store.planter
    if (chosen && !this.months.has(chosen.id)) this.months.set(chosen.id, MONTHS.map((_, i) => this.meter!(chosen, year, middle(i))))
  }
}

export const sunState = new SunState()
