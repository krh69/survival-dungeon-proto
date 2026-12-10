import { pBool, pNum, pObj, pStr, stacks, stacksOf, strList } from '../data/params'
import type { Content, Rec } from '../data/types'
import { decide } from './ai'
import { brewViews, tickBrew, tryFill } from './brew'
import {
  applyHpBonus,
  beginAction,
  combatProfile,
  defenseTotal,
  derivedStats,
  equipItem,
  grantCraftXp,
  readEquipment,
  readProgress,
  readStats,
  readTraits,
  settleBattleXp,
  spellPower,
  unequipSlot,
  EQUIP_SLOTS,
  SLOT_LABEL,
  gearRecord,
} from './party'
import { canonicalEdge, cellOf, shelterSets } from './shelter'
import { strike } from './combat'
import { DIR_JA, DIRS, DX, DY, generateMaze, OPP } from './dungeon'
import { FALLBACK_PORTRAIT, monsterPortrait, racePortrait } from './images'
import { uniformPortraitScale } from './portrait'
import { mixSeed, pickFrom, rollFloor, scaleMonster } from './monsters'
import { addItems, bestFood, countOf, removeItems, stackMaxOf, waterTotal } from './items'
import {
  ambientTemp,
  applyCare,
  applyOverflow,
  applyUse,
  healTraumaItem,
  reduceTrauma,
  changeNeed,
  collapseReason,
  driftActor,
  findCare,
  minutesUntil,
  needRecords,
  perceivedTemp,
  syncDebuffs,
  temperatureRec,
  tuningRec,
} from './needs'
import { generatePerson, profileForChara } from './people'
import { Rng } from './rng'
import type { Action, Actor, Busy, Cell, CombatState, DirName, Entity, GameState, GeneratedPerson, MenuEntry, Vec3 } from './types'

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function clamp(n: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, n))
}

function vecOf(value: unknown, fallback: Vec3): Vec3 {
  if (!Array.isArray(value) || value.length < 3) return { ...fallback }
  return { x: Number(value[0]), y: Number(value[1]), z: Number(value[2]) }
}

export class Game {
  content: Content
  state: GameState
  rng: Rng
  private collapseLock = false
  private solidEdges = new Set<string>()
  private indoorCells = new Set<string>()
  private shelterWas = new Map<string, boolean>()

  constructor(content: Content, opts?: { seed?: number }) {
    this.content = content
    const seed = opts?.seed ?? 1
    this.rng = new Rng(seed)
    this.state = this.makeState(seed)
    this.refreshShelter()
    this.log('system', 'コア起動')
    for (const warning of content.imageWarnings) this.log('system', warning)
    for (const rec of content.livestock) {
      const enabled = pBool(rec, 'enabled')
      this.log('system', `${rec.name}: enabled=${enabled}（${enabled ? 'フラグのみ。シミュレーション未接続' : 'プレースホルダ'}）${pStr(rec, 'note')}`)
    }
    const farm = this.state.entities.find((e) => e.category === 'farm_placeholder')
    if (farm) this.log('system', `${farm.name}は種を蒔ける（成長はコアの時計）`)
    for (const c of this.companions) decide(this, c)
  }

  get player(): Actor {
    const actor = this.state.actors.find((a) => a.category === 'avatar')
    if (!actor) throw new Error('avatar がいない')
    return actor
  }

  get companions(): Actor[] {
    return this.state.actors.filter((a) => a.category === 'companion')
  }

  get companion(): Actor {
    const actor = this.companions[0]
    if (!actor) throw new Error('companion がいない')
    return actor
  }

  interactRange(): number {
    return pNum(tuningRec(this.content, 'field'), 'interactRange')
  }

  waterRange(): number {
    return pNum(tuningRec(this.content, 'field'), 'waterRange')
  }

  arriveDistance(): number {
    return pNum(tuningRec(this.content, 'field'), 'arriveDistance')
  }

  log(kind: string, msg: string) {
    this.state.logSeq += 1
    this.state.log.push({ timeMin: this.state.timeMin, kind, msg })
    if (this.state.log.length > 400) this.state.log.splice(0, this.state.log.length - 400)
    console.log(`[GAME] ${this.clock().label} ${kind}: ${msg}`)
  }

  clock() {
    const t = this.state.timeMin
    const day = Math.floor(t / 1440) + 1
    const tod = ((t % 1440) + 1440) % 1440
    const hour = Math.floor(tod / 60)
    const minute = Math.floor(tod % 60)
    const label = `${day}日目 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    return { day, hour, minute, timeMin: t, ambient: ambientTemp(this), label }
  }

  clockLabel(timeMin: number): string {
    const day = Math.floor(timeMin / 1440) + 1
    const tod = ((timeMin % 1440) + 1440) % 1440
    const hour = Math.floor(tod / 60)
    const minute = Math.floor(tod % 60)
    return `${day}日目 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  }

  update(dt: number) {
    const real = Math.min(1, Math.max(0, dt))
    const step = Math.min(0.1, real)
    for (const actor of this.state.actors) actor.attackCd = Math.max(0, actor.attackCd - real)
    if (this.state.paused || this.state.timeScale <= 0) return
    const rate = pNum(tuningRec(this.content, 'time'), 'gameMinutesPerRealSecondAt1x')
    this.advance(step * rate * this.state.timeScale)
  }

  advance(mins: number) {
    let left = Math.min(Math.max(0, mins), 3000)
    while (left > 1e-6) {
      const step = Math.min(1, left)
      this.step(step)
      left -= step
    }
  }

  private step(dmins: number) {
    for (const actor of this.state.actors) {
      if (actor.busy) actor.busy.remainingMin -= dmins
    }
    for (const actor of this.state.actors) {
      if (actor.abducted) continue
      driftActor(this, actor, dmins)
      this.checkCollapse(actor, 'drift')
      this.wakeIfDanger(actor)
    }
    this.tickEntities(dmins)
    tickBrew(this, dmins)
    this.tickFarm()
    this.tickNpcMove(dmins)
    if (this.state.mode === 'field' && this.state.zone === 'base') {
      for (const actor of this.state.actors) this.noteShelter(actor)
    }
    const prev = Math.floor(this.state.timeMin)
    this.state.timeMin += dmins
    for (const actor of this.state.actors) {
      if (actor.busy && actor.busy.remainingMin <= 0) this.finishBusy(actor)
    }
    if (Math.floor(this.state.timeMin) !== prev) {
      for (const actor of this.companions) decide(this, actor)
    }
  }

  moveAvatar(dx: number, dz: number, dt: number) {
    if (this.state.mode !== 'field') return
    const len = Math.hypot(dx, dz)
    if (len < 0.01 || dt <= 0) return
    const actor = this.player
    if (actor.busy) this.cancelBusy(actor)
    const chara = this.content.charas.get(actor.charaId)
    if (!chara) return
    const speed = pNum(chara, 'speed') * actor.moveMul
    const stepX = (dx / len) * speed * dt
    const stepZ = (dz / len) * speed * dt
    actor.yaw = Math.atan2(dx, dz)
    if (this.state.zone === 'world') {
      const half = this.zoneParam('mapHalf', 16)
      actor.pos.x = clamp(actor.pos.x + stepX, -half, half)
      actor.pos.z = clamp(actor.pos.z + stepZ, -half, half)
      this.touchWorldMap()
      return
    }
    if (this.state.zone === 'community') {
      const half = this.zoneParam('zoneHalf', 8)
      const rawX = actor.pos.x + stepX
      const rawZ = actor.pos.z + stepZ
      if (Math.abs(rawX) > half || Math.abs(rawZ) > half) {
        this.leaveCommunity()
        return
      }
      actor.pos.x = rawX
      actor.pos.z = rawZ
      return
    }
    const limit = pNum(tuningRec(this.content, 'field'), 'worldClamp')
    const rawX = actor.pos.x + stepX
    const rawZ = actor.pos.z + stepZ
    if (Math.abs(rawX) > limit || Math.abs(rawZ) > limit) {
      this.enterWorldMap()
      return
    }
    const next = this.slide(actor.pos.x, actor.pos.z, clamp(rawX, -limit, limit), clamp(rawZ, -limit, limit))
    actor.pos.x = next.x
    actor.pos.z = next.z
  }

  perform(id: string) {
    this.performAs(this.player, id)
  }

  performPrimary() {
    const action = this.getActions().find((a) => a.primary)
    if (action) this.perform(action.id)
  }

  attackNearest() {
    const weapon = this.content.weapons.get(this.player.equipment.weapon)
    if (!weapon) return
    const range = pNum(weapon, 'range')
    let best: Entity | null = null
    let bd = range
    for (const ent of this.state.entities) {
      if (!ent.alive || ent.source !== 'chara') continue
      const def = this.content.charas.get(ent.defId)
      if (!def || def.params.huntable !== true) continue
      const d = dist(this.player.pos, ent.pos)
      if (d <= bd) {
        bd = d
        best = ent
      }
    }
    if (best) this.perform(`attack:${best.uid}`)
    else this.log('combat', '攻撃が届かない')
  }

  eatBest() {
    const food = bestFood(this.content, this.player.inventory)
    if (food) this.perform(`eat:${food.id}`)
    else this.log('action', '食べ物がない')
  }

  performAs(actor: Actor, id: string) {
    if (id !== 'toggle_build' && actor.busy) {
      this.log('action', `${actor.name}は${actor.busy.label}の最中だ`)
      return
    }
    const parts = id.split(':')
    const head = parts[0] ?? ''
    if (head.startsWith('dungeon') || head.startsWith('combat')) {
      this.dungeonCommand(id, parts)
      return
    }
    const fieldOnly = ['gather', 'harvest', 'attack', 'collect', 'fuel', 'craft', 'build', 'enter_cave', 'stash_put', 'stash_take']
    if (this.state.mode === 'dungeon' && fieldOnly.includes(head)) {
      this.log('action', 'ダンジョンではできない')
      return
    }
    if (head === 'gather') this.beginGather(actor, parts[1] ?? '')
    else if (head === 'harvest') this.harvest(actor, parts[1] ?? '')
    else if (head === 'attack') this.attackAnimal(actor, parts[1] ?? '')
    else if (head === 'collect') this.collect(actor, parts[1] ?? '')
    else if (head === 'fuel') this.fuel(actor, parts[1] ?? '')
    else if (head === 'craft') this.beginCraft(actor, parts[1] ?? '', parts[2] ?? '')
    else if (head === 'eat') this.eat(actor, parts[1] ?? '')
    else if (head === 'drink') this.drink(actor)
    else if (head === 'care') this.beginCare(actor, parts[1] ?? '', parts[2] ?? '', parts[3])
    else if (head === 'enter_cave') this.enterCave(actor)
    else if (head === 'stash_put') this.stashMove(actor, parts[1] ?? '', 'put')
    else if (head === 'stash_take') this.stashMove(actor, parts[1] ?? '', 'take')
    else if (head === 'pickup') this.pickup(actor, parts[1] ?? '')
    else if (head === 'fill_barrel') this.fillBarrel(actor, parts[1] ?? '', parts[2] ?? '')
    else if (head === 'loiter') this.loiter(actor, parts[1] ?? '')
    else if (head === 'build') {
      const aim = this.aimCell()
      const edge = (parts[2] as DirName) || this.state.buildEdge
      this.placeAt(parts[1] ?? '', aim.gx, aim.gz, edge)
    } else if (head === 'select_build') {
      const id = parts[1] ?? ''
      if (!this.content.buildings.has(id)) return
      this.setSelectedBuilding(id)
      this.log('action', `${this.content.buildings.get(id)?.name ?? id}を選択`)
    } else if (head === 'toggle_build') this.toggleBuild()
    else if (head === 'comfort') this.comfortCompanion()
    else if (head === 'camp_build') this.buildCamp(parts[1] ?? '')
    else if (head === 'sow') this.sowCrop(parts[1] ?? '')
    else if (head === 'harvest_crop') this.harvestCrop()
    else if (head === 'open_world_map') this.enterWorldMap()
    else if (head === 'travel') this.travelZone(parts[1] ?? '')
    else if (head === 'trade') this.trade(parts[1] ?? '', parts[2] ?? '')
    else if (head === 'notice') this.noticePlaceholder(parts[1] ?? '')
    else if (head === 'facility_close') this.state.facility = ''
    else if (head === 'guild_roll') this.rollCandidates()
    else if (head === 'guild_sell') this.guildSell(parts[1] ?? '')
    else if (head === 'guild_quests') this.log('action', '冒険者ギルド: 手続き型の依頼は未実装')
    else if (head === 'faction_look') this.log('action', '敵対勢力: 未実装')
    else if (head === 'hire') this.hireCandidate(parts[1] ?? '')
    else if (head === 'party_toggle') this.toggleParty(parts[1] ?? '')
    else if (head === 'stray_join') this.resolveStray('join')
    else if (head === 'stray_reward') this.resolveStray('reward')
    else this.log('system', `未知の操作 ${id}`)
  }

  getActions(): Action[] {
    if (this.state.mode === 'dungeon') return this.dungeonActions()
    if (this.state.zone === 'world') return []
    if (this.state.zone === 'community') return this.communityActions()
    const actor = this.player
    const actions: Action[] = []
    let primaryId = ''
    let primaryD = Infinity
    const consider = (id: string, label: string, d: number) => {
      actions.push({ id, label, enabled: true })
      if (d < primaryD) {
        primaryD = d
        primaryId = id
      }
    }
    for (const ent of this.state.entities) {
      const d = dist(actor.pos, ent.pos)
      if (ent.source === 'object' && ent.category === 'resource' && d <= this.interactRange() && ent.charges > 0) {
        consider(`gather:${ent.uid}`, `${ent.name}を採る`, d)
      }
      if (ent.source === 'chara' && !ent.alive && !ent.harvested && d <= this.interactRange()) {
        consider(`harvest:${ent.uid}`, `${ent.name}を解体`, d)
      }
      if (ent.source === 'chara' && ent.alive && d <= this.interactRange()) {
        const def = this.content.charas.get(ent.defId)
        if (def?.params.huntable === true) consider(`attack:${ent.uid}`, `${ent.name}を攻撃`, d)
      }
      if (ent.category === 'water' && d <= this.waterRange()) {
        actions.push({ id: `collect:${ent.uid}`, label: '水を汲む', enabled: true })
        actions.push({ id: 'care:wash:quick', label: this.careName('wash', 'quick'), enabled: true })
        actions.push({ id: 'care:wash:full', label: this.careName('wash', 'full'), enabled: true })
      }
      if (ent.category === 'cave' && d <= this.interactRange()) consider(`enter_cave`, `${ent.name}に入る`, d)
      if (ent.category === 'drop' && d <= this.interactRange() && ent.charges > 0) {
        consider(`pickup:${ent.uid}`, `${ent.name}を拾う`, d)
      }
      if (ent.category === 'stash' && d <= this.interactRange()) {
        for (const stack of actor.inventory) {
          if (stack.id === actor.water.toolId) continue
          actions.push({ id: `stash_put:${stack.id}`, label: `${this.itemName(stack.id)}を預ける`, enabled: true })
        }
        for (const stack of this.state.stash) {
          actions.push({ id: `stash_take:${stack.id}`, label: `${this.itemName(stack.id)}を取る`, enabled: true })
        }
      }
      if (ent.source === 'building' && d <= this.interactRange()) {
        const fns = this.functionsOf(ent)
        if (fns.includes('heat')) actions.push({ id: `fuel:${ent.uid}`, label: `${ent.name}に薪`, enabled: true })
        for (const recipe of this.content.recipes.values()) {
          if (fns.includes(String(recipe.params.stationFunction))) {
            actions.push({ id: `craft:${recipe.id}:${ent.uid}`, label: recipe.name, enabled: true })
          }
        }
        if (fns.includes('sleep')) actions.push({ id: `care:sleep:bed:${ent.uid}`, label: `${ent.name}で寝る`, enabled: true })
        if (fns.includes('brew')) {
          for (const recipe of this.content.recipes.values()) {
            if (recipe.category !== 'brew') continue
            if (ent.brewRecipe && ent.brewRecipe !== recipe.id) continue
            actions.push({ id: `fill_barrel:${recipe.id}:${ent.uid}`, label: `${ent.name}に${recipe.name}`, enabled: true })
          }
        }
        if (fns.includes('relief_bladder')) actions.push({ id: `care:relief:bladder:${ent.uid}`, label: this.careName('relief', 'bladder'), enabled: true })
        if (fns.includes('relief_bowels')) actions.push({ id: `care:relief:bowels:${ent.uid}`, label: this.careName('relief', 'bowels'), enabled: true })
      }
    }
    for (const stack of actor.inventory) {
      const rec = this.content.consumables.get(stack.id)
      if (rec?.category === 'food') actions.push({ id: `eat:${stack.id}`, label: `${rec.name}を食べる`, enabled: true })
    }
    if (this.canDrink(actor)) actions.push({ id: 'drink', label: '清水を飲む', enabled: true })
    actions.push({ id: 'care:relief:open', label: this.careName('relief', 'open'), enabled: true })
    actions.push({ id: 'care:sleep:nap', label: this.careName('sleep', 'nap'), enabled: true })
    const mate = this.companion
    const mateBed = mate && !mate.abducted && mate.busy?.kind === 'care' && mate.busy.payload.category === 'sleep'
    if (mateBed && dist(actor.pos, mate.pos) <= this.inventoryDetectRange()) actions.push({ id: 'comfort', label: '慰める', enabled: true })
    const plot = this.state.entities.find((e) => e.category === 'farm_placeholder')
    if (plot && this.near(actor, plot.pos)) {
      if (!this.state.farm) {
        for (const crop of this.content.crops.values()) {
          const seed = String(crop.params.seed ?? '')
          if (seed && this.count('player', seed) > 0) actions.push({ id: `sow:${seed}`, label: `${crop.name}を蒔く`, enabled: true })
        }
      } else if ((this.state.timeMin - this.state.farm.startMin) / 1440 >= pNum(this.content.crops.get(this.state.farm.cropId)!, 'days')) {
        actions.push({ id: 'harvest_crop', label: '収穫', enabled: true })
      }
    }
    if (this.state.buildMode) {
      for (const b of this.content.buildings.values()) {
        const mark = b.id === this.state.selectedBuilding ? '●' : ''
        actions.push({ id: `select_build:${b.id}`, label: `${mark}${b.name}`, enabled: true })
      }
    }
    for (const action of actions) if (action.id === primaryId) action.primary = true
    return actions
  }

