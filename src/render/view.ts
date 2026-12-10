import * as THREE from 'three'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { Game } from '../sim/game'
import { FALLBACK_PORTRAIT } from '../sim/images'
import { DIR_JA, DX, DY, DIRS } from '../sim/dungeon'
import type { Cell, Entity } from '../sim/types'
import { detachLabels, labelOffset } from './labels'

interface Draw {
  uid: string
  shape: string
  color: string
  label: string
  x: number
  y: number
  z: number
  yaw: number
  edge: string | null
  lit: boolean
  dead: boolean
}

export class View {
  readonly canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private css: CSS2DRenderer
  private field = new THREE.Scene()
  private dungeon = new THREE.Scene()
  private fieldCam = new THREE.PerspectiveCamera(55, 1, 0.1, 200)
  private dungeonCam = new THREE.PerspectiveCamera(75, 1, 0.05, 40)
  private sun: THREE.DirectionalLight
  private meshes = new Map<string, THREE.Group>()
  private grid: THREE.GridHelper
  private ghost: THREE.Mesh
  private mark: THREE.Mesh
  private dungeonSig = ''
  private dungeonRoot = new THREE.Group()
  private dungeonLight: THREE.PointLight
  private mode: 'field' | 'dungeon' = 'field'
  private ndc = new THREE.Vector2()
  private pointerReady = false
  private hovered: { gx: number; gz: number } | null = null
  private readonly raycaster = new THREE.Raycaster()
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  private readonly groundMat = new THREE.MeshLambertMaterial({ color: '#4d6b38' })
  private readonly hit = new THREE.Vector3()

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.canvas = this.renderer.domElement
    container.appendChild(this.canvas)
    this.css = new CSS2DRenderer()
    this.css.domElement.id = 'labels'
    this.css.domElement.style.position = 'absolute'
    this.css.domElement.style.inset = '0'
    this.css.domElement.style.pointerEvents = 'none'
    container.appendChild(this.css.domElement)

