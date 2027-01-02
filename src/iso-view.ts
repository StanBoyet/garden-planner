import {
  AmbientLight, BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, EdgesGeometry,
  ExtrudeGeometry, Group, HemisphereLight, type Intersection, LineBasicMaterial, LineSegments, type Material, Mesh, MeshBasicMaterial, MeshLambertMaterial, type Object3D, OrthographicCamera,
  PCFShadowMap, PlaneGeometry, Raycaster, RepeatWrapping, SRGBColorSpace, Scene, Shape, SphereGeometry, TubeGeometry, CatmullRomCurve3, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { HOLD, compact } from './dom.ts'
import { bounds, corners, footprint, toWorld } from './geometry.ts'
import { type Plan, type Planter, type Point, type Role, type SiteItem, stockFor, wallHeight } from './model.ts'
import { buildParts } from './parts.ts'
import { type Selection, store } from './store.ts'
import { HORIZON } from './sun.ts'
import { CUT, CUT_NEAR, cutLine, cuttable, outward, run, runsAlong, thickness, topLine, whole, type TopPoint } from './walls.ts'

export interface Sunlight { x: number; y: number; z: number; /** Degrees above the horizon. */ altitude: number }

// Plan axes (x right, y down the page, z up) become three's x, z, y.
const ISO = Math.atan(1 / Math.SQRT2) // true isometric elevation

const WOOD: Record<Role, string> = { wall: '#C99A5F', post: '#A97B45', rim: '#D9B07A', slat: '#B98A52', bearer: '#9A6F3E', floor: '#BF9058' }
const SITE: Record<SiteItem['kind'], string> = { wall: '#B9A58F', fence: '#A89478', hedge: '#4F6240', building: '#ECEAE4', shed: '#D2A968', door: '#C08F4F', tree: '#7C9A5B', path: '#CFC4B2', paving: '#75585A' }

const cube = new BoxGeometry(1, 1, 1)
const cubeEdges = new EdgesGeometry(cube)
const mat = (color: string, extra = {}) => new MeshLambertMaterial({ color, ...extra })
const wood = Object.fromEntries(Object.entries(WOOD).map(([role, c]) => [role, mat(c)])) as Record<Role, MeshLambertMaterial>
const soil = mat('#5A4232')
const tube = mat('#F4F1EA')
const line = new LineBasicMaterial({ color: '#4A3520', transparent: true, opacity: 0.55 })
const selectedLine = new LineBasicMaterial({ color: '#A02E14' })
const siteMat = Object.fromEntries(Object.entries(SITE).map(([k, c]) => [k, mat(c)])) as Record<SiteItem['kind'], MeshLambertMaterial>
const trunkMat = mat('#8A5A3A')
const plinth = mat('#3B3A3C')
const roof = mat('#8F6B42')
const tile = mat('#8C5A4A')
const concrete = mat('#C9C4B8')
const shade = mat('#6E5C47')
/** Width of a fence panel, height of the concrete under it, and of a row of boards, in mm. */
const FENCE = { bay: 1800, plate: 350, row: 205 }
/** Not seen, only there for its shadow. */
const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false })
const section = new MeshBasicMaterial({ color: '#6B5F54' })