  aimCell(): { gx: number; gz: number } {
    const g = this.content.worldMeta.grid
    const x = this.player.pos.x + Math.sin(this.player.yaw) * g
    const z = this.player.pos.z + Math.cos(this.player.yaw) * g
    return { gx: Math.round(x / g), gz: Math.round(z / g) }
  }

  toggleBuild() {
    if (this.state.zone !== 'base') {
      this.fail('ここでは建てられない')
      return
    }
    this.state.buildMode = !this.state.buildMode
    this.log('action', this.state.buildMode ? '建築モード' : '建築モード終了')
  }

  private afterCare(actor: Actor, care: Rec, stationUid: string) {
    const station = stationUid ? this.findEntity(stationUid) : undefined
    const def = station ? this.content.buildings.get(station.defId) : undefined
    const tier = typeof def?.params.tier === 'number' ? def.params.tier : 1
    const fac = this.content.tuning.get('facility')
    if (care.category === 'relief' && def && fac) {
      const loss = typeof def.params.cleanlinessLoss === 'number' ? def.params.cleanlinessLoss : 0
      if (loss > 0 && tier < pNum(fac, 'cleanTier')) {
        changeNeed(this, actor, 'cleanliness', -loss, 'add', `${def.name}の等級${tier}`)
        this.log('need', `${actor.name}は手を洗えず汚れた`)
      }
    }
    if (care.category === 'wash' && care.params.mode === 'full' && def && station && fac && this.functionsOf(station).includes('wash')) {
      const base = typeof care.params.traumaHeal === 'number' ? care.params.traumaHeal : 0
      const extra = base * Math.max(0, tier - 1) * pNum(fac, 'bathTraumaStep')
      if (extra > 0) reduceTrauma(this, actor, extra, `${def.name}等級${tier}`)
    }
  }

  toggleCampMenu() {
    if (this.state.mode !== 'dungeon' || this.state.combat) return
    this.state.campMenu = !this.state.campMenu
    this.log('action', this.state.campMenu ? 'キャンプ設営' : 'キャンプ設営を閉じた')
  }

  setBuildEdge(edge: DirName) {
    this.state.buildEdge = edge
  }

  cycleBuildRotation() {
    const order: DirName[] = ['n', 'e', 's', 'w']
    const names: Record<DirName, string> = { n: '北', e: '東', s: '南', w: '西' }
    const i = Math.max(0, order.indexOf(this.state.buildEdge))
    this.state.buildEdge = order[(i + 1) % 4]
    this.log('action', `向きを${names[this.state.buildEdge]}にした`)
  }

  inventoryDetectRange(): number {
    return pNum(tuningRec(this.content, 'field'), 'inventoryDetectCells') * this.content.worldMeta.grid
  }

  inventoryContext(): { companion: boolean; stash: boolean } {
    const partners = this.inventoryPartners()
    return {
      companion: partners.some((p) => p.kind === 'companion'),
      stash: partners.some((p) => p.kind === 'stash'),
    }
  }

  inventoryPartners(): { kind: 'companion' | 'stash'; name: string; distance: number }[] {
    const range = this.inventoryDetectRange()
    const out: { kind: 'companion' | 'stash'; name: string; distance: number }[] = []
    for (const c of this.companions) {
      const distance = dist(this.player.pos, c.pos)
      if (distance <= range) out.push({ kind: 'companion', name: c.name, distance })
    }
    for (const e of this.objectsByCategory('stash')) {
      const distance = dist(this.player.pos, e.pos)
      if (distance <= range) out.push({ kind: 'stash', name: e.name, distance })
    }
    out.sort((a, b) => a.distance - b.distance || a.kind.localeCompare(b.kind))
    return out
  }

  isGear(itemId: string): boolean {
    return !!gearRecord(this, itemId)
  }

  equipGear(fromId: string, wearerId: string, itemId: string): boolean {
    const from = this.actorById(fromId)
    const wearer = this.actorById(wearerId)
    if (!from || !wearer || from.abducted || wearer.abducted) return false
    if (from !== wearer) {
      const nearCompanion = this.inventoryPartners().some((p) => p.kind === 'companion')
      if ((from.id === 'companion' || wearer.id === 'companion') && !nearCompanion) return this.fail('仲間が遠い')
      if (!removeItems(from.inventory, itemId, 1)) return this.fail(`${this.itemName(itemId)}がない`)
      addItems(wearer.inventory, itemId, 1, stackMaxOf(this.content, itemId))
    }
    const err = equipItem(this, wearer, itemId)
    if (err) return this.fail(err)
    return true
  }

  unequipGear(wearerId: string, slot: string): boolean {
    const wearer = this.actorById(wearerId)
    if (!wearer) return false
    const err = unequipSlot(this, wearer, slot)
    if (err) return this.fail(err)
    return true
  }

  transferItem(from: string, to: string, itemId: string): boolean {
    if (from === to) return false
    const ctx = this.inventoryContext()
    if ((from === 'companion' || to === 'companion') && !ctx.companion) return this.fail('仲間が遠い')
    if ((from === 'stash' || to === 'stash') && !ctx.stash) return this.fail('荷物が遠い')
    const src = this.bag(from)
    const dst = this.bag(to)
    if (!src || !dst) return false
    const holder = from === 'player' ? this.player : from === 'companion' ? this.companion : null
    if (holder && itemId === holder.water.toolId) return this.fail('水袋は動かせない')
    if (!removeItems(src, itemId, 1)) return this.fail(`${this.itemName(itemId)}がない`)
    const added = addItems(dst, itemId, 1, stackMaxOf(this.content, itemId))
    if (added < 1) {
      addItems(src, itemId, 1, stackMaxOf(this.content, itemId))
      return this.fail('持てない')
    }
    this.log('action', `${this.itemName(itemId)}を${this.bagLabel(from)}から${this.bagLabel(to)}へ移した`)
    return true
  }

  private bag(id: string) {
    if (id === 'player') return this.player.inventory
    if (id === 'companion') return this.companion.inventory
    if (id === 'stash') return this.state.stash
    return null
  }

  private bagLabel(id: string): string {
    if (id === 'player') return this.player.name
    if (id === 'companion') return this.companion.name
    return '荷物'
  }

  setSelectedBuilding(id: string) {
    this.state.selectedBuilding = id
  }

  placeAt(defId: string, gx: number, gz: number, edge: DirName = 'n'): boolean {
    const def = this.content.buildings.get(defId)
    if (!def) return false
    const occupies = pStr(def, 'occupies')
    const replaces = typeof def.params.replaces === 'string' ? def.params.replaces : ''
    let replaced: Entity | null = null
    for (const ent of this.state.entities) {
      if (ent.source !== 'building' || ent.gx !== gx || ent.gz !== gz) continue
      const other = this.content.buildings.get(ent.defId)
      if (!other) continue
      const o = pStr(other, 'occupies')
      if (occupies === 'floor' && o === 'floor') return this.fail('そこには床がある')
      if (occupies === 'cell' && o === 'cell') return this.fail('そのマスはふさがっている')
      if (occupies === 'edge' && o === 'edge' && ent.edge === edge) {
        if (replaces === 'wall' && other.params.encloses === true && typeof other.params.replaces !== 'string') {
          replaced = ent
          continue
        }
        return this.fail('その辺には壁がある')
      }
    }
    if (replaces === 'wall' && !replaced) return this.fail('そこに壁がない')
    const pos = this.buildingPos(gx, gz, occupies === 'edge' ? edge : null)
    const limit = pNum(tuningRec(this.content, 'field'), 'worldClamp')
    if (Math.abs(pos.x) > limit + 1 || Math.abs(pos.z) > limit + 1) return this.fail('マップの外には置けない')
    const costs = stacks(def, 'cost')
    for (const cost of costs) {
      if (countOf(this.player.inventory, cost.id) < cost.n) return this.fail(`${def.name}の材料が足りない`)
    }
    for (const cost of costs) removeItems(this.player.inventory, cost.id, cost.n)
    if (replaced) this.state.entities = this.state.entities.filter((e) => e !== replaced)
    const ent = this.makeEntity({
      uid: `b${this.state.uidSerial++}`,
      defId: def.id,
      source: 'building',
      category: def.category,
      name: def.name,
      pos,
      yaw: 0,
      gx,
      gz,
      edge: occupies === 'edge' ? edge : null,
    })
    this.state.entities.push(ent)
    this.refreshShelter()
    this.log('action', replaced ? `${replaced.name}を${def.name}に置き換えた (${gx},${gz} ${edge})` : `設置 ${def.name} (${gx},${gz}${occupies === 'edge' ? ' ' + edge : ''})`)
    return true
  }

  removalTarget(x: number, z: number): Entity | null {
    const g = this.content.worldMeta.grid
    let best: Entity | null = null
    let bd = g * 0.72
    for (const ent of this.state.entities) {
      if (!this.canDemolish(ent)) continue
      const d = Math.hypot(ent.pos.x - x, ent.pos.z - z)
      if (d < bd) {
        bd = d
        best = ent
      }
    }
    return best
  }

  demolishAt(x: number, z: number): boolean {
    if (!this.state.buildMode || this.state.mode !== 'field') return this.fail('建築モードではない')
    const ent = this.removalTarget(x, z)
    if (!ent) return this.fail('撤去できるものがない')
    if (ent.occupiedBy) {
      const sleeper = this.actorById(ent.occupiedBy)
      if (sleeper?.busy) this.cancelBusy(sleeper, `${sleeper.name}は${ent.name}が撤去されて起きた`)
      ent.occupiedBy = null
    }
    if (ent.category === 'stash') this.emptyStash(ent.pos)
    else this.refundBuilding(ent)
    this.state.entities = this.state.entities.filter((e) => e !== ent)
    this.refreshShelter()
    this.log('action', `撤去 ${ent.name} (${ent.gx ?? '-'},${ent.gz ?? '-'}${ent.edge ? ' ' + ent.edge : ''})`)
    return true
  }

  private canDemolish(ent: Entity): boolean {
    if (ent.source === 'building') return true
    return ent.source === 'object' && ent.category === 'stash'
  }

  private refundBuilding(ent: Entity) {
    const def = this.content.buildings.get(ent.defId)
    if (!def) return
    const rate = pNum(tuningRec(this.content, 'field'), 'demolishRefund')
    for (const cost of stacks(def, 'cost')) {
      const n = Math.floor(cost.n * rate + 1e-9)
      if (n > 0) this.giveOrDrop(cost.id, n, ent.pos, '撤去の返却')
    }
  }