    this.field.background = new THREE.Color('#87b4d6')
    this.field.add(new THREE.HemisphereLight('#d7e6ff', '#3d4a28', 0.85))
    this.sun = new THREE.DirectionalLight('#fff2cc', 1.1)
    this.sun.position.set(12, 18, 8)
    this.field.add(this.sun)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), this.groundMat)
    ground.rotation.x = -Math.PI / 2
    this.field.add(ground)
    this.grid = new THREE.GridHelper(36, 18, '#d5c07a', '#2f4a30')
    this.grid.visible = false
    this.field.add(this.grid)
    this.ghost = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.2, 1.8),
      new THREE.MeshBasicMaterial({ color: '#ffe08a', transparent: true, opacity: 0.45 }),
    )
    this.ghost.visible = false
    this.field.add(this.ghost)
    this.mark = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: '#e23b3b', transparent: true, opacity: 0.45, depthWrite: false }),
    )
    this.mark.visible = false
    this.field.add(this.mark)

    this.dungeon.background = new THREE.Color('#1a120e')
    this.dungeon.fog = new THREE.Fog('#1a120e', 4.5, 9)
    this.dungeon.add(new THREE.AmbientLight('#d7b89a', 0.85))
    this.dungeonLight = new THREE.PointLight('#ffe6c4', 1.6, 10, 1)
    this.dungeon.add(this.dungeonLight)
    this.dungeon.add(this.dungeonRoot)
    this.resize()
  }

  resize() {
    const parent = this.canvas.parentElement
    if (!parent) return
    const w = parent.clientWidth
    const h = parent.clientHeight
    this.renderer.setSize(w, h, false)
    this.css.setSize(w, h)
    this.fieldCam.aspect = w / h
    this.fieldCam.updateProjectionMatrix()
    this.dungeonCam.aspect = w / h
    this.dungeonCam.updateProjectionMatrix()
  }

  sync(game: Game, yaw: number, pitch: number) {
    this.mode = game.state.mode
    const clock = game.clock()
    const day = clock.hour >= 6 && clock.hour < 18 ? Math.sin(((clock.hour - 6) / 12) * Math.PI) : 0
    if (game.state.zone === 'world') {
      this.sun.intensity = 0.35
      ;(this.field.background as THREE.Color).set('#1c2433')
      this.groundMat.color.set('#2c3848')
    } else if (game.state.zone === 'community') {
      this.sun.intensity = 0.7
      ;(this.field.background as THREE.Color).set('#8aa0a8')
      this.groundMat.color.set('#6d7d62')
    } else {
      this.sun.intensity = 0.15 + day * 1.15
      ;(this.field.background as THREE.Color).set(day > 0.15 ? '#87b4d6' : '#141a28')
      this.groundMat.color.set('#4d6b38')
    }
    this.grid.visible = game.state.buildMode && game.state.mode === 'field' && game.state.zone === 'base'
    if (game.state.mode === 'field') {
      if (this.dungeonRoot.children.length) this.clearDungeon()
      this.syncField(game, yaw, pitch)
    } else this.syncDungeon(game)
  }

  setPointer(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.pointerReady = true
  }

  hoveredCell(): { gx: number; gz: number } | null {
    return this.hovered
  }

  aimPoint(): { x: number; z: number } | null {
    if (!this.pointerReady) return null
    this.raycaster.setFromCamera(this.ndc, this.fieldCam)
    if (!this.raycaster.ray.intersectPlane(this.ground, this.hit)) return null
    return { x: this.hit.x, z: this.hit.z }
  }

  render() {
    const dungeon = this.mode === 'dungeon'
    this.setLabels(this.field, !dungeon)
    this.setLabels(this.dungeon, dungeon)
    const scene = dungeon ? this.dungeon : this.field
    const cam = dungeon ? this.dungeonCam : this.fieldCam
    this.renderer.render(scene, cam)
    this.css.render(scene, cam)
  }

  private setLabels(root: THREE.Object3D, visible: boolean) {
    root.traverse((obj) => {
      const el = (obj as { element?: HTMLElement }).element
      if (el) el.style.display = visible ? '' : 'none'
    })
  }

  private syncField(game: Game, yaw: number, pitch: number) {
    const draws = collect(game)
    const alive = new Set(draws.map((d) => d.uid))
    for (const [id, mesh] of this.meshes) {
      if (alive.has(id)) continue
      detachLabels(mesh)
      this.field.remove(mesh)
      dispose(mesh)
      this.meshes.delete(id)
    }
    for (const draw of draws) {
      const key = `${draw.shape}|${draw.color}|${draw.edge ?? ''}`
      let mesh = this.meshes.get(draw.uid)
      if (!mesh || mesh.userData.key !== key) {
        if (mesh) {
          detachLabels(mesh)
          this.field.remove(mesh)
          dispose(mesh)
        }
        mesh = buildMesh(draw, game.content.worldMeta.grid)
        mesh.userData.key = key
        this.meshes.set(draw.uid, mesh)
        this.field.add(mesh)
      }
      mesh.position.set(draw.x, draw.y, draw.z)
      mesh.rotation.y = draw.yaw
      mesh.scale.set(1, draw.dead ? 0.35 : 1, 1)
      const flame = mesh.getObjectByName('flame')
      if (flame) flame.visible = draw.lit
      const label = mesh.getObjectByName('label')
      if (label && label instanceof CSS2DObject) {
        if (label.element.textContent !== draw.label) label.element.textContent = draw.label
        const off = labelOffset(draw.shape)
        label.position.set(off.x, off.y, 0)
      }
    }
    const p = game.player.pos
    const back = 8 * Math.cos(pitch)
    this.fieldCam.position.set(p.x - Math.sin(yaw) * back, 1.3 + Math.sin(pitch) * 8, p.z - Math.cos(yaw) * back)
    this.fieldCam.lookAt(p.x, 1.2, p.z)
    this.hovered = this.pointerReady ? this.raycastCell(game) : null
    if (game.state.buildMode && this.hovered) {
      const g = game.content.worldMeta.grid
      const def = game.content.buildings.get(game.state.selectedBuilding)
      const occupies = def?.params.occupies
      const edge = game.state.buildEdge
      let x = this.hovered.gx * g
      let z = this.hovered.gz * g
      if (occupies === 'edge') {
        if (edge === 'n') z -= g / 2
        else if (edge === 's') z += g / 2
        else if (edge === 'e') x += g / 2
        else x -= g / 2
        const ns = edge === 'n' || edge === 's'
        this.ghost.scale.set(ns ? 1 : 0.12, 6, ns ? 0.12 : 1)
      } else {
        this.ghost.scale.set(1, 1, 1)
      }
      this.ghost.visible = true
      this.ghost.position.set(x, 0.12, z)
    } else this.ghost.visible = false
    const aim = this.aimPoint()
    const target = game.state.buildMode && aim ? game.removalTarget(aim.x, aim.z) : null
    if (target) {
      const ns = target.edge === 'n' || target.edge === 's'
      const edge = target.edge != null
      this.mark.scale.set(edge && !ns ? 0.2 : 1.15, edge ? 1.6 : 0.35, edge && ns ? 0.2 : 1.15)
      this.mark.position.set(target.pos.x, edge ? 0.8 : 0.2, target.pos.z)
      this.mark.visible = true
    } else this.mark.visible = false
  }

  private raycastCell(game: Game): { gx: number; gz: number } | null {
    this.raycaster.setFromCamera(this.ndc, this.fieldCam)
    if (!this.raycaster.ray.intersectPlane(this.ground, this.hit)) return null
    const g = game.content.worldMeta.grid
    return { gx: Math.round(this.hit.x / g), gz: Math.round(this.hit.z / g) }
  }

  private clearDungeon() {
    for (const child of [...this.dungeonRoot.children]) {
      detachLabels(child)
      this.dungeonRoot.remove(child)
      dispose(child)
    }
    this.dungeonSig = ''
  }

  private syncDungeon(game: Game) {
    const d = game.state.dungeon
    if (!d) {
      this.clearDungeon()
      return
    }
    const sig = `${d.floor},${d.x},${d.y},${d.dir},${game.state.combat?.enemyHp ?? ''},${game.state.combat?.enemyName ?? ''},${game.state.combat?.enemyImage ?? ''}`
    const cell = 2
    const look = DIRS[d.dir]
    const step = { x: DX[look], z: DY[look] }
    const cx = d.x * cell
    const cz = d.y * cell
    this.dungeonCam.position.set(cx - step.x * 0.45, 1.35, cz - step.z * 0.45)
    this.dungeonCam.lookAt(cx + step.x * 2.2, 1.15, cz + step.z * 2.2)
    this.dungeonLight.position.set(cx + step.x * 0.2, 1.8, cz + step.z * 0.2)
    if (sig === this.dungeonSig) return
    this.dungeonSig = sig
    this.clearDungeon()
    this.dungeonSig = sig
    const here = d.cells[d.y][d.x]
    addSolidCell(this.dungeonRoot, here, cx, cz, cell)
    const nx = d.x + step.x
    const nz = d.y + step.z
    if (here.open[look] && nz >= 0 && nx >= 0 && nz < d.height && nx < d.width) {
      addSolidCell(this.dungeonRoot, d.cells[nz][nx], nx * cell, nz * cell, cell)
    }
    if (here.stairs) this.dungeonRoot.add(labelAt('下', cx, 1.2, cz - 0.4))
    if (here.start) this.dungeonRoot.add(labelAt('上', cx, 1.2, cz + 0.4))
    if (game.state.combat) {
      const boxW = game.state.combat.boxWidth || 256
      const boxH = game.state.combat.boxHeight || 256
      const viewH = Math.max(1, this.canvas.clientHeight * 0.7)
      game.notePortraitScale(Math.max(1, this.canvas.clientWidth * 0.7), viewH)
      const scale = game.state.combat.displayScale || 1
      const anchor = game.content.dungeons[0]?.params.portraitAnchorY
      const spriteY = typeof anchor === 'number' ? anchor : 1.15
      const land = game.content.landscapes.get(d.landscapeId)
      if (typeof land?.params.wallColor === 'string') WALL.color.set(land.params.wallColor)
      if (typeof land?.params.groundColor === 'string') FLOOR.color.set(land.params.groundColor)
      const ex = cx + step.x * 1.3
      const ez = cz + step.z * 1.3
      this.dungeonRoot.add(imageLabel(
        game.state.combat.enemyImage,
        game.state.combat.enemyName,
        ex,
        spriteY,
        ez,
        boxW * scale,
        boxH * scale,
      ))
    }
  }
}

