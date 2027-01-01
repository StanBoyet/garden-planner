import {
  AmbientLight, BoxGeometry, BufferGeometry, CylinderGeometry, DirectionalLight, EdgesGeometry,
  ExtrudeGeometry, Group, HemisphereLight, type Intersection, LineBasicMaterial, LineSegments, Mesh, MeshLambertMaterial, OrthographicCamera,
  PCFShadowMap, Raycaster, Scene, Shape, SphereGeometry, TubeGeometry, CatmullRomCurve3, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bounds, corners, footprint } from './geometry.ts'
import { type Plan, type Planter, type Role, type SiteItem, stockFor, wallHeight } from './model.ts'
import { buildParts } from './parts.ts'
import { store } from './store.ts'

// Plan axes (x right, y down the page, z up) become three's x, z, y.
const ISO = Math.atan(1 / Math.SQRT2) // true isometric elevation

const WOOD: Record<Role, string> = { wall: '#C99A5F', post: '#A97B45', rim: '#D9B07A', slat: '#B98A52', bearer: '#9A6F3E', floor: '#BF9058' }
const SITE: Record<SiteItem['kind'], string> = { wall: '#B9A58F', building: '#CFC2B0', door: '#8A5A3A', tree: '#7C9A5B', path: '#CFC4B2' }

const cube = new BoxGeometry(1, 1, 1)
const cubeEdges = new EdgesGeometry(cube)
const mat = (color: string, extra = {}) => new MeshLambertMaterial({ color, ...extra })
const wood = Object.fromEntries(Object.entries(WOOD).map(([role, c]) => [role, mat(c)])) as Record<Role, MeshLambertMaterial>
const soil = mat('#5A4232')
const tube = mat('#F4F1EA')
const line = new LineBasicMaterial({ color: '#4A3520', transparent: true, opacity: 0.55 })
const selectedLine = new LineBasicMaterial({ color: '#A02E14' })
const siteMat = Object.fromEntries(Object.entries(SITE).map(([k, c]) => [k, mat(c)])) as Record<SiteItem['kind'], MeshLambertMaterial>

export class IsoView {
  private host: HTMLElement
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new OrthographicCamera()
  private controls: OrbitControls
  private sun = new DirectionalLight('#FFF3DF', 2.4)
  private ground = new Group()
  private planters = new Map<string, { key: string; group: Group }>()
  private groundKey = ''
  private quarter = 0
  private frame = 0
  private following = true
  private size = { w: 0, h: 0 }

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
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.normalBias = 8
    this.scene.add(new AmbientLight('#FFFFFF', 0.5), new HemisphereLight('#FFFFFF', '#CDBBA6', 1.5), this.sun, this.sun.target, this.ground)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = false
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.addEventListener('change', () => this.request())

    this.controls.addEventListener('start', () => { this.following = false })

    let pressed: Vector2 | null = null
    canvas.addEventListener('pointerdown', (e) => { pressed = new Vector2(e.clientX, e.clientY) })
    canvas.addEventListener('pointerup', (e) => {
      if (pressed && pressed.distanceTo(new Vector2(e.clientX, e.clientY)) < 4) this.pick(e)
      pressed = null
    })
    new ResizeObserver(() => this.resize()).observe(host)
    store.onChange(() => this.sync())
    this.sync()
  }

  /** Turns to the next isometric corner. */
  turn(by: number) {
    this.quarter = (this.quarter + by + 4) % 4
    this.place()
  }

  fit() { this.quarter = 0; this.place() }

  private place() {
    const { w, h } = this.size
    if (!w || !h) return
    const plan = store.plan
    const b = bounds([...plan.site.outline, ...plan.site.items.flatMap(footprint), ...plan.planters.flatMap(corners)])
    const tall = Math.max(500, ...plan.site.items.map((i) => i.height), ...plan.planters.map((p) => heightOf(p, plan)))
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
    this.size = { w, h }
    this.renderer.setSize(w, h)
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 })
    this.camera.updateProjectionMatrix()
    if (this.following) this.place()
    this.request()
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
      const selected = store.selection?.id === planter.id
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

  private syncGround(plan: Plan) {
    const key = JSON.stringify(plan.site)
    if (key === this.groundKey) return
    this.groundKey = key
    for (const child of [...this.ground.children]) this.discard(child as Group)
    const shape = new Shape(plan.site.outline.map((p) => new Vector2(p.x, -p.y)))
    const base = new Mesh(new ExtrudeGeometry(shape, { depth: 60, bevelEnabled: false }), mat('#B9C19A'))
    base.rotation.x = -Math.PI / 2
    base.position.y = -61
    base.receiveShadow = true
    this.ground.add(base)
    for (const item of plan.site.items) this.ground.add(buildItem(item))

    const b = bounds([...plan.site.outline, ...plan.site.items.flatMap(footprint)])
    const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 2500
    const centre = new Vector3((b.x0 + b.x1) / 2, 0, (b.y0 + b.y1) / 2)
    this.sun.target.position.copy(centre)
    this.sun.position.copy(centre).add(new Vector3(-0.35, 1, 0.55).normalize().multiplyScalar(2 * r))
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

  private pick(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera)
    const groups = [...this.planters.values()].map((p) => p.group)
    const hit: Intersection | undefined = ray.intersectObjects(groups, true).find((i) => i.object instanceof Mesh)
    let o = hit?.object ?? null
    while (o && !o.userData.planter) o = o.parent
    store.select(o ? { type: 'planter', id: o.userData.planter as string } : null)
  }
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

function buildItem(item: SiteItem): Group {
  const group = new Group()
  const material = siteMat[item.kind]
  if (item.kind === 'tree') {
    const r = Math.max(item.length, item.width) / 2
    const trunk = Math.max(0, item.height - 1.6 * r)
    const stem = new Mesh(new CylinderGeometry(r * 0.08 + 20, r * 0.1 + 30, trunk + r, 10), siteMat.door)
    stem.position.y = (trunk + r) / 2
    const crown = new Mesh(new SphereGeometry(1, 20, 14), material)
    crown.scale.set(item.length / 2, Math.min(0.8 * r, item.height / 2), item.width / 2)
    crown.position.y = item.height - crown.scale.y
    stem.castShadow = crown.castShadow = true
    group.add(stem, crown)
  } else {
    const height = item.kind === 'path' ? Math.max(6, item.height) : Math.max(1, item.height)
    group.add(block(material, [0, 0, height / 2], [item.length, item.width, height], item.kind === 'path' ? null : line))
  }
  group.position.set(item.x, 0, item.y)
  group.rotation.y = (-item.rot * Math.PI) / 180
  return group
}