/** Clay pavers in a running bond, 200 x 65 mm each. One tile of the texture covers BOND mm. */
const BOND = { x: 1600, y: 1040 }
const pavers = (() => {
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 520
  const c = canvas.getContext('2d')!
  c.fillStyle = '#4E4344'
  c.fillRect(0, 0, 800, 520)
  const clay = ['#7C5256', '#8A5B5A', '#6A5259', '#5F5660', '#85605A', '#704A50', '#93675F']
  for (let row = 0; row < 16; row++) {
    for (let i = -1; i < 8; i++) {
      // The brick cut by the tile's edge has the same colour on both sides.
      c.fillStyle = clay[(row * 5 + ((i + 8) % 8) * 3 + ((row * ((i + 8) % 8)) % 4)) % clay.length]!
      c.fillRect(i * 100 + (row % 2) * 50 + 1, row * 32.5 + 1, 98, 30.5)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return new MeshLambertMaterial({ map: texture })
})()

export class IsoView {
  /** Called on a right-click on a planter or fixed thing. */
  onMenu: (target: NonNullable<Selection>, x: number, y: number) => void = () => {}
  private host: HTMLElement
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private controls: OrbitControls
  private sun = new DirectionalLight('#FFF3DF', 2.4)
  private sky = new HemisphereLight('#FFFFFF', '#CDBBA6', 1.5)
  private fill = new AmbientLight('#FFFFFF', 0.5)
  /** Direction towards the sun on the plan, or null for the fixed light that suits drawing. */
  private sunlight: Sunlight | null = null
  /** Called when the camera has turned. */
  onTurn: () => void = () => {}
  private ground = new Group()
  private planters = new Map<string, { key: string; group: Group }>()
  private groundKey = ''
  private quarter = 0
  private frame = 0
  private following = true
  private size = { w: 0, h: 0 }
  /** Everything that casts a shadow is within this distance of the middle. */
  private reach = 1
  /** While taking a picture, nothing is shown as selected. */
  private plain = false

  constructor(host: HTMLElement) {
    this.host = host
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    const canvas = this.renderer.domElement
    canvas.setAttribute('aria-label', 'Garden in 3D. Drag to turn, scroll to zoom, right-drag to move.')
    canvas.setAttribute('role', 'img')
    host.append(canvas)

    this.sun.castShadow = true
    this.sun.shadow.mapSize.setScalar(compact.matches ? 2048 : 4096)
    this.sun.shadow.normalBias = 8
    this.scene.add(this.fill, this.sky, this.sun, this.sun.target, this.ground)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = false
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.addEventListener('change', () => {
      // Turning may bring another fence in front of the garden.
      if (this.cut) this.syncGround(store.plan)
      this.request()
      this.onTurn()
    })

    this.controls.addEventListener('start', () => { this.following = false })

    let pressed: Vector2 | null = null
    let hold = 0
    canvas.addEventListener('pointerdown', (e) => {
      clearTimeout(hold)
      // A second finger is zooming or moving, never a tap.
      pressed = e.isPrimary ? new Vector2(e.clientX, e.clientY) : null
      if (pressed && e.pointerType === 'touch') hold = window.setTimeout(() => { pressed = null; this.menu(e) }, HOLD.time)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && pressed && pressed.distanceTo(new Vector2(e.clientX, e.clientY)) > HOLD.slack) { clearTimeout(hold); pressed = null }
    })
    canvas.addEventListener('pointercancel', () => { clearTimeout(hold); pressed = null })
    canvas.addEventListener('pointerup', (e) => {
      clearTimeout(hold)
      if (pressed && pressed.distanceTo(new Vector2(e.clientX, e.clientY)) < (e.pointerType === 'touch' ? HOLD.slack : 4)) {
        if (e.button === 2 || e.ctrlKey) this.menu(e)
        else if (e.button === 0) this.pick(e)
      }
      pressed = null
    })
    new ResizeObserver(() => this.resize()).observe(host)
    store.onChange(() => this.sync())
    this.sync()
  }

  private cut = false
  /** Shows walls and houses only up to CUT, so they don't hide the garden. Their shadows stay whole. */
  setCut(on: boolean) {
    if (on === this.cut) return
    this.cut = on
    this.syncGround(store.plan)
    if (this.following) this.place()
    this.request()
  }

  /** Turns to the next isometric corner. */
  turn(by: number) {
    this.quarter = (this.quarter + by + 4) % 4
    this.place()
  }

  fit() { this.quarter = 0; this.place() }

  /** Lights the garden from where the sun is. */
  setSun(sun: Sunlight | null) {
    this.sunlight = sun
    this.light()
    this.request()
  }

  /** Where a direction on the plan (x right, y down the page, z up) points on the screen: x right, y up. */
  onScreen(x: number, y: number, z: number) {
    const v = new Vector3(x, z, y).applyQuaternion(this.camera.quaternion.clone().invert())
    return { x: v.x, y: v.y }
  }

  private light() {
    const s = this.plain ? null : this.sunlight
    const share = (from: number, to: number) => (s ? Math.min(1, Math.max(0, (s.altitude - from) / (to - from))) : 1)
    const high = share(0, 20)
    const day = share(-6, 6)
    // A low sun is weaker and redder. After dark only some blue light from the sky is left.
    this.sun.visible = !s || s.altitude > HORIZON
    this.sun.intensity = 2.4 * share(HORIZON, 4) * (0.6 + 0.4 * high)
    this.sun.color.set('#FFAE6B').lerp(new Color('#FFF3DF'), high)
    this.sky.intensity = 0.55 + 0.95 * day
    this.sky.color.set('#8FA3CF').lerp(new Color('#FFFFFF'), day)
    this.fill.intensity = 0.2 + 0.3 * day
    this.host.style.backgroundColor = s ? `#${new Color('#59607A').lerp(new Color('#EBE2D3'), day).getHexString()}` : ''
    // The fixed light is for seeing what you build. A tall house would only darken the garden in it.
    this.ground.traverse((o) => { if (o.userData.shadow) o.castShadow = o.userData.shadow === (s ? 'real' : 'low') })
    // Just below the horizon the sun adds nothing, but it must not light the ground from underneath.
    const towards = s ? new Vector3(s.x, Math.max(0.005, s.z), s.y) : new Vector3(-0.35, 1, 0.55)
    this.sun.position.copy(this.sun.target.position).add(towards.normalize().multiplyScalar(2 * this.reach))
  }

  /** The whole garden as a JPEG in front of a round sun, without touching what is on screen. */
  async picture({ w, h, x, y, paper, sun, sunAt }: { w: number; h: number; x: number; y: number; paper: string; sun: string; sunAt: { x: number; y: number; r: number } }) {
    const { renderer, camera, controls, size, quarter, following } = this
    const before = { at: camera.position.clone(), target: controls.target.clone(), zoom: camera.zoom, near: camera.near, far: camera.far, ratio: renderer.getPixelRatio() }
    const scale = 10 // pixels per millimetre of paper, about 250 dpi
    const canvas = document.createElement('canvas')
    canvas.width = w * scale
    canvas.height = h * scale
    const c = canvas.getContext('2d')!
    c.fillStyle = paper
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.fillStyle = sun
    c.beginPath()
    c.arc((sunAt.x - x) * scale, (sunAt.y - y) * scale, sunAt.r * scale, 0, 2 * Math.PI)
    c.fill()
    const frame = (width: number, height: number, ratio: number) => {
      this.size = { w: width, h: height }
      renderer.setPixelRatio(ratio)
      renderer.setSize(width, height, false)
      Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 })
    }
    try {
      this.plain = true
      this.sync()
      this.light()
      this.quarter = 0
      frame(canvas.width, canvas.height, 1)
      this.place()
      renderer.render(this.scene, camera)
      c.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height)
    } finally {
      this.plain = false
      this.sync()
      this.light()
      frame(size.w, size.h, before.ratio)
      this.quarter = quarter
      camera.position.copy(before.at)
      controls.target.copy(before.target)
      Object.assign(camera, { zoom: before.zoom, near: before.near, far: before.far })
      camera.updateProjectionMatrix()
      controls.update()
      this.following = following
      if (size.w) renderer.render(this.scene, camera)
    }
    const blob = await new Promise<Blob | null>((done) => { canvas.toBlob(done, 'image/jpeg', 0.9) })
    return blob && { jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height }
  }

  private place() {
    const { w, h } = this.size
    if (!w || !h) return
    const plan = store.plan
    const b = bounds([...plan.site.outline, ...plan.site.items.flatMap((i) => (this.cut ? footprint(i) : wholeFootprint(i, plan))), ...plan.planters.flatMap(corners)])
    const tall = Math.max(500, ...plan.site.items.map((i) => (this.cut && cuttable(i) ? Math.min(CUT, i.height) : i.height)), ...plan.planters.map((p) => heightOf(p, plan)))
    const centre = new Vector3((b.x0 + b.x1) / 2, tall / 4, (b.y0 + b.y1) / 2)
    const far = Math.hypot(b.x1 - b.x0, b.y1 - b.y0, tall) + 5000
    const a = Math.PI / 4 + (this.quarter * Math.PI) / 2
    this.camera.position.set(Math.sin(a) * Math.cos(ISO), Math.sin(ISO), Math.cos(a) * Math.cos(ISO)).multiplyScalar(far).add(centre)
    this.camera.near = 1
    this.camera.far = far * 4
    this.controls.target.copy(centre)
    this.camera.zoom = 1
    this.camera.lookAt(centre)
    this.camera.updateMatrixWorld()

    // Zoom so that every corner of the scene's bounding box is in view.
    const inverse = this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert()
    let hw = 1
    let hh = 1
    for (const x of [b.x0, b.x1]) for (const y of [0, tall]) for (const z of [b.y0, b.y1]) {
      const v = new Vector3(x, y, z).applyMatrix4(inverse)
      hw = Math.max(hw, Math.abs(v.x))
      hh = Math.max(hh, Math.abs(v.y))
    }
    this.camera.zoom = Math.min(w / 2 / hw, h / 2 / hh) * 0.92
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.following = true
    this.request()
  }

  private resize() {
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    if (!w || !h) return
    // A view the visitor turned or zoomed keeps its place, scaled to the new space.
    if (!this.following && this.size.w) this.camera.zoom *= Math.min(w, h) / Math.min(this.size.w, this.size.h)
    this.size = { w, h }
    this.renderer.setSize(w, h)
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 })
    this.camera.updateProjectionMatrix()
    if (this.following) this.place()
    // Resizing empties the canvas, so draw now instead of leaving it blank for a frame.
    this.renderer.render(this.scene, this.camera)
  }

  private request() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0
      if (this.size.w) this.renderer.render(this.scene, this.camera)
    })
  }

  private sync() {
    const plan = store.plan
    this.syncGround(plan)
    const wood = JSON.stringify([plan.stock, plan.uses, plan.settings.maxPostGap])
    const alive = new Set<string>()
    for (const planter of plan.planters) {
      alive.add(planter.id)
      // Moving a planter only moves its group. Its wood is rebuilt when its shape changes.
      const { x, y, rot, name: _name, ...shape } = planter
      const selected = !this.plain && store.selection?.id === planter.id
      const key = JSON.stringify(shape) + wood + selected
      let entry = this.planters.get(planter.id)
      if (entry?.key !== key) {
        if (entry) this.discard(entry.group)
        entry = { key, group: buildPlanter(planter, plan, selected) }
        this.planters.set(planter.id, entry)
        this.scene.add(entry.group)
      }
      entry.group.position.set(x, 0, y)
      entry.group.rotation.y = (-rot * Math.PI) / 180
    }
    for (const [id, entry] of this.planters) {
      if (!alive.has(id)) { this.discard(entry.group); this.planters.delete(id) }
    }
    this.request()
  }

  /** How high a fence or hedge is shown. */
  private cutAt(item: SiteItem, plan: Plan): number {
    if (!this.cut || (item.kind !== 'fence' && item.kind !== 'hedge')) return Infinity
    const away = outward(item, plan.site.outline)
    const eye = this.camera.position.clone().sub(this.controls.target)
    return (away.x * eye.x + away.y * eye.z) / (Math.hypot(eye.x, eye.z) || 1) > 0.1 ? CUT_NEAR : CUT
  }

  private syncGround(plan: Plan) {
    const key = JSON.stringify([plan.site.outline, plan.site.items, this.cut, plan.site.items.map((i) => this.cutAt(i, plan))])
    if (key === this.groundKey) return
    this.groundKey = key
    for (const child of [...this.ground.children]) this.discard(child as Group)
    const shape = new Shape(plan.site.outline.map((p) => new Vector2(p.x, -p.y)))
    const base = new Mesh(new ExtrudeGeometry(shape, { depth: 60, bevelEnabled: false }), mat('#B9C19A'))
    base.rotation.x = -Math.PI / 2
    base.position.y = -61
    base.receiveShadow = true
    this.ground.add(base)
    for (const item of plan.site.items) this.ground.add(buildItem(item, this.cut, plan.site.outline, this.cutAt(item, plan)))

    const b = bounds([...plan.site.outline, ...plan.site.items.flatMap(footprint)])
    const centre = new Vector3((b.x0 + b.x1) / 2, 0, (b.y0 + b.y1) / 2)
    // Far enough for the whole of every house, or its shadow would have a piece missing.
    const r = 2500 + Math.max(Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2,
      ...plan.site.items.flatMap((i) => wholeFootprint(i, plan).map((p) => Math.hypot(p.x - centre.x, p.y - centre.z, i.height))))
    this.sun.target.position.copy(centre)
    this.reach = r
    this.light()
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 4 * r })
    this.sun.shadow.camera.updateProjectionMatrix()
  }

  private discard(object: Group) {
    object.removeFromParent()
    object.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) {
        const g = o.geometry as BufferGeometry
        if (g !== cube && g !== cubeEdges) g.dispose()
      }
    })
  }

  private menu(e: PointerEvent) {
    let o = this.hit(e, [...[...this.planters.values()].map((p) => p.group), ...this.ground.children])
    while (o && !o.userData.planter && !o.userData.item) o = o.parent
    if (o) this.onMenu(o.userData.planter ? { type: 'planter', id: o.userData.planter as string } : { type: 'item', id: o.userData.item as string }, e.clientX, e.clientY)
  }

  private pick(e: PointerEvent) {
    let o = this.hit(e, [...this.planters.values()].map((p) => p.group))
    while (o && !o.userData.planter) o = o.parent
    store.select(o ? { type: 'planter', id: o.userData.planter as string } : null)
  }

  private hit(e: PointerEvent, objects: Object3D[]): Object3D | null {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera)
    const hit: Intersection | undefined = ray.intersectObjects(objects, true).find((i) => i.object instanceof Mesh && i.object.material !== unseen)
    return hit?.object ?? null
  }
}