const WALL = new THREE.MeshLambertMaterial({ color: '#7a5340' })
const FLOOR = new THREE.MeshLambertMaterial({ color: '#4e3428' })
const CEIL = new THREE.MeshLambertMaterial({ color: '#3a281e' })

function addSolidCell(root: THREE.Group, cellData: Cell, cx: number, cz: number, size: number) {
  const floor = new THREE.Mesh(new THREE.BoxGeometry(size, 0.12, size), FLOOR)
  floor.position.set(cx, 0.06, cz)
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(size, 0.12, size), CEIL)
  ceil.position.set(cx, 2.45, cz)
  root.add(floor, ceil)
  const t = 0.16
  const h = 2.4
  const wall = (x: number, z: number, ns: boolean) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(ns ? size : t, h, ns ? t : size), WALL)
    mesh.position.set(x, h / 2, z)
    root.add(mesh)
  }
  if (!cellData.open.n) wall(cx, cz - size / 2, true)
  if (!cellData.open.s) wall(cx, cz + size / 2, true)
  if (!cellData.open.e) wall(cx + size / 2, cz, false)
  if (!cellData.open.w) wall(cx - size / 2, cz, false)
}

function imageLabel(src: string, text: string, x: number, y: number, z: number, boxW: number, boxH: number): CSS2DObject {
  const div = document.createElement('div')
  div.className = 'label'
  div.style.position = 'relative'
  div.style.width = `${boxW}px`
  div.style.height = `${boxH}px`
  const img = document.createElement('img')
  img.src = src
  img.alt = text
  img.addEventListener('error', () => {
    if (img.dataset.fallback === '1') return
    img.dataset.fallback = '1'
    img.src = FALLBACK_PORTRAIT
  })
  // CSS2DRenderer clears element.style.display every frame, so flex on this div never sticks.
  // A block image then sits at the left of a box larger than the bitmap. Pin it to the bottom center.
  img.style.position = 'absolute'
  img.style.left = '50%'
  img.style.bottom = '0'
  img.style.transform = 'translateX(-50%)'
  img.style.width = 'auto'
  img.style.height = 'auto'
  img.style.maxWidth = '100%'
  img.style.maxHeight = '100%'
  img.style.objectFit = 'contain'
  img.style.objectPosition = 'center bottom'
  img.style.imageRendering = 'auto'
  const cap = document.createElement('div')
  cap.textContent = text
  cap.style.position = 'absolute'
  cap.style.left = '50%'
  cap.style.top = '0'
  cap.style.transform = 'translateX(-50%)'
  div.append(img, cap)
  const obj = new CSS2DObject(div)
  obj.center.set(0.5, 1)
  obj.position.set(x, y, z)
  return obj
}

