import { loadGameData } from './data/loadBrowser'
import { View } from './render/view'
import type { Game } from './sim/game'
import { download, Overlay } from './ui/overlay'

async function main() {
  const viewHost = document.getElementById('view')
  const debug = document.getElementById('debug')
  if (!viewHost || !debug) return
  let content
  try {
    content = await loadGameData()
  } catch (err) {
    debug.innerHTML = `<div class="err">データを読めません: ${err instanceof Error ? err.message : String(err)}</div>`
    return
  }
  if (!content.ok) {
    debug.innerHTML = `<h2>データエラー</h2>` + content.errors.map((e) => `<div class="err">${e.file} ${e.recordId ?? ''} ${e.path}: ${e.message}</div>`).join('')
    viewHost.innerHTML = `<div id="boot"><h1>起動できません</h1><p>データファイルの検証に失敗しました。右のエラーを直して再読み込みしてください。</p></div>`
    window.__GAME__ = {
      getState: () => ({ ok: false, errors: content.errors }),
      getLog: () => [],
    }
    return
  }
  const { Game } = await import('./sim/game')
  const game = new Game(content, { seed: 1 })
  const view = new View(viewHost)
  const overlay = new Overlay(game)
  bindInput(game, view, overlay)
  expose(game)
  let last = performance.now()
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    applyHold(game, view, dt)
    game.update(dt)
    view.sync(game, camYaw, camPitch)
    view.render()
    overlay.update()
    requestAnimationFrame(frame)
  }
  window.addEventListener('resize', () => view.resize())
  requestAnimationFrame(frame)
}

let camYaw = 0
let camPitch = 0.55
const keys = new Set<string>()

function bindInput(game: Game, view: View, overlay: Overlay) {
  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return
    keys.add(e.code)
    if (e.repeat) return
    if (e.code === 'KeyI') {
      overlay.toggleInventory()
      return
    }
    if (e.code === 'KeyP') {
      overlay.toggleStatus()
      return
    }
    if (e.code === 'Tab' && overlay.cycleInventoryPartner()) {
      e.preventDefault()
      return
    }
    if (e.code === 'Escape') {
      overlay.closePanels()
      return
    }
    if (e.code === 'KeyC') {
      overlay.toggleStatus()
      return
    }
    if (e.code === 'KeyL') {
      overlay.togglePanel('item')
      return
    }
    if (overlay.pickDigit(e.code)) return
    if (game.state.mode === 'dungeon') {
      if (e.code === 'KeyW') game.perform('dungeon_forward')
      if (e.code === 'KeyS') game.perform('dungeon_back')
      if (e.code === 'KeyA') game.perform('dungeon_left')
      if (e.code === 'KeyD') game.perform('dungeon_right')
      if (e.code === 'KeyF') game.perform('combat_fight')
      if (e.code === 'KeyX') game.perform('combat_defend')
      if (e.code === 'KeyV') game.perform('combat_flee')
      if (e.code === 'KeyE') overlay.interact()
      if (e.code === 'KeyB') overlay.togglePanel('camp')
    } else if (game.state.buildMode && e.code === 'KeyQ') {
      game.cycleBuildRotation()
    } else if (game.state.buildMode && e.code === 'KeyX') {
      const aim = view.aimPoint()
      if (aim) game.demolishAt(aim.x, aim.z)
    } else if (e.code === 'KeyE' && game.state.buildMode) {
      const cell = view.hoveredCell()
      if (cell) game.placeAt(game.state.selectedBuilding, cell.gx, cell.gz, game.state.buildEdge)
    } else {
      if (e.code === 'KeyE') overlay.interact()
      if (e.code === 'KeyF') game.attackNearest()
      if (e.code === 'KeyB') game.toggleBuild()
      if (e.code === 'KeyR') game.perform('drink')
      if (e.code === 'KeyG') game.eatBest()
    }
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  let down = false
  let moved = 0
  let lx = 0
  let ly = 0
  view.canvas.addEventListener('pointerdown', (e) => {
    down = true
    moved = 0
    lx = e.clientX
    ly = e.clientY
  })
  window.addEventListener('pointerup', () => {
    if (!down) return
    const click = moved < 6
    down = false
    if (!click || game.state.mode !== 'field' || game.state.buildMode) return
    game.attackNearest()
  })
  window.addEventListener('pointermove', (e) => {
    view.setPointer(e.clientX, e.clientY)
    if (!down) return
    const dx = e.clientX - lx
    const dy = e.clientY - ly
    moved += Math.abs(dx) + Math.abs(dy)
    lx = e.clientX
    ly = e.clientY
    if (game.state.mode !== 'field') return
    camYaw -= dx * 0.005
    camPitch = Math.max(0.25, Math.min(1.15, camPitch + dy * 0.005))
  })
}

function applyHold(game: Game, _view: View, dt: number) {
  if (game.state.mode === 'field') {
    if (keys.has('ArrowLeft')) camYaw += dt * 1.4
    if (keys.has('ArrowRight')) camYaw -= dt * 1.4
  }
  if (game.state.mode !== 'field') return
  let ix = 0
  let iz = 0
  if (keys.has('KeyW')) iz += 1
  if (keys.has('KeyS')) iz -= 1
  if (keys.has('KeyA')) ix -= 1
  if (keys.has('KeyD')) ix += 1
  if (!ix && !iz) return
  const f = { x: Math.sin(camYaw), z: Math.cos(camYaw) }
  // Camera looks along f. Its screen-right is (-f.z, f.x), not (f.z, -f.x).
  const r = { x: -Math.cos(camYaw), z: Math.sin(camYaw) }
  game.moveAvatar(f.x * iz + r.x * ix, f.z * iz + r.z * ix, dt)
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')
}

function expose(game: Game) {
  window.__GAME__ = {
    getState: () => game.snapshot(),
    getLog: () => game.state.log.map((l) => ({ ...l })),
    downloadState: () => download(game),
    setTimeScale: (n: number) => game.setTimeScale(n),
    setNeed: (id: string, need: string, value: number) => game.setNeed(id, need, value),
    setBodyTemp: (id: string, value: number) => game.setBodyTemp(id, value),
    setHour: (h: number) => game.setHour(h),
    forceAmbush: () => game.forceAmbush(),
    forceDefeat: () => game.forceDefeat(),
    reset: (seed?: number) => game.reset(seed),
    reviveDeer: () => game.reviveDeer(),
    debugSetFloor: (n: number) => game.debugSetFloor(n),
    debugForceCombat: () => game.debugForceCombat(),
    give: (id: string, item: string, n: number) => game.give(id, item, n),
    teleport: (id: string, x: number, z: number, yaw?: number) => game.teleport(id, x, z, yaw),
    perform: (id: string) => game.perform(id),
    pause: (p: boolean) => game.setPaused(p),
    queueRolls: (values: number[]) => game.queueRolls(values),
  }
}

void main()