/** The corners of everything there is of an item, also what the plan leaves out. */
function wholeFootprint(item: SiteItem, plan: Plan): Point[] {
  const { thick, shift } = whole(item, plan.site.outline)
  const at = toWorld(item, shift)
  return footprint(runsAlong(item) === 'length' ? { ...item, ...at, width: item.kind === 'building' ? thick : item.width } : { ...item, ...at, length: item.kind === 'building' ? thick : item.length })
}

const heightOf = (p: Planter, plan: Plan) =>
  (p.legs?.height ?? 0) + wallHeight(p, plan) + Math.max(p.trellis?.height ?? 0, p.hoops?.height ?? 0)

function block(material: MeshLambertMaterial, at: readonly [number, number, number], size: readonly [number, number, number], edge: LineBasicMaterial | null) {
  const mesh = new Mesh(cube, material)
  mesh.position.set(at[0], at[2], at[1])
  mesh.scale.set(size[0], size[2], size[1])
  mesh.castShadow = mesh.receiveShadow = true
  if (edge) mesh.add(new LineSegments(cubeEdges, edge))
  return mesh
}

function buildPlanter(planter: Planter, plan: Plan, selected: boolean): Group {
  const group = new Group()
  group.userData.planter = planter.id
  const edge = selected ? selectedLine : line
  const { parts, hoops } = buildParts(planter, plan)
  for (const part of parts) group.add(block(wood[part.role], part.at, part.size, edge))

  const T = stockFor(plan, 'wall').thickness
  const base = planter.legs ? planter.legs.height + stockFor(plan, 'bearer').width + stockFor(plan, 'floor').thickness : 0
  const level = (planter.legs?.height ?? 0) + wallHeight(planter, plan) - 40
  if (level > base) {
    const size = [planter.length - 2 * T - 2, planter.width - 2 * T - 2, level - base] as const
    if (size[0] > 0 && size[1] > 0) group.add(block(soil, [0, 0, (level + base) / 2], size, null))
  }
  for (const hoop of hoops) {
    const points = [new Vector3(hoop.x, hoop.top - hoop.foot, -hoop.span / 2)]
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI - (Math.PI * i) / 24
      points.push(new Vector3(hoop.x, hoop.top + Math.sin(a) * hoop.height, (Math.cos(a) * hoop.span) / 2))
    }
    points.push(new Vector3(hoop.x, hoop.top - hoop.foot, hoop.span / 2))
    const mesh = new Mesh(new TubeGeometry(new CatmullRomCurve3(points), 48, 10, 6), tube)
    mesh.castShadow = true
    group.add(mesh)
  }
  return group
}

