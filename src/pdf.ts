// A small PDF writer: vector shapes, embedded fonts, one JPEG and links.
// Everything is in millimetres from the top left corner of an A4 page on its side.

export const PAGE = { w: 297, h: 210 }
const PT = 72 / 25.4
const num = (v: number) => String(+v.toFixed(3))

interface Font { bytes: Uint8Array; glyph: Map<number, number>; widths: number[]; box: number[]; ascent: number; descent: number; cap: number }

/** Reads the parts of a TrueType file that a PDF needs: which glyph each letter has, and how wide it is. */
export function readFont(bytes: Uint8Array): Font {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tables = new Map<string, number>()
  for (let i = 0; i < d.getUint16(4); i++) {
    const at = 12 + i * 16
    tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), d.getUint32(at + 8))
  }
  const table = (name: string) => {
    const at = tables.get(name)
    if (at === undefined) throw new Error(`Font has no ${name} table`)
    return at
  }
  const head = table('head'), hhea = table('hhea'), hmtx = table('hmtx'), cmap = table('cmap')
  const unit = 1000 / d.getUint16(head + 18)
  const count = d.getUint16(hhea + 34)
  const widths = Array.from({ length: d.getUint16(table('maxp') + 4) }, (_, i) => d.getUint16(hmtx + Math.min(i, count - 1) * 4) * unit)
  const glyph = new Map<number, number>()
  for (let i = 0; i < d.getUint16(cmap + 2); i++) {
    const at = cmap + d.getUint32(cmap + 4 + i * 8 + 4)
    if (d.getUint16(at) !== 4) continue
    const n = d.getUint16(at + 6) // twice the number of segments
    for (let s = 0; s < n; s += 2) {
      const end = d.getUint16(at + 14 + s), start = d.getUint16(at + 16 + n + s)
      const delta = d.getUint16(at + 16 + 2 * n + s), range = d.getUint16(at + 16 + 3 * n + s)
      for (let c = start; c <= end && c < 0xffff; c++) {
        const raw = range ? d.getUint16(at + 16 + 3 * n + s + range + (c - start) * 2) : c
        const id = range && !raw ? 0 : (raw + delta) & 0xffff
        if (id) glyph.set(c, id)
      }
    }
  }
  if (!glyph.size) throw new Error('Font has no usable character map')
  const os2 = table('OS/2')
  return {
    bytes, glyph, widths, box: [36, 38, 40, 42].map((o) => d.getInt16(head + o) * unit),
    ascent: d.getInt16(hhea + 4) * unit, descent: d.getInt16(hhea + 6) * unit, cap: d.getUint16(os2) >= 2 ? d.getInt16(os2 + 88) * unit : 700,
  }
}

export type Face = 'plain' | 'bold' | 'head'
export type Fonts = Record<Face, Font>
export interface Paint { fill?: string; stroke?: string; width?: number; dash?: number[] }
export interface TextStyle { size?: number; fill?: string; face?: Face; anchor?: 'start' | 'middle' | 'end'; /** Reads upwards. */ turn?: boolean; /** Shrinks, then shortens, to fit this width. */ max?: number }
type XY = readonly [number, number]

const TIGHT = -0.025 // the headings' letter spacing, in ems
const colour = (hex: string) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ')

export class Page {
  ops: string[] = []
  links: { box: number[]; to: string | number }[] = []
  /** Where text went, for tests: left, top, right, bottom. */
  texts: { text: string; box: number[] }[] = []
  private fonts: Fonts

  constructor(fonts: Fonts) { this.fonts = fonts }

  measure(text: string, size: number, face: Face = 'plain') {
    const font = this.fonts[face]
    return this.letters(text, face).reduce((sum, c) => sum + font.widths[font.glyph.get(c)!]! / 1000 + (face === 'head' ? TIGHT : 0), 0) * size
  }

  /** The characters the font can draw. Others, such as emoji, are left out. */
  private letters(text: string, face: Face) {
    const { glyph } = this.fonts[face]
    return Array.from(text.normalize('NFC'), (c) => c.codePointAt(0)!).filter((c) => glyph.has(c))
  }

