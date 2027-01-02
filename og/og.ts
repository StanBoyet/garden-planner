// Draws the Open Graph image with the app's own views. See README for how to export it.
import { Group, IcosahedronGeometry, Mesh, MeshLambertMaterial } from 'three'
import '../src/style.css'
import { IsoView } from '../src/iso-view.ts'
import { type Planter, examplePlan } from '../src/model.ts'
import { store } from '../src/store.ts'
import { TopView } from '../src/top-view.ts'

const plan = examplePlan()
const bed = (id: string, x: number, y: number, length: number, width: number, rows: number, more: Partial<Planter> = {}): Planter =>
  ({ id, name: '', x, y, rot: 0, length, width, rows, trellis: null, legs: null, rim: false, hoops: null, ...more })

plan.site.outline = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 5000 }, { x: 0, y: 5000 }]
plan.site.items = [
  { id: 'wall', name: '', kind: 'wall', x: 3000, y: -100, rot: 0, length: 6000, width: 200, height: 1300, top: null, deep: null, locked: false },
  { id: 'path', name: '', kind: 'path', x: 3000, y: 2900, rot: 90, length: 4200, width: 700, height: 10, top: null, deep: null, locked: false },
  { id: 'tree', name: '', kind: 'tree', x: 5100, y: 900, rot: 0, length: 1500, width: 1500, height: 2500, top: null, deep: null, locked: false },
]
plan.planters = [
  bed('a', 1700, 450, 2600, 700, 3, { trellis: { sides: ['back'], height: 1100, spacing: 250, verticals: true } }),
  bed('b', 1400, 2200, 2000, 1000, 2, { hoops: { count: 4, height: 500 } }),
  bed('c', 1400, 4000, 2000, 1000, 2),
  bed('d', 4600, 2500, 1600, 700, 2, { legs: { height: 450 }, rim: true }),
  bed('e', 4600, 4100, 1800, 900, 3, { rim: true }),
]
// Opened as a shared plan, so it never replaces the one saved in this browser.
store.open(plan, true)
const top = new TopView(document.getElementById('top')!)
// Closer than the app's own margins, once the view has its size.
setTimeout(() => { top.fit(); top.zoom(0.53) }, 200)
const iso = new IsoView(document.getElementById('iso')!)

// The app has no plants. These are only here to make the picture look lived in.
const plants = new Group()
const ball = new IcosahedronGeometry(1, 2)
const paint = (color: string) => new MeshLambertMaterial({ color })
const [leaf, lime, dark, red, mustard, plum] = ['#6F9A45', '#9CBF5A', '#4F7A3A', '#C8341B', '#F0B429', '#7A4A6B'].map(paint)
const grow = (x: number, y: number, z: number, r: number, material = leaf, tall = 0.75) => {
  const mesh = new Mesh(ball, material)
  mesh.position.set(x, z + r * tall * 0.6, y)
  mesh.scale.set(r, r * tall, r)
  mesh.castShadow = mesh.receiveShadow = true
  plants.add(mesh)
}
const wobble = (i: number) => Math.sin(i * 12.9898) * 0.5
const rows = (cx: number, cy: number, z: number, nx: number, ny: number, dx: number, dy: number, each: (x: number, y: number, z: number, i: number, row: number) => void) => {
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) each(cx + (i - (nx - 1) / 2) * dx, cy + (j - (ny - 1) / 2) * dy, z, j * nx + i, j)
}
// Lettuces under the hoops, cabbages and marigolds, herbs in the raised bed, squash in front.
rows(1400, 2200, 250, 6, 3, 290, 270, (x, y, z, i, row) => { grow(x, y, z, 105 + 14 * wobble(i), row === 1 ? plum : lime, 0.7) })
rows(1400, 4000, 250, 5, 2, 350, 360, (x, y, z, i) => { grow(x, y, z, 150 + 20 * wobble(i), i % 2 ? dark : leaf, 0.75) })
rows(1400, 4000, 250, 6, 1, 320, 0, (x, y, z) => { grow(x, y, z + 20, 55, mustard, 0.9) })
rows(4600, 2500, 690, 7, 2, 180, 170, (x, y, z, i) => { grow(x, y, z, 85 + 25 * wobble(i), [lime, dark, leaf][i % 3], 1.15) })
rows(4600, 4100, 390, 4, 2, 360, 260, (x, y, z, i) => { grow(x, y, z, 150 + 30 * wobble(i), i % 3 ? leaf : dark, 0.7); if (i % 2) grow(x + 90, y + 110, z + 60, 70, mustard, 0.8) })
// Tomatoes climbing the trellis.
rows(1700, 330, 400, 6, 1, 400, 0, (x, y, z, i) => {
  for (let k = 0; k < 6; k++) {
    grow(x + 130 * wobble(i * 7 + k), y + 25 * (k % 2), z + k * 175, 165 - k * 15, k % 2 ? leaf : dark, 0.85)
    if (k > 0) grow(x + 170 * wobble(i * 5 + k * 3), y + 150 - k * 8, z + k * 165 + 30, 48, red, 1)
  }
})
iso['scene'].add(plants)
iso['request']()