/** A wall seen from its side, standing on the ground, with the given line along its top and optionally another as its foot. */
function wallShape(item: SiteItem, line: TopPoint[], thick: number, foot = 0) {
  const all = run(item)
  const at = (p: TopPoint, height: number) => new Vector2((p.at - 0.5) * all, height)
  const under = foot ? [...line].reverse().map((p) => at(p, p.height - foot)) : [at(line.at(-1)!, 0), at(line[0]!, 0)]
  const shape = new Shape([...line.map((p) => at(p, p.height)), ...under])
  const geometry = new ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }).translate(0, 0, -thick / 2)
  return runsAlong(item) === 'width' ? geometry.rotateY(-Math.PI / 2) : geometry
}

/** What is seen of a wall or house may be cut. Its shadow never is. */
function buildWall(item: SiteItem, material: MeshLambertMaterial, cut: boolean, outline: Point[]): Object3D[] {
  const top = topLine(item)
  const cuts = cut && top.some((p) => p.height > CUT)
  const thin = thickness(item)
  const full = whole(item, outline)
  const put = (mesh: Mesh, shift: Point) => { mesh.position.set(shift.x, mesh.position.y, shift.y); return mesh }
  const here = { x: 0, y: 0 }
  const edged = (mesh: Mesh) => { mesh.receiveShadow = true; mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry), line)); return mesh }

  const real = put(new Mesh(wallShape(item, top, full.thick), unseen), full.shift)
  real.userData.shadow = 'real'
  const low = new Mesh(wallShape(item, cutLine(top, CUT), thin), unseen)
  low.userData.shadow = 'low'
  // Cut, only the wall along the garden is left of a house.
  const out: Object3D[] = [real, low, cuts
    ? edged(new Mesh(wallShape(item, cutLine(top, CUT), thin), material))
    : edged(put(new Mesh(wallShape(item, top, full.thick), material), full.shift))]
  if (cuts && top.every((p) => p.height >= CUT)) {
    // A dark face where the cut is, as on a drawing.
    const face = put(new Mesh(wallShape(item, cutLine(top, CUT), thin), section), here)
    face.scale.set(1, 4 / CUT, 1)
    face.position.y = CUT
    out.push(face)
  }
  if (!cuts && full.thick > thin) {
    const tiles = edged(put(new Mesh(wallShape(item, top.map((p) => ({ ...p, height: p.height + 5 })), full.thick + 20, 180), tile), full.shift))
    // A little longer than the walls, so the two never lie in the same plane.
    tiles.scale[runsAlong(item) === 'length' ? 'x' : 'z'] = 1 + 20 / run(item)
    out.push(tiles)
  }
  return out
}