  text(x: number, y: number, value: string | number, { size = 2.7, fill = '#17130F', face = 'plain', anchor = 'start', turn = false, max = Infinity }: TextStyle = {}) {
    let text = String(value).trim()
    let wide = this.measure(text, size, face)
    if (wide > max) {
      const s = Math.max(size * 0.62, (size * max) / wide)
      size = s
      const whole = text
      for (let n = whole.length - 1; n > 0 && this.measure(text, size, face) > max + 0.01; n--) text = `${whole.slice(0, n).trimEnd()}…`
      wide = this.measure(text, size, face)
    }
    const codes = this.letters(text, face)
    while (codes[0] === 32) codes.shift()
    if (!codes.length) return 0
    wide = this.measure(String.fromCodePoint(...codes), size, face)
    const back = anchor === 'middle' ? wide / 2 : anchor === 'end' ? wide : 0
    const at = turn ? [x, y + back] : [x - back, y]
    const { glyph } = this.fonts[face]
    const hex = codes.map((c) => glyph.get(c)!.toString(16).padStart(4, '0')).join('')
    this.ops.push(`BT /${face} ${num(size)} Tf ${colour(fill)} rg ${num(face === 'head' ? TIGHT * size : 0)} Tc ${turn ? '0 -1 -1 0' : '1 0 0 -1'} ${num(at[0]!)} ${num(at[1]!)} Tm <${hex}> Tj ET`)
    this.texts.push({ text, box: turn ? [at[0]! - size * 0.7, at[1]! - wide, at[0]!, at[1]!] : [at[0]!, at[1]! - size * 0.7, at[0]! + wide, at[1]!] })
    return wide
  }

  private paint({ fill, stroke, width = 0.13, dash }: Paint, path: string) {
    const set = [fill && `${colour(fill)} rg`, stroke && `${colour(stroke)} RG ${num(width)} w [${(dash ?? []).join(' ')}] 0 d`].filter(Boolean)
    this.ops.push(`${set.join(' ')} ${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`)
  }