  private emptyStash(pos: Vec3) {
    const others = this.objectsByCategory('stash').filter((e) => Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z) > 0.01)
    if (others.length) {
      this.log('action', '荷物の中身は残った箱に残る')
      return
    }
    const stacks = this.state.stash.map((s) => ({ ...s }))
    this.state.stash = []
    for (const stack of stacks) this.giveOrDrop(stack.id, stack.n, pos, '荷物の取り出し')
  }

  private giveOrDrop(id: string, n: number, pos: Vec3, reason: string) {
    const added = addItems(this.player.inventory, id, n, stackMaxOf(this.content, id))
    if (added > 0) this.log('action', `${reason}: ${this.itemName(id)}x${added}`)
    const left = n - added
    if (left <= 0) return
    this.state.entities.push(this.makeEntity({
      uid: `drop${this.state.uidSerial++}`,
      defId: id,
      source: 'object',
      category: 'drop',
      name: this.itemName(id),
      pos: { x: pos.x, y: 0, z: pos.z },
      charges: left,
      maxCharges: left,
    }))
    this.log('action', `${this.itemName(id)}x${left}は持ちきれず地面に落ちた`)
  }

  isIndoors(pos: Vec3): boolean {
    if (this.state.mode !== 'field') return false
    const cell = cellOf(pos, this.content.worldMeta.grid)
    return this.indoorCells.has(`${cell.gx},${cell.gz}`)
  }

  shelterWord(pos: Vec3): string {
    return this.state.mode === 'field' ? (this.isIndoors(pos) ? '屋内' : '屋外') : 'ダンジョン'
  }

  private refreshShelter() {
    const built = shelterSets(this.content, this.state.entities)
    this.solidEdges = built.solid
    this.indoorCells = built.indoor
  }

  private noteShelter(actor: Actor) {
    const inside = this.isIndoors(actor.pos)
    const prev = this.shelterWas.get(actor.id)
    this.shelterWas.set(actor.id, inside)
    if (prev === undefined || prev === inside) return
    this.log('need', `${actor.name}は${inside ? '屋内' : '屋外'}になった`)
  }

  private slide(x: number, z: number, nx: number, nz: number): Vec3 {
    const g = this.content.worldMeta.grid
    const span = Math.hypot(nx - x, nz - z)
    const steps = Math.max(1, Math.ceil(span / (g * 0.35)))
    let cx = x
    let cz = z
    for (let i = 1; i <= steps; i++) {
      const tx = x + ((nx - x) * i) / steps
      const tz = z + ((nz - z) * i) / steps
      const gx0 = Math.round(cx / g)
      const gz0 = Math.round(cz / g)
      let rx = tx
      let rz = tz
      const gx1 = Math.round(tx / g)
      if (gx1 !== gx0 && this.solidEdges.has(canonicalEdge(gx0, gz0, gx1 > gx0 ? 'e' : 'w'))) rx = cx
      const mid = Math.round(rx / g)
      const gz1 = Math.round(tz / g)
      if (gz1 !== gz0 && this.solidEdges.has(canonicalEdge(mid, gz0, gz1 > gz0 ? 's' : 'n'))) rz = cz
      cx = rx
      cz = rz
    }
    return { x: cx, y: 0, z: cz }
  }

  setNeed(id: string, needId: string, value: number) {
    const actor = this.actorById(id)
    const rec = this.content.needs.get(needId)
    if (!actor || !rec || rec.category !== 'need') return
    const v = clamp(value, pNum(rec, 'min'), pNum(rec, 'max'))
    actor.needs[needId] = v
    this.log('debug', `${actor.name}の${rec.name}を${v.toFixed(0)}にした`)
    if (v >= pNum(rec, 'max') - 1e-6 && rec.params.overflow) applyOverflow(this, actor, rec)
    syncDebuffs(this, actor, 0)
    this.checkCollapse(actor, 'debug')
  }

  setBodyTemp(id: string, value: number) {
    const actor = this.actorById(id)
    if (!actor) return
    actor.bodyTemp = value
    this.log('debug', `${actor.name}の体温を${value.toFixed(1)}にした`)
    syncDebuffs(this, actor, 0)
    this.checkCollapse(actor, 'debug')
  }

  setHour(hour: number) {
    const day = Math.floor(this.state.timeMin / 1440)
    this.state.timeMin = day * 1440 + clamp(hour, 0, 23.99) * 60
    this.log('debug', `時刻を${Math.floor(hour)}時にした`)
  }

  setTimeScale(scale: number) {
    this.state.timeScale = clamp(scale, 0, 120)
  }

  setPaused(paused: boolean) {
    this.state.paused = paused
  }

  forceAmbush() {
    this.state.forceAmbush = true
    this.log('debug', '次のダンジョン休憩は強制奇襲')
  }

  forceDefeat() {
    this.log('debug', '強制敗北')
    this.player.hp = 0
    this.checkCollapse(this.player, 'debug')
  }

  reset(seed?: number) {
    const next = seed ?? this.state.seed
    const epoch = this.state.epoch + 1
    this.rng = new Rng(next)
    this.state = this.makeState(next)
    this.state.epoch = epoch
    this.shelterWas.clear()
    this.refreshShelter()
    this.log('system', '状態をリセットした')
    for (const c of this.companions) decide(this, c)
  }

  reviveDeer() {
    const ent = this.state.entities.find((e) => e.source === 'chara' && e.category === 'animal')
    if (!ent) return
    ent.alive = true
    ent.harvested = false
    ent.hp = ent.maxHp
    ent.pos = { ...ent.home }
    ent.fleeMin = 0
    this.log('debug', `${ent.name}を復活させた`)
  }

  give(actorId: string, itemId: string, n: number) {
    const actor = this.actorById(actorId)
    if (!actor) return
    const added = addItems(actor.inventory, itemId, n, stackMaxOf(this.content, itemId))
    this.log('debug', `${actor.name}に${this.itemName(itemId)}x${added}`)
  }

  teleport(id: string, x: number, z: number, yaw?: number) {
    const actor = this.actorById(id)
    if (actor) {
      actor.pos.x = x
      actor.pos.z = z
      if (yaw != null) actor.yaw = yaw
      return
    }
    const ent = this.findEntity(id)
    if (!ent) return
    ent.pos.x = x
    ent.pos.z = z
  }

  queueRolls(values: number[]) {
    this.rng.queue.push(...values)
  }

  clearRolls() {
    this.rng.queue.length = 0
  }

  count(actorId: string, itemId: string): number {
    if (actorId === 'stash') return countOf(this.state.stash, itemId)
    const actor = this.actorById(actorId)
    return actor ? countOf(actor.inventory, itemId) : 0
  }

  debugGotoStairs() {
    const d = this.state.dungeon
    if (!d) return
    for (let y = 0; y < d.height; y++) {
      for (let x = 0; x < d.width; x++) {
        if (!d.cells[y][x].stairs) continue
        d.x = x
        d.y = y
        d.phase = 'explore'
        if (this.state.combat) settleBattleXp(this, this.state.combat)
        this.state.combat = null
        this.log('debug', `階段へ移動 (${x},${y})`)
        return
      }
    }
  }

  debugForceCombat() {
    if (!this.state.dungeon) return
    this.startCombat()
  }

  debugSetFloor(floor: number) {
    if (this.state.mode !== 'dungeon') return
    this.openFloor(Math.max(1, Math.floor(floor)), 'down')
  }

  canDrink(actor: Actor): boolean {
    for (const [id, ml] of Object.entries(actor.water.contentsMl)) {
      const liq = this.content.consumables.get(id)
      if (!liq || liq.params.drinkable !== true) continue
      if (ml + 1e-9 >= pNum(liq, 'sipMl')) return true
    }
    return false
  }

  buildingsWith(fn: string): Entity[] {
    return this.state.entities.filter((e) => e.source === 'building' && this.functionsOf(e).includes(fn))
  }

  objectsByCategory(cat: string): Entity[] {
    return this.state.entities.filter((e) => e.source === 'object' && e.category === cat)
  }

  findEntity(id: string): Entity | undefined {
    return this.state.entities.find((e) => e.uid === id || e.defId === id)
  }

  actorById(id: string): Actor | undefined {
    return this.state.actors.find((a) => a.id === id || a.charaId === id)
  }

  itemName(id: string): string {
    return this.content.consumables.get(id)?.name ?? this.content.tools.get(id)?.name ?? this.content.weapons.get(id)?.name ?? this.content.armor.get(id)?.name ?? id
  }

  snapshot() {
    const clock = this.clock()
    const packActor = (actor: Actor) => {
      const profile = combatProfile(this, actor, null)
      return {
        id: actor.id,
        name: actor.name,
        category: actor.category,
        hp: round(actor.hp),
        maxHp: actor.maxHp,
        pos: { ...actor.pos },
        needs: mapNum(actor.needs),
        bodyTemp: round(actor.bodyTemp),
        perceivedTemp: round(perceivedTemp(this, actor)),
        debuffs: actor.debuffs.map((d) => ({ id: d.id, name: d.name, remainingMin: d.remainingMin })),
        inventory: actor.inventory.map((s) => ({ ...s })),
        water: { toolId: actor.water.toolId, contentsMl: { ...actor.water.contentsMl } },
        equipment: {
          slots: EQUIP_SLOTS.map((slot) => ({
            id: slot,
            label: SLOT_LABEL[slot],
            item: actor.equipment[slot],
            name: actor.equipment[slot] ? this.itemName(actor.equipment[slot]) : '',
          })),
          attack: profile.attack,
          defense: profile.defense,
          hitBonus: profile.hitBonus,
        },
        stats: derivedStats(this, actor).stats,
        traits: actor.traits.map((id) => ({ id, name: this.content.traits.get(id)?.name ?? id })),
        skills: Object.entries(actor.skills).map(([id, row]) => ({ id, name: this.content.skills.get(id)?.name ?? id, level: row.level, xp: Math.round(row.xp * 10) / 10 })),
        magic: Object.entries(actor.magic).map(([id, row]) => ({ id, name: this.content.magics.get(id)?.name ?? id, level: row.level, xp: Math.round(row.xp * 10) / 10 })),
        aiGoal: actor.aiGoal,
        busy: actor.busy?.label ?? null,
        row: actor.profile.row,
        profile: { ...actor.profile },
        inParty: actor.inParty,
        party: actor.party,
        traumatized: actor.traumatized,
        abducted: actor.abducted,
        trauma: this.traumaView(actor),
        mp: actor.mp,
        maxMp: actor.maxMp,
        moveMul: round(actor.moveMul),
        detectionMul: round(actor.detectionMul),
      }
    }
    const d = this.state.dungeon
    return {
      clock,
      mode: this.state.mode,
      paused: this.state.paused,
      timeScale: this.state.timeScale,
      seed: this.state.seed,
      epoch: this.state.epoch,
      flags: {
        playerAbducted: this.state.flags.playerAbducted,
        traumatized: [this.player, ...this.companions].filter((c) => c.traumatized).map((c) => c.id),
      },
      actors: this.state.actors.map(packActor),
      entities: this.state.entities.map((e) => ({
        uid: e.uid,
        defId: e.defId,
        name: e.name,
        category: e.category,
        source: e.source,
        pos: { ...e.pos },
        hp: e.hp,
        alive: e.alive,
        charges: e.charges,
        maxCharges: e.maxCharges,
        regrowMin: round(e.regrowMin),
        lit: e.lit,
        fuelMin: round(e.fuelMin),
        gx: e.gx,
        gz: e.gz,
        edge: e.edge,
        harvested: e.harvested,
        occupiedBy: e.occupiedBy,
      })),
      stash: this.state.stash.map((s) => ({ ...s })),
      dungeon: d
        ? {
            floorId: d.floorId,
            floor: d.floor,
            tier: d.tier,
            jitter: d.jitter,
            landscapeId: d.landscapeId,
            landscapeName: d.landscapeName,
            eligible: d.eligible,
            locked: d.locked,
            seed: d.seed,
            x: d.x,
            y: d.y,
            dir: DIR_JA[d.dir],
            phase: d.phase,
            rescue: d.rescue ? { ...d.rescue } : null,
            stray: d.stray ? { id: d.stray.id, name: d.stray.name, profile: { ...d.stray.profile } } : null,
            map: dungeonMap(d),
          }
        : null,
      combat: this.state.combat ? { ...this.state.combat } : null,
      build: {
        buildMode: this.state.buildMode,
        buildEdge: this.state.buildEdge,
        selectedBuilding: this.state.selectedBuilding,
        aim: this.state.mode === 'field' ? this.aimCell() : null,
      },
      livestock: this.content.livestock.map((r) => ({ id: r.id, enabled: r.params.enabled, note: r.params.note })),
      brews: brewViews(this),
      tradeExp: this.state.tradeExp,
      settlementLevel: this.state.settlementLevel,
      zone: this.state.zone,
      worldZone: this.state.worldZone,
      facility: this.state.facility,
      candidates: this.state.candidates.map((c) => ({ id: c.id, name: c.name, stats: { ...c.stats }, traits: [...c.traits], skills: [...c.skills], profile: { ...c.profile } })),
      roster: this.companions.map((c) => ({ id: c.id, name: c.name, party: c.party, inDungeon: c.inParty })),
      party: this.companions.filter((c) => c.party).map((c) => ({ id: c.id, name: c.name })),
      partyCap: this.partyCap(),
      rosterCap: this.rosterCap(),
      farm: this.state.farm ? { ...this.state.farm, name: this.content.crops.get(this.state.farm.cropId)?.name ?? '' } : null,
      dataFiles: this.content.files.map((f) => ({ ...f })),
      catalog: catalog(this.content),
      log: this.state.log.map((l) => ({ ...l })),
    }
  }

  private makeState(seed: number): GameState {
    const time = tuningRec(this.content, 'time')
    const actors: Actor[] = []
    const entities: Entity[] = []
    const stash: { id: string; n: number }[] = []
    for (const place of this.content.places) {
      const pos = vecOf(place.params.pos, { x: 0, y: 0, z: 0 })
      const yaw = typeof place.params.yaw === 'number' ? place.params.yaw : 0
      const ref = String(place.params.ref ?? '')
      if (place.category === 'place_chara') {
        const chara = this.content.charas.get(ref)
        if (!chara) continue
        if (chara.category === 'avatar' || chara.category === 'companion') {
          const actor = this.makeActor(chara, pos, yaw)
          if (chara.category === 'companion') {
            this.assignSlot(actor, this.starterSlot())
            actor.party = true
          }
          actors.push(actor)
        }
        else if (chara.category === 'animal') {
          entities.push(this.makeEntity({
            uid: place.id,
            defId: chara.id,
            source: 'chara',
            category: chara.category,
            name: chara.name,
            pos,
            yaw,
            hp: pNum(chara, 'hp'),
            maxHp: pNum(chara, 'hp'),
            alive: true,
            home: { ...pos },
            wanderMin: pNum(chara, 'wanderMin'),
          }))
        }
      } else {
        const obj = this.content.objects.get(ref)
        if (!obj) continue
        const charges = obj.category === 'resource' ? pNum(obj, 'charges') : 0
        entities.push(this.makeEntity({
          uid: place.id,
          defId: obj.id,
          source: 'object',
          category: obj.category,
          name: obj.name,
          pos,
          yaw,
          charges,
          maxCharges: charges,
        }))
        if (obj.category === 'stash') {
          for (const s of stacksOf(obj.params.startingItems)) {
            addItems(stash, s.id, s.n, stackMaxOf(this.content, s.id))
          }
        }
      }
    }
    const firstBuild = this.content.buildings.keys().next().value ?? 'floor'
    return {
      epoch: 1,
      mode: 'field',
      timeMin: (pNum(time, 'startDay') - 1) * 1440 + pNum(time, 'startHour') * 60,
      timeScale: pNum(time, 'defaultTimeScale'),
      paused: false,
      seed,
      actors,
      entities,
      stash,
      dungeon: null,
      combat: null,
      flags: { playerAbducted: false },
      log: [],
      logSeq: 0,
      buildMode: false,
      buildEdge: 'n',
      selectedBuilding: firstBuild,
      forceAmbush: false,
      uidSerial: 1,
      brews: [],
      brewLoiterMin: pNum(tuningRec(this.content, 'brew'), 'loiterIntervalMin'),
      campMenu: false,
      tradeExp: 0,
      settlementLevel: 0,
      zone: 'base',
      worldZone: '',
      baseReturn: null,
      farm: null,
      candidates: [],
      facility: '',
    }
  }

  private makeActor(chara: Rec, pos: Vec3, yaw: number): Actor {
    const needs: Record<string, number> = {}
    for (const rec of needRecords(this.content)) needs[rec.id] = pNum(rec, 'initial')
    const over = chara.params.needs
    if (over && typeof over === 'object') {
      for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
        if (typeof v === 'number' && k in needs) needs[k] = v
      }
    }
    const water = chara.params.water as { tool?: string; contentsMl?: Record<string, number> } | undefined
    const temp0 = typeof chara.params.bodyTemp === 'number' ? chara.params.bodyTemp : pNum(temperatureRec(this.content), 'initial')
    const actor: Actor = {
      id: chara.id,
      charaId: chara.id,
      name: chara.name,
      category: chara.category,
      home: { ...pos },
      pos: { ...pos },
      yaw,
      hp: pNum(chara, 'hp'),
      maxHp: pNum(chara, 'hp'),
      needs,
      bodyTemp: temp0,
      debuffs: [],
      inventory: stacksOf(chara.params.inventory).map((s) => ({ ...s })),
      water: { toolId: water?.tool ?? '', contentsMl: { ...(water?.contentsMl ?? {}) } },
      equipment: readEquipment(chara.params.equipment),
      stats: readStats(chara.params.stats),
      traits: readTraits(chara.params.traits),
      skills: readProgress(chara.params.skills),
      magic: readProgress(chara.params.magic),
      busy: null,
      aiGoal: '',
      aiAction: null,
      aiTargetUid: null,
      aiTargetPos: null,
      inParty: false,
      party: false,
      traumatized: false,
      traumaPoints: 0,
      abducted: false,
      attackCd: 0,
      moveMul: 1,
      detectionMul: 1,
      mp: typeof chara.params.mp === 'number' ? chara.params.mp : 0,
      maxMp: typeof chara.params.mp === 'number' ? chara.params.mp : 0,
      profile: profileForChara(this.content, chara, chara.id),
    }
    applyHpBonus(actor, derivedStats(this, actor).hpBonus)
    return actor
  }

  private makeEntity(partial: Partial<Entity> & Pick<Entity, 'uid' | 'defId' | 'source' | 'category' | 'name' | 'pos'>): Entity {
    return {
      yaw: 0,
      gx: null,
      gz: null,
      edge: null,
      charges: 0,
      maxCharges: 0,
      regrowMin: 0,
      hp: 0,
      maxHp: 0,
      alive: true,
      harvested: false,
      home: { ...partial.pos },
      wanderDir: 0,
      wanderMin: 1,
      fleeMin: 0,
      fuelMin: 0,
      lit: false,
      occupiedBy: null,
      brewRecipe: null,
      ...partial,
    }
  }

  private tickEntities(dmins: number) {
    const limit = pNum(tuningRec(this.content, 'field'), 'worldClamp')
    for (const ent of this.state.entities) {
      if (ent.source === 'chara' && ent.category === 'animal' && ent.alive) this.tickAnimal(ent, dmins, limit)
      if (ent.source === 'object' && ent.category === 'resource' && ent.charges <= 0 && ent.regrowMin > 0) {
        ent.regrowMin -= dmins
        if (ent.regrowMin <= 0) {
          ent.charges = ent.maxCharges
          ent.regrowMin = 0
          this.log('action', `${ent.name}が回復した`)
        }
      }
      if (ent.lit) {
        ent.fuelMin -= dmins
        if (ent.fuelMin <= 0) {
          ent.fuelMin = 0
          ent.lit = false
          this.log('action', `${ent.name}の火が消えた`)
        }
      }
    }
  }

  private tickAnimal(ent: Entity, dmins: number, limit: number) {
    const def = this.content.charas.get(ent.defId)
    if (!def) return
    if (ent.fleeMin > 0) {
      ent.fleeMin -= dmins
      const dx = ent.pos.x - this.player.pos.x
      const dz = ent.pos.z - this.player.pos.z
      const len = Math.hypot(dx, dz) || 1
      const step = pNum(def, 'fleeSpeed') * dmins
      ent.pos.x += (dx / len) * step
      ent.pos.z += (dz / len) * step
    } else {
      ent.wanderMin -= dmins
      if (ent.wanderMin <= 0) {
        ent.wanderDir = this.rng.next() * Math.PI * 2
        const span = Math.max(0, pNum(def, 'wanderMax') - pNum(def, 'wanderMin'))
        ent.wanderMin = pNum(def, 'wanderMin') + this.rng.next() * span
      }
      ent.pos.x += Math.sin(ent.wanderDir) * pNum(def, 'speed') * dmins
      ent.pos.z += Math.cos(ent.wanderDir) * pNum(def, 'speed') * dmins
      const d = dist(ent.pos, ent.home)
      const rad = pNum(def, 'wanderRadius')
      if (d > rad) {
        ent.pos.x = ent.home.x + ((ent.pos.x - ent.home.x) / d) * rad
        ent.pos.z = ent.home.z + ((ent.pos.z - ent.home.z) / d) * rad
      }
    }
    ent.pos.x = clamp(ent.pos.x, -limit, limit)
    ent.pos.z = clamp(ent.pos.z, -limit, limit)
  }

  private tickNpcMove(dmins: number) {
    for (const actor of this.companions) {
      if (actor.abducted || actor.busy) continue
      if (this.state.mode === 'dungeon' && actor.inParty) continue
      const target = this.aiPoint(actor)
      if (!target) continue
      const d = dist(actor.pos, target)
      let stop = this.arriveDistance()
      if (!actor.aiAction && actor.aiTargetUid === this.player.id) {
        const ai = pObj(this.content.charas.get(actor.charaId)!, 'aiParams')
        if (typeof ai.followDistance === 'number') stop = ai.followDistance
      }
      if (d > stop) {
        let budget = pNum(this.content.charas.get(actor.charaId)!, 'speed') * dmins
        const limit = pNum(tuningRec(this.content, 'field'), 'worldClamp')
        for (let guard = 0; guard < 8 && budget > 0.02 && dist(actor.pos, target) > stop; guard++) {
          const aim = this.waypoint(actor.pos, target)
          const dAim = dist(actor.pos, aim)
          if (dAim < 0.04) break
          const step = Math.min(dAim, budget)
          const nx = actor.pos.x + ((aim.x - actor.pos.x) / dAim) * step
          const nz = actor.pos.z + ((aim.z - actor.pos.z) / dAim) * step
          const before = { x: actor.pos.x, z: actor.pos.z }
          const next = this.slide(before.x, before.z, clamp(nx, -limit, limit), clamp(nz, -limit, limit))
          const moved = Math.hypot(next.x - before.x, next.z - before.z)
          if (moved < 0.01) break
          actor.yaw = Math.atan2(aim.x - before.x, aim.z - before.z)
          actor.pos.x = next.x
          actor.pos.z = next.z
          budget -= moved
        }
      } else if (actor.aiAction) {
        const action = actor.aiAction
        actor.aiAction = null
        this.performAs(actor, action)
      }
    }
  }

  private aiPoint(actor: Actor): Vec3 | null {
    if (actor.aiTargetPos) return actor.aiTargetPos
    if (!actor.aiTargetUid) return null
    if (actor.aiTargetUid === this.player.id) return this.player.pos
    return this.findEntity(actor.aiTargetUid)?.pos ?? null
  }

  nearestIndoor(from: Vec3): Vec3 | null {
    const g = this.content.worldMeta.grid
    let best: Vec3 | null = null
    let bd = Infinity
    for (const key of this.indoorCells) {
      const [gx, gz] = key.split(',').map(Number)
      const pos = { x: gx * g, y: 0, z: gz * g }
      const d = dist(from, pos)
      if (d < bd) {
        bd = d
        best = pos
      }
    }
    return best
  }

  private waypoint(from: Vec3, to: Vec3): Vec3 {
    const path = this.route(from, to)
    if (path.length > 1 && dist(from, path[0]) < 0.35) return path[1]
    return path[0] ?? to
  }

  private route(from: Vec3, to: Vec3): Vec3[] {
    const g = this.content.worldMeta.grid
    const start = cellOf(from, g)
    const goal = cellOf(to, g)
    const key = (x: number, z: number) => `${x},${z}`
    if (start.gx === goal.gx && start.gz === goal.gz) return [to]
    const prev = new Map<string, string | null>([[key(start.gx, start.gz), null]])
    const queue: [number, number][] = [[start.gx, start.gz]]
    const dirs: [number, number, DirName][] = [[0, -1, 'n'], [0, 1, 's'], [1, 0, 'e'], [-1, 0, 'w']]
    let found = false
    while (queue.length) {
      const [x, z] = queue.shift()!
      if (x === goal.gx && z === goal.gz) {
        found = true
        break
      }
      for (const [dx, dz, edge] of dirs) {
        if (this.solidEdges.has(canonicalEdge(x, z, edge))) continue
        const nx = x + dx
        const nz = z + dz
        if (Math.abs(nx) > 24 || Math.abs(nz) > 24) continue
        const nextKey = key(nx, nz)
        if (prev.has(nextKey)) continue
        prev.set(nextKey, key(x, z))
        queue.push([nx, nz])
      }
    }
    if (!found) return [to]
    const cells: [number, number][] = []
    let cur: string | null = key(goal.gx, goal.gz)
    const startKey = key(start.gx, start.gz)
    while (cur && cur !== startKey) {
      const [x, z] = cur.split(',').map(Number)
      cells.push([x, z])
      cur = prev.get(cur) ?? null
    }
    cells.reverse()
    const points = cells.map(([x, z]) => ({ x: x * g, y: 0, z: z * g }))
    if (points.length) points[points.length - 1] = { ...to }
    return points.length ? points : [to]
  }

  checkCollapse(actor: Actor, via: string) {
    if (this.collapseLock) return
    const reason = collapseReason(this, actor)
    if (!reason) return
    if (actor.category === 'avatar') this.defeatPlayer(`${via}:${reason}`)
    else if (actor.inParty && this.state.mode === 'dungeon') {
      actor.hp = 0
      if (this.state.combat) this.log('combat', `${actor.name}は倒れた`)
      else this.downedOutcome(actor, `${via}:${reason}`)
    } else this.trauma(actor, `${via}:${reason}`)
  }

  private defeatPlayer(reason: string) {
    if (this.collapseLock) return
    if (this.player.traumatized && this.player.hp > 0) return
    this.collapseLock = true
    const party = this.companions.filter((c) => c.inParty && !c.abducted)
    this.state.flags.playerAbducted = false
    this.player.traumatized = true
    this.player.traumaPoints = pNum(tuningRec(this.content, 'trauma'), 'pointsOnAcquire')
    this.player.busy = null
    this.leaveDungeon(false)
    this.restoreVitals(this.player)
    this.player.pos = { ...this.player.home }
    this.player.yaw = 0
    this.log('transition', `敗北（${reason}）: ${this.player.name}はトラウマを負った`)
    for (const c of party) this.rollAbductOnLoss(c)
    this.collapseLock = false
  }

  private abductionTune() {
    return tuningRec(this.content, 'abduction')
  }

  private rollAbductOnLoss(actor: Actor) {
    const chara = this.content.charas.get(actor.charaId)
    const male = chara?.params.sex === 'male'
    const chance = pNum(this.abductionTune(), male ? 'maleOnPlayerLoss' : 'femaleOnPlayerLoss')
    const roll = this.rng.nextRoll()
    this.log('combat', `${actor.name}（${male ? '男' : '女'}）拉致判定 ${roll.toFixed(2)} / ${chance.toFixed(2)}`)
    if (roll < chance) this.abductCompanion(actor, '同行中の敗北')
    else {
      actor.inParty = false
      if (actor.hp <= 0) actor.hp = 1
      this.log('transition', `${actor.name}は連れ去られなかった`)
    }
  }

  private downedOutcome(actor: Actor, reason: string) {
    if (actor.abducted || actor.hp > 0) return
    const chance = pNum(this.abductionTune(), 'traumaIfDowned')
    const roll = this.rng.nextRoll()
    this.log('combat', `${actor.name}のトラウマ判定 ${roll.toFixed(2)} / ${chance.toFixed(2)}（${reason}）`)
    if (roll < chance) this.trauma(actor, reason)
    else {
      actor.hp = 1
      this.log('combat', `${actor.name}は持ちこたえた`)
    }
  }

  private abductCompanion(actor: Actor, reason: string) {
    if (actor.abducted) return
    actor.abducted = true
    actor.traumatized = false
    actor.inParty = false
    actor.busy = null
    actor.aiAction = null
    actor.aiTargetUid = null
    actor.aiTargetPos = null
    const ratio = pNum(this.abductionTune(), 'captiveHpRatio')
    actor.hp = Math.max(1, Math.round(actor.maxHp * ratio * 10) / 10)
    this.log('transition', `${actor.name}は連れ去られ、フィールドから消えた（${reason}） HP${actor.hp}`)
  }

  private trauma(actor: Actor, reason: string) {
    if (actor.traumatized && actor.hp > 0) {
      actor.inParty = false
      return
    }
    actor.traumatized = true
    actor.traumaPoints = pNum(tuningRec(this.content, 'trauma'), 'pointsOnAcquire')
    actor.inParty = false
    actor.busy = null
    actor.aiAction = null
    this.restoreVitals(actor)
    actor.pos = { ...actor.home }
    this.log('transition', `${actor.name}はトラウマを負い、拠点に留まる（${reason}）`)
  }

  private stabilize(actor: Actor) {
    const pen = tuningRec(this.content, 'penalty')
    const floor = pNum(pen, 'reviveNeedFloor')
    if ((actor.needs.hunger ?? 0) < floor) actor.needs.hunger = floor
    if ((actor.needs.thirst ?? 0) < floor) actor.needs.thirst = floor
    const urge = pNum(pen, 'reviveUrgeMax')
    if ((actor.needs.bladder ?? 0) > urge) actor.needs.bladder = urge
    if ((actor.needs.bowels ?? 0) > urge) actor.needs.bowels = urge
    const bt = pNum(pen, 'reviveBodyTemp')
    if (actor.bodyTemp < bt) actor.bodyTemp = bt
    syncDebuffs(this, actor, 0)
  }

  private restoreVitals(actor: Actor) {
    const pen = tuningRec(this.content, 'penalty')
    actor.hp = Math.max(1, actor.maxHp * pNum(pen, 'reviveHpRatio'))
    const floor = pNum(pen, 'reviveNeedFloor')
    if ((actor.needs.hunger ?? 0) < floor) actor.needs.hunger = floor
    if ((actor.needs.thirst ?? 0) < floor) actor.needs.thirst = floor
    const fat = pNum(pen, 'reviveFatigueMax')
    if ((actor.needs.fatigue ?? 0) > fat) actor.needs.fatigue = fat
    const urge = pNum(pen, 'reviveUrgeMax')
    if ((actor.needs.bladder ?? 0) > urge) actor.needs.bladder = urge
    if ((actor.needs.bowels ?? 0) > urge) actor.needs.bowels = urge
    const bt = pNum(pen, 'reviveBodyTemp')
    if (actor.bodyTemp < bt) actor.bodyTemp = bt
    syncDebuffs(this, actor, 0)
  }

  leaveDungeon(placeParty: boolean) {
    const was = this.state.mode === 'dungeon'
    const cave = this.state.entities.find((e) => e.category === 'cave')
    this.state.mode = 'field'
    if (this.state.combat) settleBattleXp(this, this.state.combat)
    this.state.combat = null
    this.state.dungeon = null
    if (was && cave) this.player.pos = { x: cave.pos.x + 1.6, y: 0, z: cave.pos.z }
    for (const c of this.companions) {
      if (placeParty && c.inParty) c.pos = { x: this.player.pos.x + 0.8, y: 0, z: this.player.pos.z + 0.4 }
      c.inParty = false
    }
    if (was) this.log('transition', 'モード切替 ダンジョン → フィールド')
  }

  private beginGather(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    const def = ent ? this.content.objects.get(ent.defId) : undefined
    if (!ent || !def || def.params.interact !== 'gather') return
    if (ent.charges <= 0) return this.fail(`${ent.name}はまだ回復していない`)
    if (!this.near(actor, ent.pos)) return this.fail(`${ent.name}から遠い`)
    this.startBusy(actor, pNum(def, 'gatherMinutes'), def.name, 'gather', { uid: ent.uid })
  }

  private finishGather(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    const def = ent ? this.content.objects.get(ent.defId) : undefined
    if (!ent || !def || ent.charges <= 0) return this.fail('もう採れない')
    for (const y of stacks(def, 'yield')) {
      const added = addItems(actor.inventory, y.id, y.n, stackMaxOf(this.content, y.id))
      this.log('action', `${actor.name}は${def.name}から${this.itemName(y.id)}x${added}`)
      if (added < y.n) this.log('action', `${this.itemName(y.id)}が持ちきれない`)
    }
    ent.charges -= 1
    if (ent.charges <= 0) {
      ent.regrowMin = pNum(def, 'regrowMinutes')
      this.log('action', `${def.name}を採り尽くした`)
    }
  }

  private harvest(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    const def = ent ? this.content.charas.get(ent.defId) : undefined
    if (!ent || !def || ent.alive || ent.harvested) return
    if (!this.near(actor, ent.pos)) return this.fail(`${ent.name}から遠い`)
    for (const y of stacks(def, 'drops')) {
      const added = addItems(actor.inventory, y.id, y.n, stackMaxOf(this.content, y.id))
      this.log('action', `${actor.name}は${def.name}を解体し${this.itemName(y.id)}x${added}`)
    }
    ent.harvested = true
  }

  private attackAnimal(actor: Actor, uid: string) {
    if (actor.category !== 'avatar') return
    const ent = this.findEntity(uid)
    const def = ent ? this.content.charas.get(ent.defId) : undefined
    const weapon = this.content.weapons.get(actor.equipment.weapon)
    if (!ent || !def || !weapon || !ent.alive || def.params.huntable !== true) return
    if (actor.attackCd > 0) return this.fail('まだ振りかぶれない')
    if (dist(actor.pos, ent.pos) > pNum(weapon, 'range')) return this.fail(`${ent.name}に届かない`)
    const profile = combatProfile(this, actor, null)
    const result = strike(this, {
      name: actor.name,
      attack: profile.attack,
      hitBonus: profile.hitBonus,
      via: profile.via,
    }, { name: def.name, defense: pNum(def, 'defense') })
    actor.attackCd = pNum(weapon, 'cooldownSec')
    ent.hp -= result.damage
    ent.fleeMin = pNum(def, 'fleeMinutes')
    if (ent.hp <= 0) {
      ent.hp = 0
      ent.alive = false
      this.log('combat', `${def.name}を倒した`)
    }
  }

  private collect(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    const def = ent ? this.content.objects.get(ent.defId) : undefined
    const tool = this.content.tools.get(actor.water.toolId)
    if (!ent || !def || !tool || def.params.interact !== 'water') return
    if (dist(actor.pos, ent.pos) > this.waterRange()) return this.fail('水辺から遠い')
    const liquidId = pStr(def, 'liquid')
    if (!strList(tool, 'accepts').includes(liquidId)) return this.fail('この容器には汲めない')
    const room = pNum(tool, 'capacityMl') - waterTotal(actor.water.contentsMl)
    if (room <= 0) return this.fail('水袋が一杯だ')
    const add = Math.min(room, pNum(tool, 'collectMl'))
    actor.water.contentsMl[liquidId] = (actor.water.contentsMl[liquidId] ?? 0) + add
    this.log('action', `${actor.name}は${this.itemName(liquidId)}を${add}ml汲んだ（残容量${Math.floor(room - add)}ml）`)
  }

  private fuel(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    const def = ent ? this.content.buildings.get(ent.defId) : undefined
    if (!ent || !def || !this.functionsOf(ent).includes('heat')) return
    if (!this.near(actor, ent.pos)) return this.fail(`${ent.name}から遠い`)
    const item = pStr(def, 'fuelItem')
    const source = this.takeFuel(actor, item)
    if (!source) return this.fail(`${this.itemName(item)}がない`)
    ent.fuelMin += pNum(def, 'fuelMinutesPerItem')
    const was = ent.lit
    ent.lit = true
    const name = this.itemName(item)
    this.log('action', was ? `${actor.name}は${source}の${name}を${ent.name}にくべた` : `${actor.name}は${source}の${name}で${ent.name}に火をつけた`)
  }

  hasFuel(actor: Actor, itemId: string): boolean {
    if (!itemId) return false
    if (countOf(actor.inventory, itemId) > 0) return true
    if (actor.category !== 'companion') return false
    for (const other of [this.player, ...this.companions]) {
      if (other.id === actor.id || other.abducted) continue
      if (countOf(other.inventory, itemId) > 0) return true
    }
    return this.state.stash.some((s) => s.id === itemId && s.n > 0)
  }

  private takeFuel(actor: Actor, itemId: string): string | null {
    if (removeItems(actor.inventory, itemId, 1)) return `${actor.name}の所持`
    if (actor.category !== 'companion') return null
    for (const other of [this.player, ...this.companions]) {
      if (other.id === actor.id || other.abducted) continue
      if (removeItems(other.inventory, itemId, 1)) return `${other.name}の荷物`
    }
    if (removeItems(this.state.stash, itemId, 1)) return '拠点の保管'
    return null
  }

  private beginCraft(actor: Actor, recipeId: string, uid: string) {
    const recipe = this.content.recipes.get(recipeId)
    const station = this.findEntity(uid)
    if (!recipe || !station) return
    if (!this.functionsOf(station).includes(String(recipe.params.stationFunction))) return this.fail('この設備ではできない')
    if (!this.near(actor, station.pos)) return this.fail(`${station.name}から遠い`)
    if (recipe.params.requireLit === true && !station.lit) return this.fail('火がついていない')
    const need = recipe.params.requiresSkill as { id?: string; level?: number } | undefined
    if (need && typeof need.id === 'string' && typeof need.level === 'number') {
      const have = actor.skills[need.id]?.level ?? 1
      if (have < need.level) return this.fail(`${this.content.skills.get(need.id)?.name ?? need.id}がレベル${need.level}未満`)
    }
    const needTier = recipe.params.requiresFacilityTier
    const stationTier = typeof this.content.buildings.get(station.defId)?.params.tier === 'number'
      ? Number(this.content.buildings.get(station.defId)?.params.tier)
      : 1
    if (typeof needTier === 'number' && stationTier < needTier) return this.fail(`設備の等級が${needTier}未満`)
    if (recipe.category === 'cook' || recipe.category === 'craft') {
      for (const s of stacks(recipe, 'input')) {
        if (countOf(actor.inventory, s.id) < s.n) return this.fail(`${recipe.name}の材料が足りない`)
      }
    } else {
      const from = (recipe.params.liquid as { from?: string } | undefined)?.from ?? ''
      if ((actor.water.contentsMl[from] ?? 0) <= 0) return this.fail(`${this.itemName(from)}がない`)
    }
    this.startBusy(actor, pNum(recipe, 'minutes'), recipe.name, 'craft', { recipeId, uid })
  }

  private finishCraft(actor: Actor, recipeId: string, uid: string) {
    const recipe = this.content.recipes.get(recipeId)
    const station = this.findEntity(uid)
    if (!recipe || !station) return
    if (recipe.params.requireLit === true && !station.lit) return this.fail(`${recipe.name}は火が消えて失敗した`)
    if (recipe.category === 'cook' || recipe.category === 'craft') {
      for (const s of stacks(recipe, 'input')) {
        if (countOf(actor.inventory, s.id) < s.n) return this.fail(`${recipe.name}の材料が足りない`)
      }
      for (const s of stacks(recipe, 'input')) removeItems(actor.inventory, s.id, s.n)
      for (const s of stacks(recipe, 'output')) {
        const added = addItems(actor.inventory, s.id, s.n, stackMaxOf(this.content, s.id))
        this.log('action', `${actor.name}は${recipe.name}で${this.itemName(s.id)}x${added}`)
      }
      grantCraftXp(this, actor)
      return
    }
    const liquid = recipe.params.liquid as { from: string; to: string; all?: boolean }
    const have = actor.water.contentsMl[liquid.from] ?? 0
    if (have <= 0) return this.fail(`${this.itemName(liquid.from)}がない`)
    const move = liquid.all === false ? Math.min(have, 200) : have
    actor.water.contentsMl[liquid.from] = have - move
    actor.water.contentsMl[liquid.to] = (actor.water.contentsMl[liquid.to] ?? 0) + move
    this.log('action', `${actor.name}は${recipe.name}（${move}mlを${this.itemName(liquid.to)}に）`)
  }

  private eat(actor: Actor, itemId: string) {
    const rec = this.content.consumables.get(itemId)
    if (!rec || rec.category !== 'food') return this.fail('それは食べられない')
    if (!removeItems(actor.inventory, itemId, 1)) return this.fail(`${rec.name}を持っていない`)
    applyUse(this, actor, pObj(rec, 'use'), rec.name)
    healTraumaItem(this, actor, rec)
    this.log('action', rec.id === 'berry_wine' ? `${actor.name}は${rec.name}を飲んだ` : `${actor.name}は${rec.name}を食べた`)
  }

  private drink(actor: Actor) {
    for (const [id, ml] of Object.entries(actor.water.contentsMl)) {
      const liq = this.content.consumables.get(id)
      if (!liq || liq.params.drinkable !== true) continue
      const sip = pNum(liq, 'sipMl')
      if (ml + 1e-9 < sip) continue
      actor.water.contentsMl[id] = ml - sip
      applyUse(this, actor, pObj(liq, 'use'), liq.name)
      healTraumaItem(this, actor, liq)
      this.log('action', `${actor.name}は${liq.name}を${sip}ml飲んだ`)
      return
    }
    const dirty = Object.entries(actor.water.contentsMl).some(([id, ml]) => ml > 0 && this.content.consumables.get(id)?.params.drinkable === false)
    this.fail(dirty ? '生水は飲めない。沸かす必要がある' : '飲める水がない')
  }

  private beginCare(actor: Actor, category: string, mode: string, stationUid?: string) {
    const care = findCare(this.content, category, mode)
    if (!care) return this.fail(`ケアがない ${category}/${mode}`)
    if (this.state.mode === 'dungeon' && category === 'sleep') return this.fail('ダンジョンの休息は「休憩」。奇襲の危険がある')
    if (category === 'relief') {
      const blocked = this.reliefBlocked(actor, mode)
      if (blocked) return this.fail(blocked)
    }
    if (care.params.requires === 'water' && !this.objectsByCategory('water').some((e) => dist(actor.pos, e.pos) <= this.waterRange())) {
      return this.fail(`${care.name}には水辺が必要`)
    }
    let station: Entity | undefined
    if (typeof care.params.requiresBuildingFunction === 'string') {
      station = stationUid ? this.findEntity(stationUid) : undefined
      if (!station || !this.functionsOf(station).includes(String(care.params.requiresBuildingFunction))) return this.fail(`${care.name}の設備がない`)
      if (!this.near(actor, station.pos)) return this.fail(`${station.name}から遠い`)
      if (station.occupiedBy && station.occupiedBy !== actor.id) return this.fail(`${station.name}は使用中`)
      station.occupiedBy = actor.id
    }
    let mins: number
    if (mode === 'idle') {
      const rate = Math.abs(typeof care.params.fatiguePerHour === 'number' ? care.params.fatiguePerHour : 40) || 40
      mins = Math.max(1, ((actor.needs.fatigue ?? 0) / rate) * 60)
    } else if (mode === 'rest' || mode === 'ground') {
      const tune = tuningRec(this.content, 'trauma')
      const rate = Math.max(0.01, pNum(tune, mode === 'rest' ? 'bedPerHour' : 'groundPerHour'))
      mins = Math.max(1, ((actor.traumaPoints || 0) / rate) * 60)
    } else if (typeof care.params.untilHour === 'number') mins = minutesUntil(this.state.timeMin, care.params.untilHour)
    else mins = pNum(care, 'minutes')
    const payload: Record<string, string> = { category, mode, stationUid: station?.uid ?? '' }
    if (mode === 'bed') payload.goalMin = String(mins)
    this.startBusy(actor, mins, care.name, 'care', payload)
  }

  private enterCave(actor: Actor) {
    if (actor.category !== 'avatar') return
    const cave = this.objectsByCategory('cave').find((e) => this.near(actor, e.pos))
    if (!cave) return this.fail('洞窟が遠い')
    this.state.mode = 'dungeon'
    this.openFloor(1, 'down')
    this.log('transition', `モード切替 フィールド → ダンジョン（${this.floorRec().name} / seed ${this.state.seed}）`)
    for (const c of this.companions) {
      const ch = this.content.charas.get(c.charaId)
      if (c.abducted) {
        c.inParty = false
        this.log('ai', `${c.name}は連れ去られたまま戻らない`)
      } else if (!c.party) {
        c.inParty = false
        this.log('ai', `${c.name}は待機なので拠点に残る`)
      } else if (!ch || c.traumatized || ch.params.joinExpedition === false) {
        c.inParty = false
        this.log('ai', `${c.name}は拠点に残る`)
      } else {
        c.inParty = true
        this.log('ai', `${c.name}が同行する`)
      }
    }
  }

  private pickup(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    if (!ent || ent.category !== 'drop' || ent.charges <= 0) return
    if (!this.near(actor, ent.pos)) return this.fail(`${ent.name}から遠い`)
    const added = addItems(actor.inventory, ent.defId, ent.charges, stackMaxOf(this.content, ent.defId))
    ent.charges -= added
    if (added > 0) this.log('action', `${actor.name}は${ent.name}x${added}を拾った`)
    if (ent.charges <= 0) this.state.entities = this.state.entities.filter((e) => e !== ent)
    else this.log('action', `${ent.name}はまだ地面にある`)
  }

  private stashMove(actor: Actor, itemId: string, dir: 'put' | 'take') {
    if (!this.objectsByCategory('stash').some((e) => this.near(actor, e.pos))) return this.fail('荷物が遠い')
    if (dir === 'put' && itemId === actor.water.toolId) return this.fail('水袋は預けられない')
    const from = dir === 'put' ? actor.inventory : this.state.stash
    const to = dir === 'put' ? this.state.stash : actor.inventory
    if (!removeItems(from, itemId, 1)) return this.fail(`${this.itemName(itemId)}がない`)
    addItems(to, itemId, 1, stackMaxOf(this.content, itemId))
    this.log('action', dir === 'put' ? `${this.itemName(itemId)}を預けた` : `${this.itemName(itemId)}を取り出した`)
  }

  private dungeonCommand(id: string, parts: string[]) {
    const d = this.state.dungeon
    if (this.state.mode !== 'dungeon' || !d) return this.fail('ダンジョンにいない')
    if (id === 'dungeon_forward') this.dungeonMove(true)
    else if (id === 'dungeon_back') this.dungeonMove(false)
    else if (id === 'dungeon_left') this.dungeonTurn(-1)
    else if (id === 'dungeon_right') this.dungeonTurn(1)
    else if (id === 'dungeon_camp') this.dungeonCamp()
    else if (id === 'dungeon_down') this.dungeonDown()
    else if (id === 'dungeon_up') this.dungeonUp()
    else if (id === 'dungeon_escape' || id === 'combat_item:escape') this.escapeDungeon(this.player)
    else if (id === 'combat_fight') {
      if (!this.state.combat) return this.fail('戦闘していない')
      this.playerStrike()
      this.afterPlayerCombatAction(true)
    } else if (id === 'combat_defend') {
      if (!this.state.combat) return this.fail('戦闘していない')
      this.state.combat.defending = true
      this.log('combat', `${this.player.name}は防御態勢`)
      this.afterPlayerCombatAction(true)
    } else if (id === 'combat_flee') this.dungeonFlee()
    else if (parts[0] === 'combat_cast') this.castSpell(parts[1] ?? 'ember')
    else if (parts[0] === 'combat_item' && parts[1] === 'eat') {
      this.eat(this.player, parts[2] ?? '')
      if (this.state.combat) this.afterPlayerCombatAction(true)
    } else if (parts[0] === 'combat_item' && parts[1] === 'drink') {
      this.drink(this.player)
      if (this.state.combat) this.afterPlayerCombatAction(true)
    } else this.fail(`未知のダンジョン操作 ${id}`)
  }

  private dungeonActions(): Action[] {
    const d = this.state.dungeon
    if (!d) return []
    const actions: Action[] = []
    if (this.state.combat) {
      actions.push({ id: 'combat_fight', label: '戦う:武器', enabled: true, primary: true })
      const caster = this.companions.find((c) => c.inParty && (c.magic.ember || this.content.charas.get(c.charaId)?.params.magic))
      if (caster && caster.mp > 0) actions.push({ id: 'combat_cast:ember', label: '戦う:魔法 火種', enabled: true })
      actions.push({ id: 'combat_defend', label: '防御', enabled: true })
      actions.push({ id: 'combat_flee', label: '逃げる', enabled: true })
    } else {
      actions.push({ id: 'dungeon_forward', label: '前進', enabled: true, primary: true })
      actions.push({ id: 'dungeon_left', label: '左を向く', enabled: true })
      actions.push({ id: 'dungeon_right', label: '右を向く', enabled: true })
      actions.push({ id: 'dungeon_back', label: '後退', enabled: true })
      actions.push({ id: 'dungeon_camp', label: '休憩（奇襲あり）', enabled: true })
      if (d.stray) {
        const reward = this.itemName(String(tuningRec(this.content, 'party').params.rescueRewardId ?? 'coin'))
        const n = pNum(tuningRec(this.content, 'party'), 'rescueRewardN')
        actions.push({ id: 'stray_reward', label: `報酬を受け取る（${reward}x${n}）`, enabled: true })
        const full = this.companions.length >= this.rosterCap()
        actions.push({ id: 'stray_join', label: full ? '仲間にする（名簿が一杯）' : `${d.stray.name}を仲間にする`, enabled: !full })
      }
      if (this.state.campMenu) {
        for (const camp of this.content.camps.values()) actions.push({ id: `camp_build:${camp.id}`, label: `キャンプ:${camp.name}`, enabled: true })
      }
      if (d.cells[d.y][d.x].start) actions.push({ id: 'dungeon_up', label: d.floor <= 1 ? '上の階段（地上）' : '上の階段', enabled: true })
      if (d.cells[d.y][d.x].stairs) actions.push({ id: 'dungeon_down', label: '下の階段', enabled: true })
    }
    for (const stack of this.player.inventory) {
      const rec = this.content.consumables.get(stack.id)
      if (rec?.category === 'food') {
        const id = this.state.combat ? `combat_item:eat:${stack.id}` : `eat:${stack.id}`
        actions.push({ id, label: `${rec.name}を食べる`, enabled: true })
      }
    }
    if (this.canDrink(this.player)) {
      actions.push({ id: this.state.combat ? 'combat_item:drink' : 'drink', label: '清水を飲む', enabled: true })
    }
    actions.push({ id: 'care:relief:open', label: this.careName('relief', 'open'), enabled: true })
    if (this.count('player', this.escapeItem()?.id ?? '') > 0) {
      actions.push({ id: 'dungeon_escape', label: this.escapeItem()?.name ?? '脱出', enabled: true })
    }
    return actions
  }

  private dungeonMove(forward: boolean) {
    const d = this.state.dungeon
    if (!d || this.state.combat) return this.fail('今は移動できない')
    const facing = DIRS[d.dir]
    const dir = forward ? facing : OPP[facing]
    if (!d.cells[d.y][d.x].open[dir]) return this.fail('壁だ')
    d.prevX = d.x
    d.prevY = d.y
    d.x += DX[dir]
    d.y += DY[dir]
    this.log('action', `移動 (${d.x},${d.y}) ${DIR_JA[DIRS.indexOf(dir)]}`)
    this.checkEncounter()
  }

  private dungeonTurn(delta: number) {
    const d = this.state.dungeon
    if (!d || this.state.combat) return this.fail('今は向けない')
    d.dir = (d.dir + delta + 4) % 4
    this.log('action', `向き ${DIR_JA[d.dir]}`)
  }

  private checkEncounter() {
    const d = this.state.dungeon
    if (!d) return
    const cell = d.cells[d.y][d.x]
    if (cell.rescue && d.rescue && !d.rescue.done) {
      this.startRescueCombat()
      return
    }
    if (cell.checked || cell.start || cell.stairs) return
    cell.checked = true
    const det = this.partyDetection()
    const floor = this.floorRec()
    const chance = pNum(floor, 'encounterChance') * det
    const roll = this.rng.nextRoll()
    this.log('combat', `検知ロール ${roll.toFixed(2)} / 閾値 ${chance.toFixed(2)} 倍率x${det.toFixed(2)}`)
    if (roll < chance) {
      this.startCombat()
      return
    }
    if (d.stray) return
    const strayChance = pNum(tuningRec(this.content, 'party'), 'strayChance')
    const strayRng = new Rng(mixSeed(this.state.seed, d.floor * 1000 + d.y * 40 + d.x, 11))
    const strayRoll = strayRng.next()
    this.log('action', `遭難者ロール ${strayRoll.toFixed(2)} / 閾値 ${strayChance.toFixed(2)}`)
    if (strayRoll < strayChance) this.offerStray(strayRng)
  }

  private partyDetection(): number {
    let m = this.player.detectionMul
    for (const c of this.companions) if (c.inParty) m = Math.max(m, c.detectionMul)
    return m
  }

  private startCombat() {
    const d = this.state.dungeon
    if (!d || this.state.combat) return
    const enemy = pickFrom(this.rng.nextRoll(), d.eligible)
    if (!enemy) {
      this.log('combat', `${d.landscapeName}のティア${d.tier}には出現候補がいない`)
      return
    }
    this.state.combat = {
      enemyId: enemy.id,
      enemyName: enemy.name,
      enemyHp: enemy.hp,
      enemyMax: enemy.hp,
      enemyAttack: enemy.attack,
      enemyDefense: enemy.defense,
      enemyHitBonus: enemy.hitBonus,
      enemyImage: enemy.image,
      attackMul: enemy.attackMul,
      skillName: enemy.skillName,
      magicPower: enemy.magicPower,
      magicName: enemy.magicName,
      round: 1,
      defending: false,
      rescue: false,
      identified: true,
      trueName: enemy.name,
      trueImage: monsterPortrait(enemy.id),
      sizeClass: 'small',
      sizeClassName: '小型',
      boxWidth: 256,
      boxHeight: 256,
      displayScale: 1,
      displayWidth: 256,
      displayHeight: 256,
      tier: d.tier,
      uses: {},
      formation: { front: [], back: [] },
    }
    d.phase = 'combat'
    this.bindPortrait(this.state.combat)
    this.maskEnemy()
    const bits = [
      enemy.skillName ? `技能${enemy.skillName}×${enemy.attackMul}` : '',
      enemy.magicName ? `魔法${enemy.magicName}+${enemy.magicPower}` : '',
    ].filter(Boolean).join(' ')
    this.log('combat', `${enemy.name}が現れた ティア${d.tier} ${d.landscapeName} HP${enemy.hp} 攻撃${enemy.attack} 防御${enemy.defense} 命中${enemy.hitBonus}${bits ? ' ' + bits : ''}`)
  }

  private startRescueCombat() {
    const d = this.state.dungeon
    const spec = this.rescueSpec()
    if (!d || !d.rescue || !spec || this.state.combat) return
    const npc = this.content.charas.get(spec.enemyId)
    const enemy = npc ? scaleMonster(this.content, npc, d.tier) : null
    if (!enemy) {
      this.log('combat', `救出の敵 ${spec.enemyId} がデータにない`)
      return
    }
    this.state.combat = {
      enemyId: enemy.id,
      enemyName: enemy.name,
      enemyHp: enemy.hp,
      enemyMax: enemy.hp,
      enemyAttack: enemy.attack,
      enemyDefense: enemy.defense,
      enemyHitBonus: enemy.hitBonus,
      enemyImage: enemy.image,
      attackMul: enemy.attackMul,
      skillName: enemy.skillName,
      magicPower: enemy.magicPower,
      magicName: enemy.magicName,
      round: 1,
      defending: false,
      rescue: true,
      identified: true,
      trueName: enemy.name,
      trueImage: monsterPortrait(enemy.id),
      sizeClass: 'small',
      sizeClassName: '小型',
      boxWidth: 256,
      boxHeight: 256,
      displayScale: 1,
      displayWidth: 256,
      displayHeight: 256,
      tier: d.tier,
      uses: {},
      formation: { front: [], back: [] },
    }
    d.phase = 'combat'
    this.bindPortrait(this.state.combat)
    this.maskEnemy()
    this.log('combat', `${d.rescue.name}: ${this.state.combat?.enemyName ?? enemy.name}が現れた (${d.rescue.x},${d.rescue.y})`)
  }

  private bindPortrait(combat: CombatState | null) {
    if (!combat) return
    const npc = this.content.charas.get(combat.enemyId)
    const race = this.content.races.get(String(npc?.params.race ?? ''))
    const id = typeof npc?.params.sizeClass === 'string'
      ? npc.params.sizeClass
      : typeof race?.params.sizeClass === 'string' ? race.params.sizeClass : 'small'
    const rec = this.content.sizeClasses.get(id)
    combat.sizeClass = id
    combat.sizeClassName = rec?.name ?? id
    combat.boxWidth = typeof rec?.params.width === 'number' ? rec.params.width : 256
    combat.boxHeight = typeof rec?.params.height === 'number' ? rec.params.height : 256
    combat.displayScale = 1
    combat.displayWidth = combat.boxWidth
    combat.displayHeight = combat.boxHeight
    this.noteFormation(combat)
  }

  private noteFormation(combat: CombatState) {
    const tune = this.content.tuning.get('encounter')
    if (!tune) return
    const tier = Math.max(1, combat.tier)
    const pivot = pNum(tune, 'powerPerTier') * tier
    const ratio = combat.enemyAttack / Math.max(1, pivot)
    const raw = pNum(tune, 'groupNumerator') / Math.max(pNum(tune, 'minRatio'), ratio)
    const count = Math.max(pNum(tune, 'groupMin'), Math.min(pNum(tune, 'groupMax'), Math.round(raw)))
    combat.formation = { front: [{ id: combat.enemyId, name: combat.enemyName, count }], back: [] }
    this.log('combat', `隊列 前衛 ${combat.enemyName}x${count}（枠 前${pNum(tune, 'frontGroups')} 後${pNum(tune, 'backGroups')}）`)
  }

  notePortraitScale(viewW: number, viewH: number) {
    const combat = this.state.combat
    if (!combat || combat.boxWidth <= 0) return
    const scale = uniformPortraitScale([{ width: combat.boxWidth, height: combat.boxHeight }], viewW, viewH)
    const dw = Math.round(combat.boxWidth * scale)
    const dh = Math.round(combat.boxHeight * scale)
    if (Math.abs(scale - combat.displayScale) < 0.01 && dw === combat.displayWidth) return
    combat.displayScale = scale
    combat.displayWidth = dw
    combat.displayHeight = dh
    if (scale < 0.999) {
      this.log('combat', `表示スケール ${scale.toFixed(2)}（${combat.sizeClassName} ${combat.boxWidth}x${combat.boxHeight} → ${dw}x${dh}）`)
    }
  }

  private maskEnemy() {
    const combat = this.state.combat
    if (!combat) return
    const npc = this.content.charas.get(combat.enemyId)
    const raceId = String(npc?.params.race ?? '')
    const race = this.content.races.get(raceId)
    const chance = typeof this.floorRec().params.unidentifiedChance === 'number' ? pNum(this.floorRec(), 'unidentifiedChance') : 0
    const roll = this.rng.nextRoll()
    combat.trueName = combat.trueName || combat.enemyName
    combat.trueImage = monsterPortrait(combat.enemyId)
    combat.identified = roll >= chance
    combat.enemyImage = combat.trueImage
    if (!combat.identified) {
      combat.enemyName = `${race?.name ?? combat.trueName}？`
      combat.enemyImage = race ? racePortrait(raceId) : FALLBACK_PORTRAIT
      this.log('combat', `未識別 ${combat.enemyName}（ロール ${roll.toFixed(2)} / ${chance.toFixed(2)}）`)
    }
  }

  private revealEnemy() {
    const combat = this.state.combat
    if (!combat || combat.identified) return
    const hidden = combat.enemyName
    combat.identified = true
    combat.enemyName = combat.trueName
    combat.enemyImage = combat.trueImage
    this.log('combat', `${hidden}の正体は${combat.trueName}`)
  }

  private rescueSpec(): { id: string; name: string; mark: string; enemyId: string } | null {
    const raw = this.floorRec().params.rescue
    if (!raw || typeof raw !== 'object') return null
    const rec = raw as { id?: unknown; name?: unknown; mark?: unknown; enemyId?: unknown }
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string' || typeof rec.enemyId !== 'string') return null
    const mark = typeof rec.mark === 'string' && rec.mark.length === 1 ? rec.mark : 'R'
    return { id: rec.id, name: rec.name, mark, enemyId: rec.enemyId }
  }

  private placeRescue(cells: Cell[][], floor: number) {
    const spec = this.rescueSpec()
    if (!spec || !this.companions.some((c) => c.abducted)) return null
    const options: [number, number][] = []
    for (let y = 0; y < cells.length; y++) {
      for (let x = 0; x < cells[y].length; x++) {
        if (cells[y][x].start || cells[y][x].stairs) continue
        options.push([x, y])
      }
    }
    if (!options.length) return null
    const rng = new Rng(mixSeed(this.state.seed, floor, 3))
    const [x, y] = options[Math.floor(rng.next() * options.length)]
    cells[y][x].rescue = true
    this.log('combat', `救出地点 ${floor}階 (${x},${y}) ${spec.name}`)
    return { x, y, id: spec.id, name: spec.name, mark: spec.mark, done: false }
  }

  private dungeonCamp() {
    if (this.state.combat) return this.fail('戦闘中は休憩できない')
    const floor = this.floorRec()
    const mins = pNum(floor, 'campMinutes')
    this.log('action', `ダンジョンで${mins}分休憩する`)
    this.advance(mins)
    if (this.state.mode !== 'dungeon' || !this.state.dungeon) return
    const delta = pNum(floor, 'campFatigueDelta')
    const party = [this.player, ...this.companions.filter((c) => c.inParty)]
    for (const actor of party) changeNeed(this, actor, 'fatigue', delta, 'add', '休憩')
    const roll = this.rng.nextRoll()
    let chance = pNum(floor, 'ambushChance')
    const dungeon = this.state.dungeon
    const naruko = dungeon?.naruko
    if (naruko && naruko.until > this.state.timeMin && dungeon.x === naruko.x && dungeon.y === naruko.y) {
      chance *= naruko.mul
      this.log('combat', `鳴子がこのマス(${naruko.x},${naruko.y})で奇襲を${naruko.mul}倍`)
    } else if (naruko && naruko.until > this.state.timeMin) {
      this.log('combat', `鳴子は(${naruko.x},${naruko.y})にあり、このマス(${dungeon.x},${dungeon.y})では効かない`)
    }
    const forced = this.state.forceAmbush
    this.state.forceAmbush = false
    this.log('combat', forced ? `強制奇襲（ロール ${roll.toFixed(2)}）` : `奇襲ロール ${roll.toFixed(2)} / 閾値 ${chance.toFixed(2)}`)
    if (forced || roll < chance) this.startCombat()
    else this.log('action', '無事に休憩した')
  }

  private dungeonDown() {
    const d = this.state.dungeon
    if (!d) return
    if (this.state.combat) return this.fail('戦闘中は移動できない')
    if (!d.cells[d.y][d.x].stairs) return this.fail('ここに下り階段はない')
    const next = d.floor + 1
    this.log('action', `下の階段で ${next} 階へ`)
    this.openFloor(next, 'down')
  }

  private dungeonUp() {
    const d = this.state.dungeon
    if (!d) return
    if (this.state.combat) return this.fail('戦闘中は移動できない')
    if (!d.cells[d.y][d.x].start) return this.fail('ここに上り階段はない')
    if (d.floor <= 1) {
      this.log('action', '上の階段で地上へ戻った')
      this.leaveDungeon(true)
      return
    }
    const next = d.floor - 1
    this.log('action', `上の階段で ${next} 階へ`)
    this.openFloor(next, 'up')
  }

  private openFloor(floor: number, landing: 'down' | 'up') {
    const rules = this.floorRec()
    const rolled = rollFloor(this.content, this.state.seed, floor)
    const w = pNum(rules, 'width')
    const h = pNum(rules, 'height')
    const cells = generateMaze(rolled.mazeSeed, w, h)
    const rescue = this.placeRescue(cells, rolled.floor)
    let x = 0
    let y = 0
    if (landing === 'up') {
      for (let cy = 0; cy < h; cy++) {
        for (let cx = 0; cx < w; cx++) {
          if (cells[cy][cx].stairs) {
            x = cx
            y = cy
          }
        }
      }
    }
    this.state.combat = null
    this.state.dungeon = {
      floorId: rules.id,
      floor: rolled.floor,
      tier: rolled.tier,
      jitter: rolled.jitter,
      landscapeId: rolled.landscapeId,
      landscapeName: rolled.landscapeName,
      eligible: rolled.eligible.map((m) => ({
        id: m.id,
        name: m.name,
        tierMin: m.tierMin,
        hp: m.hp,
        attack: m.attack,
        defense: m.defense,
        hitBonus: m.hitBonus,
        image: m.image,
        attackMul: m.attackMul,
        skillName: m.skillName,
        magicPower: m.magicPower,
        magicName: m.magicName,
      })),
      locked: rolled.locked,
      seed: rolled.mazeSeed,
      width: w,
      height: h,
      cells,
      x,
      y,
      dir: 0,
      prevX: x,
      prevY: y,
      phase: 'explore',
      rescue,
      naruko: null,
      stray: null,
    }
    this.log('combat', `${rolled.floor}階 ティア${rolled.tier}（階${rolled.floor} 揺れ${rolled.jitter >= 0 ? '+' : ''}${rolled.jitter}） 地形:${rolled.landscapeName}`)
    const lines = rolled.eligible.map((m) => `${m.name} HP${m.hp} 攻${m.attack} 防${m.defense} 命中${m.hitBonus}`)
    this.log('combat', lines.length ? `出現候補: ${lines.join(' / ')}` : '出現候補: なし')
    if (rolled.locked.length) {
      this.log('combat', `未解禁: ${rolled.locked.map((m) => `${m.name}はティア${m.tierMin}から`).join('、')}`)
    }
  }

  private dungeonFlee() {
    if (!this.state.combat || !this.state.dungeon) return this.fail('戦闘していない')
    this.revealEnemy()
    const roll = this.rng.nextRoll()
    const chance = pNum(this.floorRec(), 'fleeChance')
    this.log('combat', `逃走ロール ${roll.toFixed(2)} / 閾値 ${chance.toFixed(2)}`)
    if (roll < chance) {
      const d = this.state.dungeon
      d.x = d.prevX
      d.y = d.prevY
      d.phase = 'explore'
      if (this.state.combat) settleBattleXp(this, this.state.combat)
      this.state.combat = null
      this.log('combat', '逃走した')
      return
    }
    this.log('combat', '逃走失敗')
    this.enemyStrike()
    if (this.state.combat && this.state.mode === 'dungeon') {
      this.state.combat.defending = false
      this.state.combat.round += 1
    }
  }

  private playerStrike() {
    const combat = this.state.combat
    const enemy = combat ? this.content.charas.get(combat.enemyId) : undefined
    if (!combat || !enemy) return
    const profile = combatProfile(this, this.player, beginAction(combat))
    const result = strike(this, {
      name: this.player.name,
      attack: profile.attack,
      hitBonus: profile.hitBonus,
      via: profile.via,
    }, { name: enemy.name, defense: combat.enemyDefense })
    combat.enemyHp -= result.damage
    if (result.damage > 0) this.revealEnemy()
  }

  private companionStrike() {
    const combat = this.state.combat
    const actor = this.companions.find((a) => a.inParty && !a.traumatized && a.hp > 0)
    if (!combat || !actor) return
    const chara = this.content.charas.get(actor.charaId)
    const enemy = this.content.charas.get(combat.enemyId)
    if (!chara || !enemy) return
    this.log('ai', `${actor.name}は攻撃する`)
    const profile = combatProfile(this, actor, beginAction(combat))
    const result = strike(this, {
      name: actor.name,
      attack: profile.attack,
      hitBonus: profile.hitBonus,
      via: profile.via,
    }, { name: combat.enemyName, defense: combat.enemyDefense })
    combat.enemyHp -= result.damage
  }

  private enemyStrike() {
    const combat = this.state.combat
    if (!combat || combat.enemyHp <= 0) return
    const enemy = this.content.charas.get(combat.enemyId)
    if (!enemy) return
    const living = [this.player, ...this.companions.filter((a) => a.inParty && !a.abducted && !a.traumatized && a.hp > 0)]
    const downed = this.companions.filter((a) => a.inParty && !a.abducted && a.hp <= 0)
    const tune = this.abductionTune()
    let target = living[0]
    if (!target) return
    if (downed.length && this.rng.nextRoll() < pNum(tune, 'downedTargetChance')) target = downed[0]
    else if (living.length > 1 && this.rng.nextRoll() < 0.5) target = living[1]
    if (target.hp <= 0) {
      const chance = pNum(tune, 'abductDownedRetarget')
      const roll = this.rng.nextRoll()
      this.log('combat', `倒れた${target.name}を再度狙う 拉致 ${roll.toFixed(2)} / ${chance.toFixed(2)}`)
      if (roll < chance) {
        this.abductCompanion(target, '倒れているところを狙われた')
        if (this.state.dungeon) this.state.dungeon.phase = 'explore'
        if (this.state.combat) settleBattleXp(this, this.state.combat)
        this.state.combat = null
        this.log('combat', '仲間が連れ去られ、戦闘が終わった')
      } else this.log('combat', `${target.name}は連れ去られなかった`)
      return
    }
    const bonus = combat.defending ? pNum(tuningRec(this.content, 'combat'), 'defendBonus') : 0
    const defense = defenseTotal(this, target, beginAction(combat))
    let attack = combat.enemyAttack * combat.attackMul + combat.magicPower
    const via = [combat.skillName, combat.magicName].filter(Boolean).join('+') || combat.enemyName
    const result = strike(this, {
      name: enemy.name,
      attack,
      hitBonus: combat.enemyHitBonus,
      via,
    }, { name: target.name, defense }, bonus)
    target.hp -= result.damage
    if (target.category !== 'avatar' && target.hp <= 0) {
      target.hp = 0
      this.log('combat', `${target.name}は倒れた`)
      return
    }
    this.checkCollapse(target, 'combat')
  }

  private afterPlayerCombatAction(includeCompanion: boolean) {
    if (!this.state.combat) return
    if (this.state.combat.enemyHp <= 0) return this.winCombat()
    if (includeCompanion) {
      this.companionStrike()
      if (!this.state.combat) return
      if (this.state.combat.enemyHp <= 0) return this.winCombat()
    }
    this.enemyStrike()
    if (this.state.mode !== 'dungeon' || !this.state.combat) return
    if (this.state.combat.enemyHp <= 0) return this.winCombat()
    this.state.combat.defending = false
    this.state.combat.round += 1
  }

  private winCombat() {
    const d = this.state.dungeon
    const combat = this.state.combat
    this.revealEnemy()
    const name = combat?.enemyName ?? ''
    const enemy = combat ? this.content.charas.get(combat.enemyId) : undefined
    for (const c of this.companions) {
      if (c.inParty && !c.abducted && c.hp <= 0) this.downedOutcome(c, '戦闘に勝ったが倒れていた')
    }
    if (d) {
      d.phase = 'explore'
      d.cells[d.y][d.x].checked = true
    }
    const rescue = combat?.rescue === true
    if (combat) settleBattleXp(this, combat)
    this.state.combat = null
    this.log('combat', `${name}を倒した`)
    if (rescue) {
      if (d?.rescue) d.rescue.done = true
      for (const c of this.companions) {
        if (!c.abducted) continue
        c.abducted = false
        c.traumatized = false
        c.inParty = true
        this.log('transition', `${c.name}を救出し、同行に戻った`)
      }
    }
    if (!enemy) return
    for (const y of stacks(enemy, 'drops')) {
      const added = addItems(this.player.inventory, y.id, y.n, stackMaxOf(this.content, y.id))
      this.log('action', `${name}から${this.itemName(y.id)}x${added}を得た`)
    }
  }

  private reliefMin(id: string): number {
    const rec = this.content.needs.get(id)
    return typeof rec?.params.reliefMin === 'number' ? rec.params.reliefMin : 0
  }

  private reliefBlocked(actor: Actor, mode: string): string | null {
    const bladder = actor.needs.bladder ?? 0
    const bowels = actor.needs.bowels ?? 0
    const bMin = this.reliefMin('bladder')
    const wMin = this.reliefMin('bowels')
    if (mode === 'bladder' && bladder < bMin) return `尿意が${bMin}未満では小便できない`
    if (mode === 'bowels' && bowels < wMin) return `便意が${wMin}未満では大便できない`
    if (mode === 'open' && bladder < bMin && bowels < wMin) return 'まだ排泄するほど溜まっていない'
    return null
  }

  private escapeDungeon(actor: Actor) {
    if (this.state.mode !== 'dungeon') return this.fail('ここでは使えない')
    const scroll = this.escapeItem()
    if (!scroll) return this.fail('脱出の手段がデータにない')
    if (!removeItems(actor.inventory, scroll.id, 1)) return this.fail(`${scroll.name}を持っていない`)
    this.log('transition', `${actor.name}は${scroll.name}を読んだ`)
    this.leaveDungeon(true)
  }

  private escapeItem(): Rec | undefined {
    for (const rec of this.content.consumables.values()) {
      const use = rec.params.use as { effect?: string } | undefined
      if (use?.effect === 'escape_dungeon') return rec
    }
    return undefined
  }

  private floorRec(): Rec {
    const id = this.state.dungeon?.floorId
    return this.content.dungeons.find((d) => d.id === id) ?? this.content.dungeons[0]
  }

  private startBusy(actor: Actor, mins: number, label: string, kind: string, payload: Record<string, string>) {
    const busy: Busy = { remainingMin: mins, label, kind, payload }
    actor.busy = busy
    this.log('action', `${actor.name}は${label}を始めた（${mins.toFixed(0)}分）`)
  }

  private finishBusy(actor: Actor) {
    const busy = actor.busy
    if (!busy) return
    actor.busy = null
    const uid = busy.payload.stationUid
    if (uid) {
      const ent = this.findEntity(uid)
      if (ent?.occupiedBy === actor.id) ent.occupiedBy = null
    }
    if (busy.kind === 'gather') this.finishGather(actor, busy.payload.uid ?? '')
    else if (busy.kind === 'craft') this.finishCraft(actor, busy.payload.recipeId ?? '', busy.payload.uid ?? '')
    else if (busy.kind === 'loiter') this.log('action', `${actor.name}は樽のそばで見回った`)
    else if (busy.kind === 'care') {
      const care = findCare(this.content, busy.payload.category ?? '', busy.payload.mode ?? '')
      if (!care) return
      applyCare(this, actor, care)
      this.afterCare(actor, care, busy.payload.stationUid ?? '')
      if (care.params.mode === 'bed') this.stabilize(actor)
      this.log('action', `${actor.name}は${care.name}を終えた`)
      this.checkCollapse(actor, 'care')
    }
  }

  private wakeIfDanger(actor: Actor) {
    const busy = actor.busy
    if (!busy || busy.kind !== 'care' || busy.payload.category !== 'sleep') return
    const hits: string[] = []
    for (const id of ['hunger', 'thirst']) {
      const rec = this.content.needs.get(id)
      const wakeAt = rec?.params.wakeAt
      if (!rec || typeof wakeAt !== 'number') continue
      const value = actor.needs[id] ?? 0
      const higher = rec.params.higherIsBetter !== false
      if (higher ? value <= wakeAt : value >= wakeAt) hits.push(`${rec.name}${Math.floor(value)}`)
    }
    if (!hits.length) return
    this.cancelBusy(actor, `${actor.name}は${hits.join('・')}が危険域に入り、目が覚めた`)
  }

  yieldBusy(actor: Actor, reason: string) {
    this.cancelBusy(actor, reason)
  }

  traumaView(actor: Actor): { traumatized: boolean; points: number; max: number; label: string } {
    const max = pNum(tuningRec(this.content, 'trauma'), 'maxPoints')
    const points = actor.traumaPoints
    const shown = points > 0 ? Math.max(1, Math.ceil(points - 1e-9)) : 0
    const label = actor.traumatized || points > 0 ? `トラウマ ${shown}/${max}` : ''
    return { traumatized: actor.traumatized || points > 0, points: round(points), max, label }
  }

  private fillBarrel(actor: Actor, recipeId: string, uid: string) {
    const ent = this.findEntity(uid)
    if (!ent) return this.fail('樽がない')
    if (!this.near(actor, ent.pos)) return this.fail('樽が遠い')
    const err = tryFill(this, actor, ent, recipeId)
    if (err) return this.fail(err)
    return true
  }

  private loiter(actor: Actor, uid: string) {
    const ent = this.findEntity(uid)
    if (!ent) return
    if (!this.near(actor, ent.pos)) return this.fail('樽が遠い')
    const mins = pNum(tuningRec(this.content, 'brew'), 'loiterMinutes')
    this.state.brewLoiterMin = pNum(tuningRec(this.content, 'brew'), 'loiterIntervalMin')
    this.startBusy(actor, mins, '樽のそば', 'loiter', { uid })
  }

  private cancelBusy(actor: Actor, reason?: string) {
    if (!actor.busy) return
    const label = actor.busy.label
    const uid = actor.busy.payload.stationUid
    if (uid) {
      const ent = this.findEntity(uid)
      if (ent?.occupiedBy === actor.id) ent.occupiedBy = null
    }
    actor.busy = null
    this.log('action', reason ?? `${actor.name}は${label}を中断した`)
  }

  private functionsOf(ent: Entity): string[] {
    const def = this.content.buildings.get(ent.defId)
    if (!def || !Array.isArray(def.params.functions)) return []
    return def.params.functions.filter((x): x is string => typeof x === 'string')
  }

  private near(actor: Actor, pos: Vec3, range = this.interactRange()): boolean {
    return dist(actor.pos, pos) <= range
  }

  private buildingPos(gx: number, gz: number, edge: DirName | null): Vec3 {
    const g = this.content.worldMeta.grid
    const x = gx * g
    const z = gz * g
    if (edge === 'n') return { x, y: 0, z: z - g / 2 }
    if (edge === 's') return { x, y: 0, z: z + g / 2 }
    if (edge === 'e') return { x: x + g / 2, y: 0, z }
    if (edge === 'w') return { x: x - g / 2, y: 0, z }
    return { x, y: 0, z }
  }

  private careName(category: string, mode: string): string {
    return findCare(this.content, category, mode)?.name ?? mode
  }

  private castSpell(magicId: string) {
    const combat = this.state.combat
    const magic = this.content.magics.get(magicId)
    const caster = this.companions.find((c) => c.inParty && c.magic[magicId]) ?? (this.player.magic[magicId] ? this.player : undefined)
    if (!combat || !magic || !caster) return this.fail('唱えられない')
    const cost = typeof magic.params.mpCost === 'number' ? magic.params.mpCost : 0
    if (caster.mp < cost) return this.fail('精神力が足りない')
    caster.mp -= cost
    const spell = spellPower(this, caster, pNum(magic, 'power'), beginAction(combat))
    const result = strike(this, {
      name: caster.name,
      attack: Math.max(1, Math.round(spell.power)),
      hitBonus: spell.hitBonus,
      via: magic.name,
    }, { name: combat.enemyName, defense: combat.enemyDefense })
    combat.enemyHp -= result.damage
    this.log('combat', `${caster.name}は${magic.name}を放った 精神力${Math.floor(caster.mp)}`)
    if (result.damage > 0) this.revealEnemy()
    this.afterPlayerCombatAction(false)
  }

  private comfortCompanion() {
    const mate = this.companion
    if (!mate || mate.abducted) return this.fail('仲間がいない')
    if (dist(this.player.pos, mate.pos) > this.inventoryDetectRange()) return this.fail('仲間が遠い')
    const sleeping = mate.busy?.kind === 'care' && mate.busy.payload.category === 'sleep' && (mate.busy.payload.mode === 'bed' || mate.busy.payload.mode === 'rest')
    if (!sleeping) return this.fail('ベッドで寝ていない')
    const amount = pNum(tuningRec(this.content, 'trauma'), 'comfortTrauma')
    this.log('action', `${this.player.name}は${mate.name}を慰めた`)
    reduceTrauma(this, mate, amount, '慰め')
  }

  private buildCamp(id: string) {
    if (this.state.mode !== 'dungeon' || this.state.combat) return this.fail('今は設営できない')
    const camp = this.content.camps.get(id)
    if (!camp) return this.fail('設営できない')
    for (const cost of stacks(camp, 'cost')) {
      if (this.count('player', cost.id) < cost.n) return this.fail(`${this.itemName(cost.id)}が足りない`)
    }
    for (const cost of stacks(camp, 'cost')) removeItems(this.player.inventory, cost.id, cost.n)
    if (typeof camp.params.bodyTempAdd === 'number') {
      for (const actor of [this.player, ...this.companions.filter((c) => c.inParty)]) actor.bodyTemp += camp.params.bodyTempAdd
    }
    if (typeof camp.params.fatigueAdd === 'number') {
      for (const actor of [this.player, ...this.companions.filter((c) => c.inParty)]) changeNeed(this, actor, 'fatigue', camp.params.fatigueAdd, 'add', camp.name)
    }
    if (camp.category === 'relief') {
      changeNeed(this, this.player, 'bladder', 0, 'set', camp.name)
      changeNeed(this, this.player, 'bowels', 0, 'set', camp.name)
      const loss = typeof camp.params.cleanlinessLoss === 'number' ? camp.params.cleanlinessLoss : 0
      if (loss > 0) changeNeed(this, this.player, 'cleanliness', -loss, 'add', camp.name)
    }
    if (camp.category === 'alarm' && this.state.dungeon) {
      const d = this.state.dungeon
      const mins = typeof camp.params.minutes === 'number' ? camp.params.minutes : 180
      const mul = typeof camp.params.ambushMul === 'number' ? camp.params.ambushMul : 0.5
      d.naruko = { x: d.x, y: d.y, mul, until: this.state.timeMin + mins }
      this.log('action', `${camp.name}をマス(${d.x},${d.y})に仕掛けた。このマスで休むあいだ奇襲は${mul}倍。離れると効かない（${mins}分）`)
      return
    }
    this.log('action', `キャンプ ${camp.name}`)
  }

  private sowCrop(seedId: string) {
    const crop = [...this.content.crops.values()].find((c) => c.params.seed === seedId)
    const plot = this.state.entities.find((e) => e.category === 'farm_placeholder')
    if (!crop || !plot) return this.fail('蒔けない')
    if (!this.near(this.player, plot.pos)) return this.fail('畑が遠い')
    if (this.state.farm) return this.fail('すでに育っている')
    if (!removeItems(this.player.inventory, seedId, 1)) return this.fail('種がない')
    const stage = this.cropStage(crop, 0)
    this.state.farm = { cropId: crop.id, startMin: this.state.timeMin, stage }
    this.log('action', `${crop.name}を蒔いた（${stage}）`)
  }

  private harvestCrop() {
    const farm = this.state.farm
    const crop = farm ? this.content.crops.get(farm.cropId) : undefined
    const plot = this.state.entities.find((e) => e.category === 'farm_placeholder')
    if (!farm || !crop || !plot) return this.fail('収穫できるものがない')
    if (!this.near(this.player, plot.pos)) return this.fail('畑が遠い')
    const days = (this.state.timeMin - farm.startMin) / 1440
    if (days + 1e-6 < pNum(crop, 'days')) return this.fail('まだ早い')
    const out = crop.params.yield as { id?: string; n?: number }
    const id = String(out.id ?? '')
    const n = typeof out.n === 'number' ? out.n : 1
    const added = addItems(this.player.inventory, id, n, stackMaxOf(this.content, id))
    this.state.farm = null
    this.log('action', `${crop.name}を収穫 ${this.itemName(id)}x${added}`)
  }

  private tickFarm() {
    const farm = this.state.farm
    const crop = farm ? this.content.crops.get(farm.cropId) : undefined
    if (!farm || !crop) return
    const days = (this.state.timeMin - farm.startMin) / 1440
    const stage = this.cropStage(crop, days)
    if (stage === farm.stage) return
    farm.stage = stage
    const image = this.cropImage(crop, days)
    this.log('action', `${crop.name}は${stage}（${image}）`)
  }

  private cropStage(crop: Rec, days: number): string {
    const stages = Array.isArray(crop.params.stages) ? crop.params.stages as { name?: string; untilDay?: number }[] : []
    let name = stages[0]?.name ?? '芽生え'
    for (const stage of stages) {
      if (typeof stage.untilDay === 'number' && days <= stage.untilDay) return stage.name ?? name
      if (stage.name) name = stage.name
    }
    return name
  }

  private cropImage(crop: Rec, days: number): string {
    const stages = Array.isArray(crop.params.stages) ? crop.params.stages as { image?: string; untilDay?: number }[] : []
    let image = stages[0]?.image ?? ''
    for (const stage of stages) {
      if (typeof stage.image === 'string') image = stage.image
      if (typeof stage.untilDay === 'number' && days <= stage.untilDay) return stage.image ?? image
    }
    return image
  }

  private settlement(): Rec | undefined {
    return this.content.zones.values().next().value
  }

  private zoneParam(key: string, fallback: number): number {
    const v = this.settlement()?.params[key]
    return typeof v === 'number' ? v : fallback
  }

  private placeholderRows(): { id: string; name: string; note: string; line: string; background: string; receptionist: string }[] {
    const raw = this.settlement()?.params.placeholders
    if (!Array.isArray(raw)) return []
    const out: { id: string; name: string; note: string; line: string; background: string; receptionist: string }[] = []
    for (const row of raw) {
      if (!row || typeof row !== 'object') continue
      const rec = row as { id?: unknown; name?: unknown; note?: unknown; line?: unknown; background?: unknown; receptionist?: unknown }
      if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue
      out.push({
        id: rec.id,
        name: rec.name,
        note: typeof rec.note === 'string' ? rec.note : '未実装',
        line: typeof rec.line === 'string' ? rec.line : '',
        background: typeof rec.background === 'string' ? rec.background : '',
        receptionist: typeof rec.receptionist === 'string' ? rec.receptionist : '',
      })
    }
    return out
  }

  private communityActions(): Action[] {
    const actions: Action[] = []
    const actor = this.player
    for (const stack of actor.inventory) {
      const rec = this.content.consumables.get(stack.id)
      if (rec?.category === 'food') actions.push({ id: `eat:${stack.id}`, label: `${rec.name}を食べる`, enabled: true })
    }
    if (this.canDrink(actor)) actions.push({ id: 'drink', label: '清水を飲む', enabled: true })
    const zone = this.content.zones.get(this.state.worldZone)
    const buys = (zone?.params.buys ?? []) as { id?: string }[]
    const sells = (zone?.params.sells ?? []) as { id?: string }[]
    for (const row of buys) if (row.id) actions.push({ id: `trade:sell:${row.id}`, label: `${this.itemName(row.id)}を売る`, enabled: true })
    for (const row of sells) if (row.id) actions.push({ id: `trade:buy:${row.id}`, label: `${this.itemName(row.id)}を買う`, enabled: true })
    for (const row of this.placeholderRows()) actions.push({ id: `notice:${row.id}`, label: row.name, enabled: true })
    return actions
  }

  private noticePlaceholder(id: string) {
    if (this.state.zone !== 'community') return
    const row = this.placeholderRows().find((r) => r.id === id)
    if (!row) return
    this.state.facility = id
    this.log('action', `${row.name}: ${row.note}`)
    if (id === 'guild' && this.state.candidates.length === 0) this.rollCandidates()
  }

  partyCap(): number {
    const n = pNum(tuningRec(this.content, 'party'), 'partyCap')
    return n > 0 ? n : 5
  }

  rosterCap(): number {
    const n = pNum(tuningRec(this.content, 'party'), 'rosterCap')
    return n > 0 ? n : 9
  }

  partyCount(): number {
    return this.companions.filter((c) => c.party).length
  }

  /** @deprecated use partyCap. Kept so older calls still mean the active party size. */
  partyLimit(): number {
    return this.partyCap()
  }

  where(actor: Actor): string {
    if (actor.abducted) return '連れ去られている'
    if (this.state.mode === 'dungeon' && (actor.id === this.player.id || actor.inParty)) {
      const d = this.state.dungeon
      return d ? `ダンジョン ${d.floor}階 (${d.x},${d.y})` : 'ダンジョン'
    }
    if (actor.id === this.player.id && this.state.zone === 'world') return '世界地図'
    if (actor.id === this.player.id && this.state.zone === 'community') return this.settlement()?.name ?? '崩壊後の共同体'
    if (actor.id === this.player.id) return `拠点 (${actor.pos.x.toFixed(0)},${actor.pos.z.toFixed(0)})`
    return `拠点 (${actor.home.x.toFixed(0)},${actor.home.z.toFixed(0)})`
  }

  facilityView(): {
    id: string
    name: string
    note: string
    line: string
    background: string
    receptionist: string
    choices: { id: string; label: string }[]
  } | null {
    if (!this.state.facility || this.state.zone !== 'community') return null
    const row = this.placeholderRows().find((r) => r.id === this.state.facility)
    if (!row) return null
    return { ...row, choices: this.facilityChoices(row.id) }
  }

  private facilityChoices(id: string): { id: string; label: string }[] {
    const choices: { id: string; label: string }[] = []
    if (id === 'guild') {
      choices.push({ id: 'guild_roll', label: '仲間を募る' })
      for (const person of this.state.candidates) {
        const row = person.profile.row === 'back' ? '後衛' : '前衛'
        choices.push({ id: `hire:${person.id}`, label: `雇う: ${person.name}（${row}・${person.profile.archetypeName}）` })
      }
      choices.push({ id: 'guild_quests', label: '依頼（未実装）' })
      for (const stack of this.player.inventory) {
        const rec = this.content.consumables.get(stack.id)
        if (rec?.params.monsterDerived === true && typeof rec.params.guildPrice === 'number' && stack.n > 0) {
          choices.push({ id: `guild_sell:${stack.id}`, label: `${rec.name}を売る（${rec.params.guildPrice}）` })
        }
      }
    } else if (id === 'shop') {
      const zone = this.content.zones.get(this.state.worldZone)
      const buys = (zone?.params.buys ?? []) as { id?: string }[]
      const sells = (zone?.params.sells ?? []) as { id?: string }[]
      for (const offer of buys) if (offer.id) choices.push({ id: `trade:sell:${offer.id}`, label: `${this.itemName(offer.id)}を売る` })
      for (const offer of sells) if (offer.id) choices.push({ id: `trade:buy:${offer.id}`, label: `${this.itemName(offer.id)}を買う` })
    } else if (id === 'factions') {
      choices.push({ id: 'faction_look', label: '話を聞く（未実装）' })
    }
    choices.push({ id: 'facility_close', label: '戻る' })
    return choices
  }

  rollCandidates() {
    if (this.state.zone !== 'community') return this.fail('ギルドにいない')
    const n = Math.max(1, pNum(tuningRec(this.content, 'party'), 'candidateCount') || 3)
    this.state.candidates = []
    for (let i = 0; i < n; i++) {
      const person = generatePerson(this.content, this.rng, `cand_${this.state.uidSerial++}`)
      this.state.candidates.push(person)
      this.log('action', `候補 ${person.name}（${person.profile.row === 'back' ? '後衛' : '前衛'}・${person.profile.archetypeName}） ${person.profile.blurb}`)
    }
  }

  private hireCandidate(id: string) {
    if (this.state.zone !== 'community' || this.state.facility !== 'guild') return this.fail('ギルドにいない')
    const person = this.state.candidates.find((c) => c.id === id)
    if (!person) return this.fail('その人はもういない')
    if (this.companions.length >= this.rosterCap()) return this.fail(`名簿は${this.rosterCap()}人まで`)
    this.state.candidates = this.state.candidates.filter((c) => c.id !== id)
    this.adopt(person, false)
  }

  private guildSell(itemId: string) {
    if (this.state.zone !== 'community') return this.fail('ギルドにいない')
    const rec = this.content.consumables.get(itemId)
    const price = rec?.params.guildPrice
    if (!rec || rec.params.monsterDerived !== true || typeof price !== 'number') return this.fail('ギルドは買い取らない')
    if (!removeItems(this.player.inventory, itemId, 1)) return this.fail(`${rec.name}がない`)
    addItems(this.player.inventory, 'coin', price, stackMaxOf(this.content, 'coin'))
    this.state.tradeExp += price
    const level = Math.floor(this.state.tradeExp / 100)
    if (level > this.state.settlementLevel) {
      this.state.settlementLevel = level
      this.log('action', `開拓経験 ${this.state.tradeExp} で拠点レベル${level}`)
    }
    this.log('action', `ギルドが${rec.name}を${price}で買い取った 累計${this.state.tradeExp}`)
  }

  debugOfferStray() {
    if (this.state.mode !== 'dungeon' || !this.state.dungeon) return
    this.offerStray(this.rng, `straytmp_${this.state.uidSerial++}`)
  }

  private offerStray(rng: Rng = this.rng, id?: string) {
    const d = this.state.dungeon
    if (!d) return
    const person = generatePerson(this.content, rng, id ?? `straytmp_${d.floor}_${d.x}_${d.y}`)
    d.stray = person
    this.log('action', `遭難者 ${person.profile.blurb} 報酬にするか、仲間にするか。`)
  }

  private resolveStray(choice: 'join' | 'reward') {
    const d = this.state.dungeon
    const person = d?.stray
    if (!d || !person) return this.fail('遭難者はいない')
    if (choice === 'join') {
      if (this.companions.length >= this.rosterCap()) return this.fail(`名簿は${this.rosterCap()}人まで`)
      d.stray = null
      this.adopt(person, true)
      return
    }
    const tune = tuningRec(this.content, 'party')
    const itemId = typeof tune.params.rescueRewardId === 'string' ? tune.params.rescueRewardId : 'coin'
    const n = pNum(tune, 'rescueRewardN')
    addItems(this.player.inventory, itemId, n, stackMaxOf(this.content, itemId))
    d.stray = null
    this.log('action', `${person.name}は${this.itemName(itemId)}x${n}を置いて去った`)
  }

  private adopt(person: GeneratedPerson, inDungeon: boolean) {
    const template = this.content.charas.get('companion')
    const slot = this.freeSlot()
    if (!template) return this.fail('仲間の型がない')
    if (!slot) return this.fail(`名簿は${this.rosterCap()}人まで`)
    const home = { x: this.player.home.x + 0.8, y: 0, z: this.player.home.z }
    const actor = this.makeActor(template, home, 0)
    actor.name = person.name
    actor.stats = { ...person.stats }
    actor.traits = [...person.traits]
    actor.skills = readProgress(person.skills)
    actor.magic = readProgress(person.magic)
    actor.mp = person.mp
    actor.maxMp = person.mp
    actor.equipment = readEquipment(person.equipment)
    actor.inventory = []
    actor.profile = { ...person.profile }
    this.assignSlot(actor, slot)
    const baseHp = pNum(template, 'hp')
    actor.hp = baseHp
    actor.maxHp = baseHp
    applyHpBonus(actor, derivedStats(this, actor).hpBonus)
    const active = this.partyCount() < this.partyCap()
    actor.party = active
    actor.inParty = active && inDungeon && this.state.mode === 'dungeon'
    actor.home = home
    actor.pos = { ...home }
    this.state.actors.push(actor)
    const row = actor.profile.row === 'back' ? '後衛' : '前衛'
    const seat = active ? 'パーティ' : '待機'
    this.log('action', `${actor.name}が${seat}に加わった（${actor.id}・${row}）${inDungeon && !active ? '。ダンジョンのパーティは一杯なので拠点で待つ' : ''} ${actor.profile.blurb}`)
  }

  private toggleParty(id: string) {
    if (this.state.mode === 'dungeon') return this.fail('ダンジョンでは編成できない')
    if (this.state.zone !== 'base') return this.fail('拠点で編成する')
    const actor = this.companions.find((c) => c.id === id)
    if (!actor) return this.fail('その仲間はいない')
    if (actor.party) {
      actor.party = false
      this.log('action', `${actor.name}を待機にした`)
      return
    }
    if (this.partyCount() >= this.partyCap()) return this.fail(`パーティは${this.partyCap()}人まで`)
    actor.party = true
    this.log('action', `${actor.name}をパーティに入れた`)
  }

  private starterSlot(): string {
    const id = tuningRec(this.content, 'party').params.starterSlot
    return typeof id === 'string' ? id : this.rosterSlots()[0] ?? 'mate_01'
  }

  private rosterSlots(): string[] {
    const raw = tuningRec(this.content, 'party').params.slots
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  }

  private freeSlot(): string | undefined {
    const used = new Set(this.companions.map((c) => c.id))
    return this.rosterSlots().find((id) => !used.has(id))
  }

  private assignSlot(actor: Actor, slot: string) {
    actor.id = slot
    actor.profile.face = this.slotImage('facePattern', slot)
    actor.profile.standee = this.slotImage('standeePattern', slot)
  }

  private slotImage(key: 'facePattern' | 'standeePattern', slot: string): string {
    const pattern = tuningRec(this.content, 'party').params[key]
    return typeof pattern === 'string' ? pattern.replaceAll('{slot}', slot) : ''
  }

  private enterWorldMap() {
    if (this.state.mode !== 'field' || this.state.zone !== 'base') return
    const limit = pNum(tuningRec(this.content, 'field'), 'worldClamp')
    const back = { ...this.player.pos }
    const span = Math.max(Math.abs(back.x), Math.abs(back.z), 0.001)
    const inset = Math.max(0, limit - 2)
    if (span > inset) {
      const scale = inset / span
      back.x *= scale
      back.z *= scale
    }
    back.y = 0
    this.state.baseReturn = back
    this.state.zone = 'world'
    this.state.worldZone = ''
    this.state.buildMode = false
    const gap = this.zoneParam('arriveGap', 4)
    this.player.pos = { x: this.zoneParam('baseX', 0), y: 0, z: this.zoneParam('baseZ', -10) + gap }
    this.log('action', '拠点の端から世界地図へ出た')
  }

  private returnToBase() {
    const back = this.state.baseReturn ?? { x: 0, y: 0, z: 0 }
    this.state.zone = 'base'
    this.state.worldZone = ''
    this.state.baseReturn = null
    this.state.facility = ''
    this.player.pos = { x: back.x, y: 0, z: back.z }
    for (const mate of this.companions) {
      if (mate.abducted) continue
      mate.pos = { x: mate.home.x, y: 0, z: mate.home.z }
    }
    this.log('action', '拠点へ戻った')
  }

  private enterCommunity() {
    const zone = this.settlement()
    if (!zone) return this.fail('行く場所がない')
    this.state.zone = 'community'
    this.state.worldZone = zone.id
    this.player.pos = { x: 0, y: 0, z: 0 }
    this.log('action', `${zone.name}に入った`)
  }

  private leaveCommunity() {
    const zone = this.settlement()
    const gap = this.zoneParam('arriveGap', 4)
    this.state.zone = 'world'
    this.state.worldZone = ''
    this.state.facility = ''
    this.player.pos = { x: this.zoneParam('mapX', 8), y: 0, z: this.zoneParam('mapZ', 0) + gap }
    this.log('action', `${zone?.name ?? '共同体'}を出て世界地図へ戻った`)
  }

  private touchWorldMap() {
    if (this.state.zone !== 'world') return
    const base = { x: this.zoneParam('baseX', 0), y: 0, z: this.zoneParam('baseZ', -10) }
    if (dist(this.player.pos, base) <= this.arriveDistance()) {
      this.returnToBase()
      return
    }
    const spot = { x: this.zoneParam('mapX', 8), y: 0, z: this.zoneParam('mapZ', 0) }
    if (dist(this.player.pos, spot) <= this.arriveDistance()) this.enterCommunity()
  }

  private travelZone(id: string) {
    if (this.state.zone !== 'world') return this.fail('世界地図にいない')
    if (!this.content.zones.has(id)) return this.fail('その場所はない')
    this.enterCommunity()
  }

  private trade(dir: string, itemId: string) {
    const zone = this.content.zones.get(this.state.worldZone)
    if (!zone) return this.fail('集落にいない')
    const list = (dir === 'sell' ? zone.params.buys : zone.params.sells) as { id?: string; price?: number }[] | undefined
    const offer = (list ?? []).find((row) => row.id === itemId)
    if (!offer || typeof offer.price !== 'number') return this.fail('取引できない')
    if (dir === 'sell') {
      if (!removeItems(this.player.inventory, itemId, 1)) return this.fail(`${this.itemName(itemId)}がない`)
      addItems(this.player.inventory, 'coin', offer.price, stackMaxOf(this.content, 'coin'))
    } else {
      if (!removeItems(this.player.inventory, 'coin', offer.price)) return this.fail('硬貨が足りない')
      addItems(this.player.inventory, itemId, 1, stackMaxOf(this.content, itemId))
    }
    this.state.tradeExp += offer.price
    const per = 100
    const level = Math.floor(this.state.tradeExp / per)
    if (level > this.state.settlementLevel) {
      this.state.settlementLevel = level
      this.log('action', `開拓経験 ${this.state.tradeExp} で拠点レベル${level}`)
    }
    this.log('action', `${dir === 'sell' ? '売却' : '購入'} ${this.itemName(itemId)} 価格${offer.price} 累計${this.state.tradeExp}`)
  }

  interactChoices(): { mode: 'target' | 'free'; actions: MenuEntry[] } {
    if (this.state.mode === 'dungeon' && this.state.combat) {
      return { mode: 'target', actions: [this.menuRow('combat_fight', '攻撃', '敵1体に攻撃する。消費: —')] }
    }
    const actions = this.getActions()
    const free = new Set(this.freeActionIds())
    const targets = actions.filter((a) => this.isTargetAction(a.id, free)).map((a) => this.menuRow(a.id, a.label, this.actionDetail(a.id)))
    if (targets.length) return { mode: 'target', actions: targets }
    const offered = actions.filter((a) => free.has(a.id)).map((a) => this.menuRow(a.id, a.label, this.actionDetail(a.id)))
    return { mode: 'free', actions: offered }
  }

  itemMenu(): MenuEntry[] {
    const combat = this.state.mode === 'dungeon' && !!this.state.combat
    const out: MenuEntry[] = []
    for (const stack of this.player.inventory) {
      const rec = this.content.consumables.get(stack.id)
      if (!rec) continue
      if (rec.category === 'food') {
        const id = combat ? `combat_item:eat:${stack.id}` : `eat:${stack.id}`
        out.push(this.menuRow(id, `${rec.name} x${stack.n}`, `${rec.flavor} 消費: 1`))
      } else if (rec.category === 'scroll') {
        if (this.state.mode === 'dungeon') out.push(this.menuRow('dungeon_escape', `${rec.name} x${stack.n}`, `${rec.flavor} 消費: 1`))
      }
    }
    if (this.canDrink(this.player)) {
      const id = combat ? 'combat_item:drink' : 'drink'
      out.push(this.menuRow(id, '清水を飲む', '水袋の清水を一口飲む。消費: 一口'))
    }
    return out
  }

  campMenu(): MenuEntry[] {
    const rows = this.menuTable('camp')
    const out: MenuEntry[] = []
    for (const row of rows) {
      if (row.where === 'dungeon' && this.state.mode !== 'dungeon') continue
      if (row.where === 'field' && this.state.mode !== 'field') continue
      if (this.state.combat && row.id === 'dungeon_camp') continue
      out.push(this.menuRow(row.id, row.name, row.detail))
    }
    if (this.state.mode === 'dungeon' && !this.state.combat) {
      for (const camp of this.content.camps.values()) {
        out.push(this.menuRow(`camp_build:${camp.id}`, camp.name, camp.flavor))
      }
    }
    return out
  }

  fightMenu(): MenuEntry[] {
    return this.menuTable('fight').map((row) => this.menuRow(row.id, row.name, row.detail))
  }

  magicMenu(): MenuEntry[] {
    const out: MenuEntry[] = []
    const caster = this.companions.find((c) => c.inParty && c.magic.ember) ?? (this.player.magic.ember ? this.player : undefined)
    if (caster && caster.mp > 0) {
      const magic = this.content.magics.get('ember')
      const cost = magic && typeof magic.params.mpCost === 'number' ? magic.params.mpCost : 0
      out.push(this.menuRow('combat_cast:ember', magic?.name ?? '火種', `${magic?.flavor ?? ''} 消費: 精神力${cost}`))
    }
    return out
  }

  stationMenu(fn: 'cook' | 'craft'): MenuEntry[] {
    const station = this.buildingsWith(fn).filter((e) => this.near(this.player, e.pos))
      .sort((a, b) => dist(this.player.pos, a.pos) - dist(this.player.pos, b.pos))[0]
    if (!station) return []
    const out: MenuEntry[] = []
    for (const recipe of this.content.recipes.values()) {
      if (recipe.params.stationFunction !== fn) continue
      out.push(this.menuRow(`craft:${recipe.id}:${station.uid}`, recipe.name, recipe.flavor))
    }
    return out
  }

  contextButtons(): Action[] {
    if (this.state.mode === 'dungeon') {
      if (this.state.combat) return []
      const d = this.state.dungeon
      if (!d) return []
      const list: Action[] = [
        { id: 'dungeon_forward', label: '前進', enabled: true },
        { id: 'dungeon_left', label: '左を向く', enabled: true },
        { id: 'dungeon_right', label: '右を向く', enabled: true },
        { id: 'dungeon_back', label: '後退', enabled: true },
        { id: 'dungeon_camp', label: '休憩（回復あり）', enabled: true },
      ]
      if (d.cells[d.y][d.x].start) list.push({ id: 'dungeon_up', label: d.floor <= 1 ? '上の階段（地上）' : '上の階段', enabled: true })
      if (d.cells[d.y][d.x].stairs) list.push({ id: 'dungeon_down', label: '下の階段', enabled: true })
      return list
    }
    if (this.state.buildMode) return this.getActions().filter((a) => a.id.startsWith('select_build:'))
    if (this.state.zone === 'community') return this.getActions().filter((a) => a.id.startsWith('notice:'))
    if (this.state.zone === 'world') return []
    return this.interactChoices().mode === 'target' ? this.interactChoices().actions.map((a) => ({ id: a.id, label: a.label, enabled: a.enabled })) : []
  }

  needWord(actor: Actor, needId: string): string {
    const rec = this.content.needs.get(needId)
    const value = actor.needs[needId] ?? 0
    const higher = rec?.params.higherIsBetter !== false
    const raw = tuningRec(this.content, 'interact').params.needWords
    const bands: { min: number; label: string }[] = []
    if (Array.isArray(raw)) {
      for (const row of raw) {
        if (!row || typeof row !== 'object') continue
        const band = row as { higherIsBetter?: unknown; min?: unknown; label?: unknown }
        if (band.higherIsBetter !== higher || typeof band.min !== 'number' || typeof band.label !== 'string') continue
        bands.push({ min: band.min, label: band.label })
      }
    }
    bands.sort((a, b) => b.min - a.min)
    return bands.find((b) => value >= b.min)?.label ?? '—'
  }

  private freeActionIds(): string[] {
    const raw = tuningRec(this.content, 'interact').params.free
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  }

  private isTargetAction(id: string, free: Set<string>): boolean {
    if (free.has(id)) return false
    if (id === 'enter_cave' || id === 'comfort' || id === 'harvest_crop' || id === 'dungeon_up' || id === 'dungeon_down') return true
    if (/^(gather|harvest|attack|collect|fuel|craft|pickup|fill_barrel|sow|loiter|build|stray_)/.test(id)) return true
    if (id.startsWith('care:wash:') || id.startsWith('care:sleep:bed') || id.startsWith('care:sleep:idle') || id.startsWith('care:sleep:rest')) return true
    if (id.startsWith('care:relief:bladder') || id.startsWith('care:relief:bowels')) return true
    return false
  }

  private menuTable(key: string): { id: string; name: string; detail: string; where: string }[] {
    const raw = tuningRec(this.content, 'interact').params[key]
    if (!Array.isArray(raw)) return []
    const out: { id: string; name: string; detail: string; where: string }[] = []
    for (const row of raw) {
      if (!row || typeof row !== 'object') continue
      const rec = row as { id?: unknown; name?: unknown; detail?: unknown; where?: unknown }
      if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue
      out.push({
        id: rec.id,
        name: rec.name,
        detail: typeof rec.detail === 'string' ? rec.detail : '',
        where: typeof rec.where === 'string' ? rec.where : 'any',
      })
    }
    return out
  }

  private menuRow(id: string, label: string, detail: string): MenuEntry {
    return { id, label, detail, enabled: true }
  }

  private actionDetail(id: string): string {
    if (id.startsWith('care:')) {
      const [, category, mode] = id.split(':')
      return findCare(this.content, category ?? '', mode ?? '')?.flavor ?? ''
    }
    if (id.startsWith('stray_')) return '遭難者への返事。'
    if (id === 'dungeon_up' || id === 'dungeon_down') return '階段を使う。'
    return ''
  }

  private fail(msg: string): false {
    this.log('action', msg)
    return false
  }
}