/** A fence of weathered boards between concrete posts, or a clipped hedge. Cut or not, its shadow is whole. */
function buildScreen(item: SiteItem, material: MeshLambertMaterial, cutAt: number): Object3D[] {
  const along = runsAlong(item) === 'length'
  const all = run(item)
  const thick = thickness(item)
  const box = (m: Material, u: number, long: number, v: number, deep: number, low: number, high: number) => {
    const mesh = new Mesh(cube, m)
    mesh.position.set(along ? u : v, (low + high) / 2, along ? v : u)
    mesh.scale.set(along ? long : deep, high - low, along ? deep : long)
    return mesh
  }
  const out: Object3D[] = []
  const show = (m: Material, u: number, long: number, v: number, deep: number, low: number, high: number, edge = true) => {
    if (low >= cutAt) return
    const mesh = box(m, u, long, v, deep, low, Math.min(high, cutAt))
    mesh.receiveShadow = true
    if (edge) mesh.add(new LineSegments(cubeEdges, line))
    out.push(mesh)
  }
  const h = item.height
  if (item.kind === 'hedge') show(material, 0, all, 0, thick, 0, h)
  else {
    const plate = Math.min(FENCE.plate, h / 4)
    const rows = Math.max(1, Math.round((h - plate) / FENCE.row))
    const pitch = (h - plate) / rows
    show(concrete, 0, all, 0, thick * 0.4, 0, plate)
    show(shade, 0, all, 0, thick * 0.2, plate, h - 20, false)
    for (let i = 0; i < rows; i++) {
      const low = plate + i * pitch
      // Boards take turns on both sides, each covering the gap between two on the other.
      show(material, 0, all, thick * 0.2, thick * 0.2, low, low + pitch * 0.68)
      show(material, 0, all, -thick * 0.2, thick * 0.2, Math.min(h, low + pitch * 0.5), Math.min(h, low + pitch * 1.18))
    }
    const bays = Math.max(1, Math.round(all / FENCE.bay))
    for (let i = 0; i <= bays; i++) show(concrete, -all / 2 + 50 + ((all - 100) * i) / bays, 100, 0, thick, 0, h + 30)
  }
  for (const [shadow, high] of [['real', h], ['low', Math.min(h, CUT)]] as const) {
    const mesh = box(unseen, 0, all, 0, item.kind === 'hedge' ? thick : thick * 0.6, 0, high)
    mesh.userData.shadow = shadow
    out.push(mesh)
  }
  return out
}