  poly(points: readonly XY[], paint: Paint, close = true) {
    this.paint(paint, points.map(([x, y], i) => `${num(x)} ${num(y)} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h' : ''))
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke = '#17130F', width = 0.13, dash?: number[]) {
    this.poly([[x1, y1], [x2, y2]], dash ? { stroke, width, dash } : { stroke, width }, false)
  }

  rect(x: number, y: number, w: number, h: number, paint: Paint) { this.paint(paint, `${num(x)} ${num(y)} ${num(w)} ${num(h)} re`) }

  ellipse(x: number, y: number, rx: number, ry: number, paint: Paint) {
    const k = 0.5523
    const p = (...v: number[]) => v.map((n, i) => num(i % 2 ? y + n * ry : x + n * rx)).join(' ')
    this.paint(paint, `${p(1, 0)} m ${p(1, k, k, 1, 0, 1)} c ${p(-k, 1, -1, k, -1, 0)} c ${p(-1, -k, -k, -1, 0, -1)} c ${p(k, -1, 1, -k, 1, 0)} c h`)
  }

  picture(x: number, y: number, w: number, h: number) { this.ops.push(`q ${num(w)} 0 0 ${num(-h)} ${num(x)} ${num(y + h)} cm /picture Do Q`) }

  /** Runs `draw` with everything outside the rectangle cut off. */
  clip(x: number, y: number, w: number, h: number, draw: () => void) {
    this.ops.push(`q ${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`)
    draw()
    this.ops.push('Q')
  }

  /** Makes an area clickable: a web address, or the index of another page. */
  link(x: number, y: number, w: number, h: number, to: string | number) {
    this.links.push({ box: [x * PT, (PAGE.h - y - h) * PT, (x + w) * PT, (PAGE.h - y) * PT], to })
  }
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const packed = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(packed).arrayBuffer())
}

const utf16 = (text: string) => `<FEFF${Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`

/** The finished file. `picture` is a JPEG that pages can draw with `picture()`. */
export async function writePdf(pages: Page[], fonts: Fonts, title: string, picture: { jpeg: Uint8Array; w: number; h: number } | null): Promise<Uint8Array> {
  const encode = new TextEncoder()
  const objects: Uint8Array[][] = []
  const add = (...parts: (string | Uint8Array)[]) => objects.push(parts.map((p) => (typeof p === 'string' ? encode.encode(p) : p)))
  const stream = async (bytes: Uint8Array, dict = '') => {
    const packed = await deflate(bytes)
    return add(`<< ${dict} /Filter /FlateDecode /Length ${packed.length} >> stream\n`, packed, '\nendstream')
  }
  add('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None /DisplayDocTitle true >> /Lang (en) >>')
  add('') // the list of pages, filled in once their numbers are known
  add(`<< /Title ${utf16(title)} /Creator (grdn.stqn.tech) >>`)

  const refs: string[] = []
  for (const [face, font] of Object.entries(fonts)) {
    const file = await stream(font.bytes, `/Length1 ${font.bytes.length}`)
    const descriptor = add(`<< /Type /FontDescriptor /FontName /${face} /Flags 32 /FontBBox [${font.box.map(num).join(' ')}] /ItalicAngle 0 /Ascent ${num(font.ascent)} /Descent ${num(font.descent)} /CapHeight ${num(font.cap)} /StemV 90 /FontFile2 ${file} 0 R >>`)
    const own = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${face} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /W [0 [${font.widths.map(num).join(' ')}]] >>`)
    // Lets a reader copy and search the text.
    const hex = (n: number) => n.toString(16).padStart(4, '0')
    const codes = [...new Map([...font.glyph].toReversed().map(([c, id]) => [id, c]))].map(([id, c]) => `<${hex(id)}> <${hex(c)}>`)
    const blocks = Array.from({ length: Math.ceil(codes.length / 100) }, (_, i) => codes.slice(i * 100, i * 100 + 100)).map((b) => `${b.length} beginbfchar\n${b.join('\n')}\nendbfchar`)
    const unicode = await stream(encode.encode(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n${blocks.join('\n')}\nendcmap CMapName currentdict /CMap defineresource pop end end`))
    refs.push(`/${face} ${add(`<< /Type /Font /Subtype /Type0 /BaseFont /${face} /Encoding /Identity-H /DescendantFonts [${own} 0 R] /ToUnicode ${unicode} 0 R >>`)} 0 R`)
  }
  const image = picture && add(`<< /Type /XObject /Subtype /Image /Width ${picture.w} /Height ${picture.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.jpeg.length} >> stream\n`, picture.jpeg, '\nendstream')

  // Each page is two objects, its drawing and itself, so later pages can be linked to before they exist.
  const first = objects.length + 1
  const pageRef = (i: number) => `${first + i * 2 + 1} 0 R`
  for (const page of pages) {
    const drawing = await stream(encode.encode(`${num(PT)} 0 0 ${num(-PT)} 0 ${num(PAGE.h * PT)} cm 1 j\n${page.ops.join('\n')}`))
    const annots = page.links.map(({ box, to }) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${box.map(num).join(' ')}] ${typeof to === 'number' ? `/Dest [${pageRef(to)} /Fit]` : `/A << /S /URI /URI (${to.replace(/[\\()]/g, '\\$&')}) >>`} >>`)
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE.w * PT)} ${num(PAGE.h * PT)}] /Contents ${drawing} 0 R /Resources << /Font << ${refs.join(' ')} >> ${image ? `/XObject << /picture ${image} 0 R >>` : ''} >> /Annots [${annots.join(' ')}] >>`)
  }
  objects[1] = [encode.encode(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => pageRef(i)).join(' ')}] >>`)]

  const out: Uint8Array[] = []
  let size = 0
  const put = (bytes: Uint8Array) => { out.push(bytes); size += bytes.length }
  put(encode.encode('%PDF-1.7\n'))
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])) // marks the file as binary
  const at = objects.map((parts, i) => {
    const here = size
    put(encode.encode(`${i + 1} 0 obj\n`))
    parts.forEach(put)
    put(encode.encode('\nendobj\n'))
    return here
  })
  const xref = size
  put(encode.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`))
  const whole = new Uint8Array(size)
  let o = 0
  for (const bytes of out) { whole.set(bytes, o); o += bytes.length }
  return whole
}
