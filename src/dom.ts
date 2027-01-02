type Child = Node | string | number | null | undefined | false
type Props = Record<string, unknown>

const SVG = 'http://www.w3.org/2000/svg'

function fill<T extends Element>(el: T, props: Props | null, children: Child[]): T {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected') (el as unknown as Props)[key] = value
    else el.setAttribute(key, String(value === true ? '' : value))
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) el.append(child instanceof Node ? child : String(child))
  return el
}

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]) =>
  fill(document.createElement(tag), props, children)

export const s = <K extends keyof SVGElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]) =>
  fill(document.createElementNS(SVG, tag), props, children)

/** A phone, upright or on its side. The same query is in style.css. */
export const compact = matchMedia('screen and (max-width: 760px), screen and (max-height: 540px)')

/** Milliseconds a finger has to rest before the menu opens, and how far it may wander in pixels. */
export const HOLD = { time: 450, slack: 9 }

/** Millimetres shown as centimetres, without trailing zeros. */
export const cm = (mm: number) => String(Math.round(mm) / 10)
/** Minutes as hours and minutes. */
export const hours = (minutes: number) => { const m = Math.round(minutes); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` }
export const metres = (mm: number) => `${(mm / 1000).toFixed(2)} m`