function labelAt(text: string, x: number, y: number, z: number): CSS2DObject {
  const div = document.createElement('div')
  div.className = 'label'
  div.textContent = text
  const obj = new CSS2DObject(div)
  obj.position.set(x, y, z)
  return obj
}

function dispose(obj: THREE.Object3D) {
  obj.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
  })
}

function collect(game: Game): Draw[] {
  const out: Draw[] = []
  const away = game.state.zone !== 'base'
  for (const actor of game.state.actors) {
    if (actor.abducted) continue
    if (away && actor.id !== 'player') continue
    if (game.state.mode === 'dungeon' && actor.inParty) continue
    const rec = game.content.charas.get(actor.charaId)
    out.push({
      uid: `actor:${actor.id}`,
      shape: str(rec?.params.shape, 'capsule'),
      color: str(rec?.params.color, '#888'),
      label: actor.name + (actor.traumatized ? '（トラウマ）' : ''),
      x: actor.pos.x,
      y: 0,
      z: actor.pos.z,
      yaw: actor.yaw,
      edge: null,
      lit: false,
      dead: false,
    })
  }
  if (game.state.zone === 'world') {
    const zone = game.content.zones.values().next().value
    const p = zone?.params ?? {}
    const num = (k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d)
    out.push(marker('mark:base', '拠点', '#d5c07a', num('baseX', 0), num('baseZ', -10)))
    out.push(marker('mark:community', zone?.name ?? '崩壊後の共同体', '#c45c26', num('mapX', 8), num('mapZ', 0)))
    return out
  }
  if (game.state.zone === 'community') {
    const rows = Array.isArray(game.content.zones.values().next().value?.params.placeholders)
      ? (game.content.zones.values().next().value?.params.placeholders as { id?: string; name?: string }[])
      : []
    rows.forEach((row, i) => {
      if (!row || typeof row.id !== 'string') return
      out.push(marker(`mark:${row.id}`, `${row.name ?? row.id}（未実装）`, '#9bb', (i - 1) * 4, 2))
    })
    return out
  }
  for (const ent of game.state.entities) out.push(drawEntity(game, ent))
  return out
}

function marker(uid: string, label: string, color: string, x: number, z: number): Draw {
  return { uid, shape: 'box', color, label, x, y: 0, z, yaw: 0, edge: null, lit: false, dead: false }
}

function drawEntity(game: Game, ent: Entity): Draw {
  const rec = ent.source === 'building'
    ? game.content.buildings.get(ent.defId)
    : ent.source === 'chara'
      ? game.content.charas.get(ent.defId)
      : game.content.objects.get(ent.defId)
  let label = rec?.name ?? ent.name
  if (ent.source === 'chara' && !ent.alive) label += '（死）'
  if (ent.lit) label += '（燃）'
  return {
    uid: ent.uid,
    shape: str(rec?.params.shape, 'box'),
    color: str(rec?.params.color, '#888'),
    label,
    x: ent.pos.x,
    y: 0,
    z: ent.pos.z,
    yaw: ent.yaw,
    edge: ent.edge,
    lit: ent.lit,
    dead: ent.source === 'chara' && !ent.alive,
  }
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback
}