function round(n: number): number {
  return Math.round(n * 10) / 10
}

function mapNum(rec: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(rec)) out[k] = round(v)
  return out
}

function dungeonMap(d: NonNullable<GameState['dungeon']>): string[] {
  const rows: string[] = []
  for (let y = 0; y < d.height; y++) {
    let line = ''
    for (let x = 0; x < d.width; x++) {
      const cell = d.cells[y][x]
      const rescueHere = d.rescue && !d.rescue.done && x === d.rescue.x && y === d.rescue.y
      if (x === d.x && y === d.y) line += '@'
      else if (rescueHere) line += d.rescue?.mark || 'R'
      else if (cell.stairs) line += '>'
      else if (cell.start) line += 'S'
      else if (cell.checked) line += '.'
      else line += '?'
    }
    rows.push(line)
  }
  return rows
}

function catalog(content: Content) {
  const brief = (recs: Iterable<Rec>) => [...recs].map((r) => ({ id: r.id, name: r.name, category: r.category }))
  return {
    weapons: brief(content.weapons.values()),
    armor: brief(content.armor.values()),
    consumables: brief(content.consumables.values()),
    tools: brief(content.tools.values()),
    charas: brief(content.charas.values()),
    races: brief(content.races.values()),
    landscapes: brief(content.landscapes.values()),
    skills: brief(content.skills.values()),
    magic: brief(content.magics.values()),
    buildings: brief(content.buildings.values()),
    objects: brief(content.objects.values()),
    recipes: brief(content.recipes.values()),
    needs: brief(content.needs.values()),
    debuffs: brief(content.debuffs.values()),
    care: brief(content.care),
  }
}