function buildItem(item: SiteItem, cut: boolean, outline: Point[], cutAt: number): Group {
  const group = new Group()
  group.userData.item = item.id
  const material = siteMat[item.kind]
  if (item.kind === 'tree') {
    const r = Math.max(item.length, item.width) / 2
    const trunk = Math.max(0, item.height - 1.6 * r)
    const stem = new Mesh(new CylinderGeometry(r * 0.08 + 20, r * 0.1 + 30, trunk + r, 10), trunkMat)
    stem.position.y = (trunk + r) / 2
    const crown = new Mesh(new SphereGeometry(1, 20, 14), material)
    crown.scale.set(item.length / 2, Math.min(0.8 * r, item.height / 2), item.width / 2)
    crown.position.y = item.height - crown.scale.y
    stem.castShadow = crown.castShadow = true
    group.add(stem, crown)
  } else if (item.kind === 'paving') {
    const top = new PlaneGeometry(item.length, item.width)
    const at = top.getAttribute('position')
    const uv = top.getAttribute('uv')
    // Measured from the plan's origin, so the bond runs on between neighbouring areas.
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (item.x + at.getX(i)) / BOND.x, (at.getY(i) - item.y) / BOND.y)
    const mesh = new Mesh(top, pavers)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = Math.max(6, item.height)
    mesh.receiveShadow = true
    group.add(mesh)
  } else if (item.kind === 'shed') {
    const slab = Math.min(120, item.height / 4)
    const walls = item.height - slab
    const boards = Math.max(1, Math.round(walls / 130))
    const h = walls / boards
    for (let i = 0; i < boards; i++) group.add(block(material, [0, 0, (i + 0.5) * h], [item.length, item.width, h], line))
    group.add(block(roof, [0, 0, walls + slab / 2], [item.length + 200, item.width + 200, slab], line))
  } else if (item.kind === 'building') {
    const foot = Math.min(450, ...topLine(item).map((p) => p.height / 3))
    const { thick, shift } = cut ? { thick: thickness(item), shift: { x: 0, y: 0 } } : whole(item, outline)
    const size = runsAlong(item) === 'length' ? [item.length, thick] as const : [thick, item.width] as const
    group.add(block(plinth, [shift.x, shift.y, foot / 2], [size[0] + 20, size[1] + 20, foot], null), ...buildWall(item, material, cut, outline))
  } else if (item.kind === 'fence' || item.kind === 'hedge') {
    group.add(...buildScreen(item, material, cutAt))
  } else if (item.kind === 'wall') {
    group.add(...buildWall(item, material, cut, outline))
  } else {
    const height = item.kind === 'path' ? Math.max(6, item.height) : Math.max(1, item.height)
    group.add(block(material, [0, 0, height / 2], [item.length, item.width, height], item.kind === 'path' ? null : line))
  }
  group.position.set(item.x, 0, item.y)
  group.rotation.y = (-item.rot * Math.PI) / 180
  return group
}