function buildMesh(draw: Draw, grid: number): THREE.Group {
  const group = new THREE.Group()
  const mat = new THREE.MeshLambertMaterial({ color: draw.color })
  const add = (mesh: THREE.Object3D) => group.add(mesh)
  if (draw.shape === 'capsule') {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.7, 4, 8), mat)
    body.position.y = 0.85
    add(body)
  } else if (draw.shape === 'deer') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.55, 0.4), mat)
    body.position.y = 0.7
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), mat)
    head.position.set(0.45, 1.05, 0)
    add(body)
    add(head)
  } else if (draw.shape === 'tree') {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.1, 6), new THREE.MeshLambertMaterial({ color: '#6b4a2b' }))
    trunk.position.y = 0.55
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 6), mat)
    crown.position.y = 1.55
    add(trunk)
    add(crown)
  } else if (draw.shape === 'bush' || draw.shape === 'sphere') {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(draw.shape === 'bush' ? 0.55 : 0.35, 10, 8), mat)
    mesh.position.y = draw.shape === 'bush' ? 0.45 : 0.35
    add(mesh)
  } else if (draw.shape === 'rock') {
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7), mat)
    mesh.position.y = 0.45
    add(mesh)
  } else if (draw.shape === 'water') {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 24),
      new THREE.MeshLambertMaterial({ color: draw.color, transparent: true, opacity: 0.78 }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = 0.04
    add(mesh)
  } else if (draw.shape === 'cave') {
    const m = new THREE.MeshLambertMaterial({ color: '#1c1c1c' })
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4), m)
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2, 0.4), m)
    const t = new THREE.Mesh(new THREE.BoxGeometry(2, 0.4, 0.4), m)
    l.position.set(-0.8, 1, 0)
    r.position.set(0.8, 1, 0)
    t.position.set(0, 1.9, 0)
    add(l); add(r); add(t)
  } else if (draw.shape === 'campfire') {
    for (let i = 0; i < 5; i++) {
      const stone = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.2), new THREE.MeshLambertMaterial({ color: '#777' }))
      const a = (i / 5) * Math.PI * 2
      stone.position.set(Math.cos(a) * 0.38, 0.12, Math.sin(a) * 0.38)
      add(stone)
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 6), new THREE.MeshBasicMaterial({ color: '#ff8a2a' }))
    flame.position.y = 0.5
    flame.name = 'flame'
    add(flame)
  } else if (draw.shape === 'workbench') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 0.7), mat)
    mesh.position.y = 0.55
    add(mesh)
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.12), mat)
    leg.position.y = 0.22
    add(leg)
  } else if (draw.shape === 'barrel') {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.7, 8), mat)
    mesh.position.y = 0.35
    add(mesh)
  } else if (draw.shape === 'bed') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 0.8), mat)
    mesh.position.y = 0.2
    add(mesh)
  } else if (draw.shape === 'toilet') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.55), mat)
    mesh.position.y = 0.28
    add(mesh)
  } else if (draw.shape === 'wall' || draw.shape === 'door' || draw.shape === 'window') {
    const ns = draw.edge === 'n' || draw.edge === 's' || draw.edge == null
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(ns ? grid * 0.96 : 0.12, 1.5, ns ? 0.12 : grid * 0.96), mat)
    mesh.position.y = 0.75
    add(mesh)
    if (draw.shape !== 'wall') {
      const opening = new THREE.Mesh(
        new THREE.BoxGeometry(ns ? grid * 0.42 : 0.16, draw.shape === 'door' ? 0.95 : 0.42, ns ? 0.16 : grid * 0.42),
        new THREE.MeshLambertMaterial({ color: draw.shape === 'door' ? '#3a2416' : '#d7f1f8' }),
      )
      opening.position.y = draw.shape === 'door' ? 0.5 : 0.95
      add(opening)
    }
  } else if (draw.shape === 'floor') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(grid * 0.96, 0.08, grid * 0.96), mat)
    mesh.position.y = 0.04
    add(mesh)
  } else if (draw.shape === 'farm') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 1.6), mat)
    mesh.position.y = 0.04
    add(mesh)
  } else {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), mat)
    mesh.position.y = 0.35
    add(mesh)
  }
  const div = document.createElement('div')
  div.className = 'label'
  div.textContent = draw.label
  const label = new CSS2DObject(div)
  label.name = 'label'
  const off = labelOffset(draw.shape)
  label.position.set(off.x, off.y, 0)
  group.add(label)
  return group
}

export function dirLabel(index: number): string {
  return DIR_JA[index] ?? ''
}
