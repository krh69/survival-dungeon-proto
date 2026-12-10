import * as THREE from 'three'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { Game } from '../sim/game'
import { DIR_JA } from '../sim/dungeon'
import type { Entity } from '../sim/types'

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
  private dungeonSig = ''
  private dungeonRoot = new THREE.Group()
  private mode: 'field' | 'dungeon' = 'field'

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.canvas = this.renderer.domElement
    container.appendChild(this.canvas)
    this.css = new CSS2DRenderer()
    this.css.domElement.style.position = 'absolute'
    this.css.domElement.style.inset = '0'
    this.css.domElement.style.pointerEvents = 'none'
    container.appendChild(this.css.domElement)

    this.field.background = new THREE.Color('#87b4d6')
    this.field.add(new THREE.HemisphereLight('#d7e6ff', '#3d4a28', 0.85))
    this.sun = new THREE.DirectionalLight('#fff2cc', 1.1)
    this.sun.position.set(12, 18, 8)
    this.field.add(this.sun)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshLambertMaterial({ color: '#4d6b38' }),
    )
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

    this.dungeon.background = new THREE.Color('#070a08')
    this.dungeon.add(new THREE.AmbientLight('#d7ffe8', 0.85))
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
    this.sun.intensity = 0.15 + day * 1.15
    ;(this.field.background as THREE.Color).set(day > 0.15 ? '#87b4d6' : '#141a28')
    this.grid.visible = game.state.buildMode && game.state.mode === 'field'
    if (game.state.mode === 'field') this.syncField(game, yaw, pitch)
    else this.syncDungeon(game)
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
      this.field.remove(mesh)
      this.meshes.delete(id)
    }
    for (const draw of draws) {
      const key = `${draw.shape}|${draw.color}|${draw.edge ?? ''}`
      let mesh = this.meshes.get(draw.uid)
      if (!mesh || mesh.userData.key !== key) {
        if (mesh) this.field.remove(mesh)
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
      if (label && label instanceof CSS2DObject) label.element.textContent = draw.label
    }
    const p = game.player.pos
    const back = 8 * Math.cos(pitch)
    this.fieldCam.position.set(p.x - Math.sin(yaw) * back, 1.3 + Math.sin(pitch) * 8, p.z - Math.cos(yaw) * back)
    this.fieldCam.lookAt(p.x, 1.2, p.z)
    if (game.state.buildMode) {
      const aim = game.aimCell()
      const g = game.content.worldMeta.grid
      this.ghost.visible = true
      this.ghost.position.set(aim.gx * g, 0.12, aim.gz * g)
    } else this.ghost.visible = false
  }

  private syncDungeon(game: Game) {
    const d = game.state.dungeon
    if (!d) return
    const sig = `${d.floor},${d.x},${d.y},${d.dir},${game.state.combat?.enemyHp ?? ''},${game.state.combat?.enemyId ?? ''}`
    const cell = 2
    const cx = d.x * cell
    const cz = d.y * cell
    const look = [
      { x: 0, z: -1 },
      { x: 1, z: 0 },
      { x: 0, z: 1 },
      { x: -1, z: 0 },
    ][d.dir]
    this.dungeonCam.position.set(cx, 1.45, cz)
    this.dungeonCam.lookAt(cx + look.x, 1.45, cz + look.z)
    if (sig === this.dungeonSig) return
    this.dungeonSig = sig
    for (const child of [...this.dungeonRoot.children]) {
      this.dungeonRoot.remove(child)
      dispose(child)
    }
    const c = d.cells[d.y][d.x]
    const mat = new THREE.MeshBasicMaterial({ color: '#8dffc0', wireframe: true, side: THREE.DoubleSide })
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(cell, cell), mat)
    floor.rotation.x = -Math.PI / 2
    floor.position.set(cx, 0, cz)
    this.dungeonRoot.add(floor)
    const addWall = (x: number, z: number, rot: number) => {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(cell, 2), mat)
      wall.position.set(x, 1, z)
      wall.rotation.y = rot
      this.dungeonRoot.add(wall)
    }
    if (!c.open.n) addWall(cx, cz - cell / 2, 0)
    if (!c.open.s) addWall(cx, cz + cell / 2, Math.PI)
    if (!c.open.e) addWall(cx + cell / 2, cz, -Math.PI / 2)
    if (!c.open.w) addWall(cx - cell / 2, cz, Math.PI / 2)
    if (c.stairs) this.dungeonRoot.add(labelAt('下', cx, 1.2, cz - 0.4))
    if (c.start) this.dungeonRoot.add(labelAt('上', cx, 1.2, cz + 0.4))
    if (game.state.combat) {
      const ex = cx + look.x * 1.3
      const ez = cz + look.z * 1.3
      this.dungeonRoot.add(imageLabel(game.state.combat.enemyImage, game.state.combat.enemyName, ex, 1.1, ez))
    }
  }
}

function imageLabel(src: string, text: string, x: number, y: number, z: number): CSS2DObject {
  const div = document.createElement('div')
  div.className = 'label'
  div.style.textAlign = 'center'
  const img = document.createElement('img')
  img.src = src
  img.alt = text
  img.width = 96
  img.height = 128
  img.style.display = 'block'
  img.style.imageRendering = 'pixelated'
  const cap = document.createElement('div')
  cap.textContent = text
  div.append(img, cap)
  const obj = new CSS2DObject(div)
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
  for (const actor of game.state.actors) {
    if (game.state.mode === 'dungeon' && actor.inParty) continue
    const rec = game.content.charas.get(actor.charaId)
    out.push({
      uid: `actor:${actor.id}`,
      shape: str(rec?.params.shape, 'capsule'),
      color: str(rec?.params.color, '#888'),
      label: actor.name + (actor.traumatized ? '（トラウマ）' : '') + (actor.category === 'avatar' && game.state.flags.playerAbducted ? '（拉致）' : ''),
      x: actor.pos.x,
      y: 0,
      z: actor.pos.z,
      yaw: actor.yaw,
      edge: null,
      lit: false,
      dead: false,
    })
  }
  for (const ent of game.state.entities) out.push(drawEntity(game, ent))
  return out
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
  } else if (draw.shape === 'bed') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 0.8), mat)
    mesh.position.y = 0.2
    add(mesh)
  } else if (draw.shape === 'toilet') {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.55), mat)
    mesh.position.y = 0.28
    add(mesh)
  } else if (draw.shape === 'wall') {
    const ns = draw.edge === 'n' || draw.edge === 's' || draw.edge == null
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(ns ? grid * 0.96 : 0.12, 1.5, ns ? 0.12 : grid * 0.96), mat)
    mesh.position.y = 0.75
    add(mesh)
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
  label.position.y = 1.9
  group.add(label)
  return group
}

export function dirLabel(index: number): string {
  return DIR_JA[index] ?? ''
}
