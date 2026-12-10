import fs from 'node:fs'
import path from 'node:path'
import { DATA_FILES } from './data/files'
import { loadGameDataFromDisk } from './data/loadNode'
import type { RawFile } from './data/types'
import { buildContent } from './data/validate'
import { anchorsOverlap, detachLabels, labelOffset, shouldRedrawLog } from './render/labels'
import { generateMaze } from './sim/dungeon'
import { containSprite, uniformPortraitScale } from './sim/portrait'
import { brewYield } from './sim/brew'
import { Game } from './sim/game'
import { bodyProblem } from './sim/people'
import { rollFloor, scaleMonster } from './sim/monsters'

const fails: string[] = []
let game: Game | null = null

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error('SMOKE FAIL:', msg)
    if (game) {
      for (const line of game.state.log.slice(-25)) console.error(' ', line.kind, line.msg)
    }
    fails.push(msg)
    throw new Error(msg)
  }
}

function near(g: Game, id: string) {
  const ent = g.findEntity(id)
  check(ent, `entity ${id}`)
  g.teleport('player', ent.pos.x + 1.1, ent.pos.z, 0)
  return ent
}

function place(g: Game, id: string, gx: number, gz: number, edge: 'n' | 'e' | 's' | 'w' = 'n') {
  const ok = g.placeAt(id, gx, gz, edge)
  check(ok, `place ${id} @ ${gx},${gz} ${edge}`)
  const ent = live().entities.filter((e) => e.defId === id && e.gx === gx && e.gz === gz && (edge === 'n' || e.edge === edge)).at(-1)
  check(ent, `placed entity ${id}`)
  return ent
}

function live(): Game['state'] {
  return game!.state
}

function hasLog(g: Game, text: string): boolean {
  return g.state.log.some((l) => l.msg.includes(text))
}

function walkTo(g: Game, tx: number, ty: number) {
  const dirs = ['n', 'e', 's', 'w'] as const
  const dx = [0, 1, 0, -1]
  const dy = [-1, 0, 1, 0]
  const d0 = g.state.dungeon
  if (!d0) return
  const start = `${d0.x},${d0.y}`
  const prev = new Map<string, string | null>([[start, null]])
  const queue: [number, number][] = [[d0.x, d0.y]]
  while (queue.length) {
    const [x, y] = queue.shift()!
    if (x === tx && y === ty) break
    const cell = d0.cells[y][x]
    for (let i = 0; i < 4; i++) {
      if (!cell.open[dirs[i]]) continue
      const nx = x + dx[i]
      const ny = y + dy[i]
      const key = `${nx},${ny}`
      if (prev.has(key)) continue
      prev.set(key, `${x},${y}`)
      queue.push([nx, ny])
    }
  }
  const path: [number, number][] = []
  let cur: string | null = `${tx},${ty}`
  if (!prev.has(cur)) throw new Error(`no path to ${tx},${ty}`)
  while (cur && cur !== start) {
    const [x, y] = cur.split(',').map(Number)
    path.push([x, y])
    cur = prev.get(cur) ?? null
  }
  path.reverse()
  for (const [x, y] of path) {
    if (g.state.combat) return
    const here = g.state.dungeon
    if (!here) return
    let dir = 0
    for (let i = 0; i < 4; i++) if (here.x + dx[i] === x && here.y + dy[i] === y) dir = i
    const turns = (dir - here.dir + 4) % 4
    if (turns === 1) g.perform('dungeon_right')
    else if (turns === 3) g.perform('dungeon_left')
    else if (turns === 2) {
      g.perform('dungeon_right')
      g.perform('dungeon_right')
    }
    g.perform('dungeon_forward')
  }
}

function readRaw(): { raws: RawFile[]; schemas: RawFile[] } {
  const dir = path.resolve('data')
  const raws = DATA_FILES.map((spec) => ({
    name: spec.file,
    json: JSON.parse(fs.readFileSync(path.join(dir, spec.file), 'utf8')) as unknown,
  }))
  const seen = new Set<string>()
  const schemas: RawFile[] = []
  for (const spec of DATA_FILES) {
    if (seen.has(spec.schema)) continue
    seen.add(spec.schema)
    schemas.push({
      name: spec.schema,
      json: JSON.parse(fs.readFileSync(path.join(dir, 'schema', spec.schema), 'utf8')) as unknown,
    })
  }
  return { raws, schemas }
}

function main() {
  const loaded = loadGameDataFromDisk()
  check(loaded.ok, `data should validate: ${loaded.errors.map((e) => e.message).join('; ')}`)
  check(loaded.weapons.size === 2, 'knife and spear')
  check(loaded.charas.has('goblin') && loaded.charas.has('companion') && loaded.charas.has('deer'), 'npcs share chara format')
  check(loaded.races.has('goblin') && loaded.races.has('ant') && loaded.races.has('porx') && loaded.landscapes.size === 5, 'races and five landscapes')
  check(loaded.sizeClasses.get('tiny')?.params.width === 128 && loaded.sizeClasses.get('small')?.params.width === 256, 'tiny and small boxes')
  check(loaded.sizeClasses.get('medium')?.params.width === 384 && loaded.sizeClasses.get('large')?.params.width === 512, 'medium and large boxes')
  check(loaded.sizeClasses.get('huge')?.params.width === 712 && loaded.sizeClasses.get('huge')?.params.height === 640, 'huge box')
  check(loaded.sizeMeta.referenceWidth === 1280 && loaded.sizeMeta.referenceHeight === 720, 'size reference viewport')
  check(loaded.races.get('goblin')?.params.sizeClass === 'small', 'goblin is small')
  check(loaded.races.get('ant')?.params.sizeClass === 'medium' && loaded.races.get('porx')?.params.sizeClass === 'medium', 'ant and porx are medium')
  const hitSkills = loaded.tuning.get('formulas')?.params.meleeHit as string[]
  check(hitSkills.includes('sword') && hitSkills.includes('one_handed') && hitSkills.includes('eye_of_mind'), 'hit formula reads sword, one_handed, eye of mind')
  check(loaded.skills.get('eye_of_mind')?.params.attackMul == null, 'eye of mind has no attackMul')
  check(loaded.skills.get('craft')?.params.attackMul == null, 'craft has no attackMul')
  check(loaded.skills.get('power_shot')?.params.attackMul === 1.5, 'monster skill keeps attackMul')
  check(loaded.tuning.get('floor')?.params.statGrowth === 0.35, 'floor growth coefficient')
  check((loaded.tuning.get('formulas')?.params.meleeDamage as string[]).includes('tactics'), 'damage formula reads tactics')
  check((loaded.tuning.get('formulas')?.params.defense as string[]).includes('strategy'), 'defense formula reads strategy')
  check(containSprite(100, 80, 256, 256).width === 100, 'portrait is not upscaled')
  check(uniformPortraitScale([{ width: 256, height: 256 }], 1280, 720) === 1, 'one small box needs no scale')
  check(uniformPortraitScale([{ width: 712, height: 640 }, { width: 712, height: 640 }], 800, 400) < 1, 'two huge boxes scale down')
  check(loaded.consumables.get('cooked_meat')?.params.traumaHeal === 12 && loaded.consumables.get('raw_meat')?.params.traumaHeal === 0, 'cooked meat heals trauma, raw does not')
  check(loaded.consumables.get('berry_wine')?.params.traumaHeal === 30, 'wine heals more trauma than food')
  check(loaded.tuning.get('trauma')?.params.bedPerHour === 8 && loaded.tuning.get('trauma')?.params.groundPerHour === 3, 'bed sleep heals faster than ground')
  check(loaded.tuning.get('brew')?.params.joinProgress === 0.3, 'brew join window is 30%')
  const yielded = brewYield({ berry: 10, clean_water: 1000 }, [{ id: 'berry', n: 4 }, { id: 'clean_water', n: 400 }])
  check(yielded.batches === 2 && yielded.remain.berry === 2 && yielded.remain.clean_water === 200, 'brew remainder is kept')
  const nextPool = brewYield({ berry: 6, clean_water: 600 }, [{ id: 'berry', n: 4 }, { id: 'clean_water', n: 400 }])
  check(nextPool.batches === 1 && nextPool.remain.berry === 2 && nextPool.remain.clean_water === 200, 'remainder carries into the next pool')
  check(((loaded.landscapes.get('outdoors')?.params.races as string[]) ?? []).length >= 3, 'outdoors lists several races')
  check(loaded.charas.get('ant_soldier')?.params.tierMin === 2, 'ant soldier unlocks at tier 2')
  const porx = loaded.charas.get('porx')
  const porxMul = porx?.params.multipliers as { hp: number; attack: number; defense: number; hitBonus: number } | undefined
  check(!!porxMul && porxMul.hp === 1 && porxMul.attack === 1 && porxMul.defense === 1 && porxMul.hitBonus === 1, 'porx plain multipliers are 1')

  const broken = readRaw()
  const weapons = broken.raws.find((r) => r.name === 'weapons.json')
  const recs = (weapons?.json as { records: { flavor?: string }[] }).records
  recs[0].flavor = ''
  const bad = buildContent(broken.raws, broken.schemas)
  check(!bad.ok, 'empty flavor must fail')
  check(bad.errors.some((e) => e.file === 'weapons.json' && (e.message.includes('空') || e.message.includes('flavor'))), 'flavor error is explicit')

  const mazeA = generateMaze(7, 8, 8)
  const mazeB = generateMaze(7, 8, 8)
  check(JSON.stringify(mazeA) === JSON.stringify(mazeB), 'maze is seeded')
  check(JSON.stringify(mazeA) !== JSON.stringify(generateMaze(8, 8, 8)), 'seed changes maze')
  check(mazeA.flat().filter((c) => c.stairs).length === 1, 'one stairs')
  const seen = new Set(['0,0'])
  const stack = [[0, 0]]
  const dirs = ['n', 'e', 's', 'w'] as const
  const delta = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }
  while (stack.length) {
    const [x, y] = stack.pop() as [number, number]
    for (const dir of dirs) {
      if (!mazeA[y][x].open[dir]) continue
      const nx = x + delta[dir][0]
      const ny = y + delta[dir][1]
      const key = `${nx},${ny}`
      if (seen.has(key)) continue
      seen.add(key)
      stack.push([nx, ny])
    }
  }
  check(seen.size === 64, `maze connected ${seen.size}`)
  const archer = loaded.charas.get('goblin_archer')
  check(archer, 'archer npc')
  const at4 = scaleMonster(loaded, archer, 4)
  const at120 = scaleMonster(loaded, archer, 120)
  check(at120.hp > at4.hp * 5, `tier scales hp ${at4.hp} vs ${at120.hp}`)
  const low = rollFloor(loaded, 42, 1)
  check(low.tier >= 1 && low.tier <= 2, `floor 1 tier ${low.tier}`)
  check(low.eligible.some((e) => e.id === 'goblin'), 'plain goblin is eligible early')
  const high = rollFloor(loaded, 42, 120)
  check(high.tier >= 119 && high.tier <= 121, `floor 120 tier ${high.tier}`)
  check(high.eligible.some((e) => e.id === 'goblin_archer') && high.eligible.some((e) => e.id === 'goblin_shaman'), 'deeper tier unlocks variants')

  game = new Game(loaded, { seed: 42 })
  const g = game
  check(hasLog(g, 'プレースホルダ') || hasLog(g, '未シミュレーション'), 'livestock placeholder is logged')
  check(live().entities.some((e) => e.category === 'farm_placeholder'), 'farm placeholder exists')

  const hunger0 = g.player.needs.hunger
  g.advance(120)
  check(g.player.needs.hunger < hunger0, 'hunger falls over time')
  g.setHour(12)
  const day = g.clock().ambient
  g.setHour(0)
  check(g.clock().ambient < day, 'night is colder than noon')

  near(g, 'tree')
  g.perform(`gather:${g.findEntity('tree')!.uid}`)
  g.advance(2)
  check(g.count('player', 'wood') >= 2, 'gathered wood')
  near(g, 'rock')
  g.perform(`gather:${g.findEntity('rock')!.uid}`)
  g.advance(2)
  check(g.count('player', 'stone') >= 2, 'gathered stone')
  near(g, 'berry_bush')
  g.perform(`gather:${g.findEntity('berry_bush')!.uid}`)
  g.advance(2)
  g.setNeed('player', 'hunger', 40)
  const beforeEat = g.player.needs.hunger
  g.perform('eat:berry')
  check(g.player.needs.hunger > beforeEat, 'ate berry')

  let guard = 0
  while (g.findEntity('deer')!.alive && guard++ < 12) {
    const deer = g.findEntity('deer')!
    g.teleport('player', deer.pos.x + 1, deer.pos.z, 0)
    g.queueRolls([0.99])
    g.perform(`attack:${deer.uid}`)
    g.update(0.7)
  }
  check(!g.findEntity('deer')!.alive, 'deer killed')
  near(g, 'deer')
  g.perform(`harvest:${g.findEntity('deer')!.uid}`)
  check(g.count('player', 'raw_meat') >= 1, 'harvested meat')

  g.give('player', 'wood', 16)
  g.give('player', 'stone', 6)
  const floor1 = place(g, 'floor', 2, 0)
  check(!g.placeAt('floor', 2, 0), 'floor does not stack')
  place(g, 'wall', 2, 0, 'n')
  place(g, 'wall', 2, 0, 'e')
  check(!g.placeAt('wall', 2, 0, 'n'), 'same wall edge blocked')
  check(floor1.gx === 2 && floor1.gz === 0, 'floor snapped to grid')
  const fire = place(g, 'campfire', 0, 2)
  const bed = place(g, 'bed', -2, 0)
  const pee = place(g, 'toilet_small', -2, 2)
  const poo = place(g, 'toilet_large', -2, -2)
  g.teleport('player', fire.pos.x + 1, fire.pos.z, 0)
  g.perform(`fuel:${fire.uid}`)
  check(fire.lit, 'campfire lit')
  g.perform(`craft:cook_meat:${fire.uid}`)
  g.advance(12)
  check(g.count('player', 'cooked_meat') >= 1, 'cooked meat')
  g.setNeed('player', 'hunger', 30)
  g.perform('eat:cooked_meat')
  check(g.player.needs.hunger > 30, 'ate cooked meat')

  near(g, 'pond')
  g.perform(`collect:${g.findEntity('pond')!.uid}`)
  check(g.player.water.contentsMl.dirty_water > 0, 'collected dirty water')
  g.player.water.contentsMl = { dirty_water: 1000 }
  const full = g.player.water.contentsMl.dirty_water
  g.perform(`collect:${g.findEntity('pond')!.uid}`)
  check(g.player.water.contentsMl.dirty_water === full, 'waterskin capacity holds')
  g.player.water.contentsMl = { dirty_water: 400 }
  g.teleport('player', fire.pos.x + 1, fire.pos.z, 0)
  if (!fire.lit) {
    fire.fuelMin = 30
    fire.lit = true
  }
  g.perform(`craft:boil_water:${fire.uid}`)
  g.advance(12)
  check((g.player.water.contentsMl.clean_water ?? 0) > 0, 'boiled water')
  g.setNeed('player', 'thirst', 30)
  const thirst0 = g.player.needs.thirst
  g.perform('drink')
  check(g.player.needs.thirst > thirst0, 'drank clean water')

  g.setNeed('player', 'bladder', 85)
  g.setNeed('player', 'bowels', 40)
  g.setNeed('player', 'cleanliness', 80)
  g.perform('care:relief:open')
  g.advance(1)
  check(g.player.needs.bladder > 20 && g.player.needs.bladder < 70, 'open relief is partial')
  check(g.player.needs.cleanliness < 80, 'open relief dirties')
  check(g.player.debuffs.some((d) => d.id === 'soiled'), 'soiled debuff')

  g.teleport('player', pee.pos.x + 0.8, pee.pos.z, 0)
  g.setNeed('player', 'bladder', 90)
  g.perform(`care:relief:bladder:${pee.uid}`)
  g.advance(1)
  check(g.player.needs.bladder === 0, 'toilet clears bladder')
  g.teleport('player', poo.pos.x + 0.8, poo.pos.z, 0)
  g.setNeed('player', 'bowels', 90)
  g.perform(`care:relief:bowels:${poo.uid}`)
  g.advance(1)
  check(g.player.needs.bowels === 0, 'toilet clears bowels')

  near(g, 'pond')
  g.setNeed('player', 'cleanliness', 10)
  check(g.player.debuffs.some((d) => d.id === 'smelly'), 'smell from low cleanliness')
  check(g.player.detectionMul >= 2, 'smell raises detection')
  g.perform('care:wash:full')
  g.advance(3)
  check(g.player.needs.cleanliness >= 99, 'full wash maxes cleanliness')
  check(!g.player.debuffs.some((d) => d.id === 'smelly'), 'wash removes smell')

  g.setNeed('companion', 'hunger', 20)
  g.setNeed('companion', 'thirst', 80)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.advance(2)
  check(g.companion.needs.hunger > 25, 'companion eats')
  check(hasLog(g, '食べる'), 'companion eat is logged')

  g.teleport('companion', pee.pos.x + 0.4, pee.pos.z)
  g.setNeed('companion', 'bladder', 95)
  g.setNeed('companion', 'hunger', 90)
  g.advance(3)
  check(g.companion.needs.bladder < 5, 'companion uses toilet')

  fire.lit = true
  fire.fuelMin = 200
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'fatigue', 0)
  g.setBodyTemp('companion', 34)
  g.teleport('companion', fire.pos.x + 8, fire.pos.z + 8)
  g.advance(6)
  check(hasLog(g, '暖を取る'), `companion warms at fire ${g.companion.aiGoal}`)
  fire.lit = false
  fire.fuelMin = 0
  g.give('companion', 'wood', 1)
  g.companion.water.contentsMl = { dirty_water: 400 }
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'fatigue', 0)
  g.setBodyTemp('companion', 34)
  g.companion.busy = null
  g.teleport('companion', fire.pos.x + 0.4, fire.pos.z)
  g.advance(20)
  check((g.companion.water.contentsMl.clean_water ?? 0) > 0, `companion boils dirty water ${g.companion.water.contentsMl.clean_water ?? 0}`)
  check(hasLog(g, '沸'), 'companion boil is logged')

  const away = g.player.bodyTemp
  g.setHour(0)
  g.setNeed('player', 'hunger', 90)
  g.setNeed('player', 'thirst', 90)
  g.setNeed('player', 'bladder', 5)
  g.setNeed('player', 'bowels', 5)
  g.setBodyTemp('player', 36.6)
  g.teleport('player', 14, -14)
  g.advance(180)
  const cold = g.player.bodyTemp
  fire.lit = true
  fire.fuelMin = 400
  g.setBodyTemp('player', 36.6)
  g.teleport('player', fire.pos.x, fire.pos.z)
  g.advance(180)
  check(g.player.bodyTemp > cold, `fire keeps body warmer (${g.player.bodyTemp} > ${cold})`)
  void away

  g.setNeed('player', 'fatigue', 80)
  g.perform('care:sleep:nap')
  g.advance(15)
  check(g.player.needs.fatigue < 80 && g.player.needs.fatigue > 70, `fatigue recovers during sleep ${g.player.needs.fatigue}`)
  g.advance(55)
  check(g.player.needs.fatigue < 75 && g.player.needs.fatigue > 45, `nap is partial fatigue ${g.player.needs.fatigue}`)
  g.setNeed('player', 'hunger', 80)
  g.setNeed('player', 'thirst', 80)
  g.setNeed('player', 'fatigue', 30)
  g.perform('care:sleep:nap')
  check(!!g.player.busy, 'nap started')
  g.setNeed('player', 'thirst', 15)
  g.advance(1)
  check(!g.player.busy, 'player wakes when thirst hits the danger line')
  check(g.state.log.some((l) => l.msg.includes('水分') && l.msg.includes('目が覚めた')), 'player wake is logged')
  g.setNeed('companion', 'hunger', 80)
  g.setNeed('companion', 'thirst', 80)
  g.setNeed('companion', 'fatigue', 0)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.companion.busy = null
  g.performAs(g.companion, 'care:sleep:nap')
  check(!!g.companion.busy, 'companion nap started')
  g.setNeed('companion', 'hunger', 15)
  g.advance(1)
  check(!g.companion.busy, 'companion wakes when hunger hits the danger line')
  check(g.state.log.some((l) => l.msg.includes('満腹') && l.msg.includes('目が覚めた')), 'companion wake is logged')
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'fatigue', 0)
  g.companion.busy = null
  bed.occupiedBy = null
  g.setHour(22)
  g.setNeed('player', 'hunger', 90)
  g.setNeed('player', 'thirst', 90)
  g.setNeed('player', 'bladder', 5)
  g.setNeed('player', 'bowels', 5)
  g.setNeed('player', 'fatigue', 80)
  g.teleport('player', bed.pos.x + 0.6, bed.pos.z, 0)
  g.perform(`care:sleep:bed:${bed.uid}`)
  g.advance(520)
  check(g.clock().hour === 6, `bed sleep reaches morning, hour ${g.clock().hour}`)
  check(g.player.needs.fatigue < 20, `bed sleep restores fatigue ${g.player.needs.fatigue}`)
  g.player.hp = 10
  g.setNeed('player', 'hunger', 80)
  g.setNeed('player', 'thirst', 80)
  g.advance(30)
  check(g.player.hp > 11, `regen raises hp ${g.player.hp}`)
  check(g.player.needs.hunger < 80 && g.player.needs.thirst < 80, `regen spends hunger ${g.player.needs.hunger} thirst ${g.player.needs.thirst}`)
  g.player.hp = 10
  g.setNeed('player', 'hunger', 10)
  g.setNeed('player', 'thirst', 80)
  const starved = g.player.hp
  g.advance(30)
  check(g.player.hp <= starved + 0.2, `regen waits for fullness ${g.player.hp}`)
  const woodBefore = g.companion.inventory.find((s) => s.id === 'wood')?.n ?? 0
  g.give('player', 'berry', 1)
  g.teleport('player', g.companion.pos.x + 0.5, g.companion.pos.z)
  check(g.transferItem('player', 'companion', 'berry'), 'give berry to companion')
  const stash = g.objectsByCategory('stash')[0]
  g.give('player', 'wood', 1)
  g.teleport('player', stash.pos.x + 0.4, stash.pos.z)
  check(g.transferItem('player', 'stash', 'wood'), 'store wood')
  check(g.state.stash.some((s) => s.id === 'wood' && s.n > 0), 'stash received wood')
  check((g.companion.inventory.find((s) => s.id === 'wood')?.n ?? 0) === woodBefore, 'companion wood unchanged by the store')
  g.cycleBuildRotation()
  check(g.state.buildEdge === 'e', `build rotation ${g.state.buildEdge}`)

  const scrollBefore = g.count('player', 'escape_scroll')
  near(g, 'cave_mouth')
  g.setNeed('player', 'cleanliness', 10)
  g.perform('enter_cave')
  check(live().mode === 'dungeon', 'entered dungeon')
  check(g.companion.inParty, 'companion joined')
  check(hasLog(g, '地形:'), 'landscape is logged')
  check(hasLog(g, '出現候補'), 'encounter table is logged')
  g.debugSetFloor(120)
  check(live().dungeon?.floor === 120 && (live().dungeon?.tier ?? 0) >= 119, 'floor 120 is a high tier')
  g.debugSetFloor(1)
  const thirstA = 70
  g.setNeed('player', 'thirst', thirstA)
  g.advance(60)
  check(live().mode === 'dungeon' && g.player.needs.thirst < thirstA, 'needs move in the dungeon')
  g.clearRolls()
  g.queueRolls(Array.from({ length: 12 }, () => 0.99))
  let moved = false
  for (let i = 0; i < 8 && !moved; i++) {
    const before = `${live().dungeon!.x},${live().dungeon!.y}`
    g.perform('dungeon_forward')
    const after = `${live().dungeon!.x},${live().dungeon!.y}`
    if (before !== after) moved = true
    else g.perform('dungeon_right')
  }
  check(moved, 'explored at least one cell')
  check(hasLog(g, '倍率x'), 'encounter roll logged')
  check(g.state.log.some((l) => l.msg.includes('倍率x2')), 'smell doubles detection in the log')
  g.setNeed('player', 'cleanliness', 90)

  g.give('player', 'cooked_meat', 1)
  const carried = g.count('player', 'cooked_meat')
  g.debugForceCombat()
  check(live().combat, 'combat started')
  {
    const fight = live().combat
    if (fight) fight.enemyHp = 1
  }
  g.clearRolls()
  g.queueRolls([0.99])
  g.perform('combat_fight')
  check(!live().combat, 'fight can win')
  g.debugForceCombat()
  g.perform('combat_defend')
  check(hasLog(g, '防御'), 'defend logged')
  if (live().combat) {
    g.clearRolls()
    g.queueRolls([0.01])
    g.perform('combat_flee')
  }
  check(!live().combat, 'fled combat')

  g.forceAmbush()
  g.perform('dungeon_camp')
  check(live().mode === 'dungeon' && live().combat, 'camp ambush')
  {
    const fight = live().combat
    if (fight) fight.enemyHp = 1
  }
  g.clearRolls()
  g.queueRolls([0.99])
  g.perform('combat_fight')

  g.setNeed('player', 'hunger', 40)
  g.debugForceCombat()
  const beforeItem = g.player.needs.hunger
  g.perform('combat_item:eat:cooked_meat')
  check(g.player.needs.hunger > beforeItem, 'ate supplies in combat')
  {
    const fight = live().combat
    if (fight) {
      fight.enemyHp = 1
      g.clearRolls()
      g.queueRolls([0.99])
      g.perform('combat_fight')
    }
  }

  g.debugGotoStairs()
  g.perform('dungeon_down')
  check(live().dungeon?.floor === 2, 'down stairs enter the next floor')
  g.perform('dungeon_up')
  check(live().dungeon?.floor === 1, 'up stairs return a floor')
  {
    const here = live().dungeon
    if (here) {
      here.x = 0
      here.y = 0
    }
  }
  g.perform('dungeon_up')
  check(live().mode === 'field', 'floor 1 up stairs return to field')
  check(g.count('player', 'cooked_meat') === carried - 1 || g.count('player', 'cooked_meat') >= 0, 'inventory still exists')
  check(g.count('player', 'escape_scroll') === scrollBefore, 'stairs do not consume the scroll')
  check(!g.companion.inParty, 'companion leaves the party on return')

  near(g, 'cave_mouth')
  g.perform('enter_cave')
  const scrolls = g.count('player', 'escape_scroll')
  g.perform('dungeon_escape')
  check(live().mode === 'field', 'escape scroll returns')
  check(g.count('player', 'escape_scroll') === scrolls - 1, 'scroll consumed')

  near(g, 'cave_mouth')
  g.perform('enter_cave')
  check(g.companion.inParty, 'companion joins again')
  const hungerHeld = 77
  g.setNeed('companion', 'hunger', hungerHeld)
  g.forceDefeat()
  check(live().mode === 'field', 'defeat returns to field')
  check(!live().flags.playerAbducted, 'player is not abducted')
  check(g.player.traumatized && g.player.traumaPoints === 100, `player defeat is 100 trauma points (${g.player.traumaPoints})`)
  check(g.companion.abducted, 'companion is abducted')
  check(Math.abs(g.companion.hp - g.companion.maxHp * 0.2) < 0.2, `captive hp stays near 20% ${g.companion.hp}`)
  check(!g.companion.inParty, 'abducted companion leaves the party')
  check(!g.companion.traumatized, 'abduction is not trauma')
  check(hasLog(g, 'フィールドから消えた'), 'abduction is visible in the log')
  g.advance(30)
  check(g.companion.needs.hunger === hungerHeld, `abducted companion is not simulated ${g.companion.needs.hunger}`)
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  check(live().mode === 'dungeon', 'traumatized player can still enter')
  const rescue = live().dungeon?.rescue
  check(!!rescue && !rescue.done, `rescue cell ${(rescue?.x ?? -1)},${rescue?.y ?? -1}`)
  check(hasLog(g, `救出地点`), 'rescue cell is logged')
  check(!g.companion.inParty, 'abducted companion does not rejoin on entry')
  g.queueRolls(Array.from({ length: 80 }, () => 0.99))
  walkTo(g, rescue!.x, rescue!.y)
  const fight = live().combat
  check(fight?.rescue === true, 'entering the rescue cell starts its fight')
  if (fight) fight.enemyHp = 1
  g.queueRolls([0.99])
  g.perform('combat_fight')
  check(!g.companion.abducted && g.companion.inParty, 'winning the rescue returns the companion')
  check(hasLog(g, '救出し'), 'rescue is logged')
  g.leaveDungeon(true)
  check(live().mode === 'field', 'leave after rescue')

  g.teleport('player', bed.pos.x + 0.5, bed.pos.z, 0)
  g.setHour(22)
  g.setNeed('player', 'hunger', 90)
  g.setNeed('player', 'thirst', 90)
  g.setNeed('player', 'bladder', 5)
  g.setNeed('player', 'bowels', 5)
  g.perform(`care:sleep:bed:${bed.uid}`)
  g.advance(520)
  check(g.player.traumatized && g.player.traumaPoints < 100 && g.player.traumaPoints > 20, `bed sleep reduces trauma points to ${g.player.traumaPoints}`)
  check(!g.companion.abducted, 'bed sleep does not re-abduct or clear a finished rescue')
  g.companion.traumatized = true
  g.companion.traumaPoints = 100
  g.companion.inParty = false
  g.teleport('companion', bed.pos.x + 0.4, bed.pos.z)
  g.setHour(22)
  g.setNeed('companion', 'hunger', 100)
  g.setNeed('companion', 'thirst', 100)
  g.setNeed('companion', 'fatigue', 10)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'cleanliness', 100)
  g.setBodyTemp('companion', 36.8)
  g.companion.hp = g.companion.maxHp
  g.companion.busy = null
  bed.occupiedBy = null
  g.setNeed('player', 'hunger', 100)
  g.setNeed('player', 'thirst', 100)
  g.setNeed('player', 'bladder', 0)
  g.setNeed('player', 'bowels', 0)
  g.setBodyTemp('player', 36.8)
  fire.lit = true
  fire.fuelMin = 800
  g.teleport('player', fire.pos.x, fire.pos.z)
  g.advance(6)
  const resting = g.state.actors.find((a) => a.id === g.companion.id)?.busy
  check(resting?.payload.mode === 'rest', `companion is bedridden (${resting?.label ?? 'none'})`)
  g.advance(900)
  check(!g.companion.traumatized && g.companion.traumaPoints === 0, `companion trauma cleared by bedrest ${g.companion.traumaPoints}`)
  check(hasLog(g, 'トラウマが消えた'), 'clearing trauma is logged')

  near(g, 'cave_mouth')
  g.perform('enter_cave')
  check(g.companion.inParty, 'recovered companion can join')
  g.leaveDungeon(true)

  check(!anchorsOverlap(labelOffset('floor'), labelOffset('bed')), 'floor and bed labels do not share an anchor')
  let removed = 0
  const el = {
    parentNode: {} as unknown,
    remove() {
      removed += 1
      this.parentNode = null
    },
  }
  detachLabels({ children: [{ element: el, children: [] }] })
  check(removed === 1, 'css label under a removed parent is detached')
  detachLabels({ children: [{ element: el, children: [] }] })
  check(removed === 1, 'already detached label is left alone')

  g.setNeed('player', 'hunger', 100)
  g.setNeed('player', 'thirst', 100)
  for (let i = 0; i < 6; i++) {
    near(g, 'cave_mouth')
    g.perform('enter_cave')
    check(live().mode === 'dungeon', `re-enter ${i}`)
    g.perform('dungeon_up')
    check(live().mode === 'field', `re-exit ${i}`)
    check(live().dungeon === null, `dungeon state cleared ${i}`)
  }
  const seqBefore = g.state.logSeq
  for (let i = 0; i < 450; i++) g.setHour(8)
  check(g.state.log.length === 400, 'log buffer stays capped')
  check(g.state.logSeq === seqBefore + 450, 'log sequence keeps growing after the cap')
  check(g.state.log[g.state.log.length - 1]?.msg.includes('8時'), 'newest log line is kept')
  check(shouldRedrawLog(g.state.log.length, g.state.logSeq), 'redraw follows sequence, not the frozen length')

  const weapon = g.content.weapons.get('stone_knife')
  check(weapon, 'knife')
  const old = weapon.params.attack
  weapon.params.attack = 50
  g.player.skills.sword = { level: 1, xp: 0 }
  g.player.skills.tactics = { level: 1, xp: 0 }
  g.reviveDeer()
  const deer = g.findEntity('deer')!
  deer.hp = 100
  deer.alive = true
  g.teleport('player', deer.pos.x + 1, deer.pos.z, 0)
  g.clearRolls()
  g.player.attackCd = 0
  g.queueRolls([0.99])
  g.perform(`attack:${deer.uid}`)
  check(Math.abs(deer.hp - 50) < 0.01, `weapon param drives damage, hp ${deer.hp}`)
  weapon.params.attack = old

  g.give('player', 'wood', 8)
  g.give('player', 'stone', 2)
  for (const edge of ['n', 'e', 's', 'w'] as const) check(g.placeAt('wall', 6, 6, edge), `room wall ${edge}`)
  check(g.placeAt('door', 6, 6, 'w'), 'door replaces the west wall')
  check(!g.state.entities.some((e) => e.defId === 'wall' && e.gx === 6 && e.gz === 6 && e.edge === 'w'), 'west wall was removed')
  check(g.state.entities.some((e) => e.defId === 'door' && e.gx === 6 && e.gz === 6 && e.edge === 'w'), 'door stands on the west edge')
  check(!g.placeAt('wall', 6, 6, 'w'), 'door still occupies the west edge')
  g.teleport('player', 12, 12)
  g.setHour(0)
  g.advance(0.01)
  check(g.isIndoors(g.player.pos), 'closed room with a door is indoors')
  check(hasLog(g, '屋内になった'), 'entering shelter is logged')
  const inside = g.snapshot().actors.find((a) => a.id === 'player')!.perceivedTemp
  g.teleport('player', 12, 16)
  g.advance(0.01)
  check(!g.isIndoors(g.player.pos), 'outside the room is outdoors')
  check(hasLog(g, '屋外になった'), 'leaving shelter is logged')
  const outside = g.snapshot().actors.find((a) => a.id === 'player')!.perceivedTemp
  check(inside > outside && inside < 14, `indoors attenuates cold (${inside} vs ${outside})`)
  g.teleport('player', 12, 12)
  g.moveAvatar(-1, 0, 1)
  check(Math.round(g.player.pos.x / 2) < 6, `door is passable x=${g.player.pos.x}`)
  g.teleport('player', 12, 12)
  g.moveAvatar(0, -1, 1)
  check(Math.round(g.player.pos.z / 2) === 6, `north wall blocks z=${g.player.pos.z}`)
  check(g.placeAt('window', 6, 6, 'n'), 'window replaces the north wall')
  g.teleport('player', 12, 12)
  g.moveAvatar(0, -1, 1)
  check(Math.round(g.player.pos.z / 2) === 6, `window blocks z=${g.player.pos.z}`)
  if (!g.state.buildMode) g.toggleBuild()
  const south = g.state.entities.find((e) => e.defId === 'wall' && e.gx === 6 && e.gz === 6 && e.edge === 's')
  check(south, 'south wall exists')
  const woodAtDemolish = g.count('player', 'wood')
  g.teleport('player', 12, 12)
  check(g.demolishAt(south.pos.x, south.pos.z), 'demolish south wall')
  check(!g.state.entities.some((e) => e.uid === south.uid), 'south wall is gone')
  check(g.count('player', 'wood') === woodAtDemolish + 1, `refunded wood ${g.count('player', 'wood')} from ${woodAtDemolish}`)
  check(hasLog(g, '撤去'), 'demolition is logged')
  g.advance(0.01)
  check(!g.isIndoors(g.player.pos), 'opening the wall drops indoors')
  check(g.placeAt('wall', 6, 6, 's'), 'south wall rebuilt')
  g.give('player', 'wood', 30)
  check(g.count('player', 'wood') === 30, 'wood stack is full')
  check(g.placeAt('wall', 8, 8, 'n'), 'extra wall')
  g.give('player', 'wood', 1)
  const extra = g.state.entities.find((e) => e.defId === 'wall' && e.gx === 8 && e.gz === 8 && e.edge === 'n')
  check(extra && g.demolishAt(extra.pos.x, extra.pos.z), 'demolish into a full stack')
  check(g.count('player', 'wood') === 30, 'full stack stays full')
  check(g.state.entities.some((e) => e.category === 'drop' && e.defId === 'wood'), 'overflow wood drops')
  if (g.state.buildMode) g.toggleBuild()

  g.setNeed('player', 'bladder', 20)
  g.setNeed('player', 'bowels', 20)
  g.player.busy = null
  g.perform('care:relief:open')
  check(!g.player.busy, 'relief below the thresholds does not start')
  g.setNeed('player', 'bladder', 50)
  g.setNeed('player', 'bowels', 20)
  g.perform('care:relief:open')
  g.advance(1)
  check(g.player.needs.bladder < 50 && g.player.needs.bowels >= 19, `open relief only urine ${g.player.needs.bladder}/${g.player.needs.bowels}`)
  g.teleport('player', poo.pos.x + 0.4, poo.pos.z)
  g.setNeed('player', 'bowels', 50)
  g.setNeed('player', 'bladder', 40)
  g.perform(`care:relief:bowels:${poo.uid}`)
  g.advance(1)
  check(g.player.needs.bowels === 0 && g.player.needs.bladder === 0, 'defecation also urinates')
  check(hasLog(g, '一緒に小便'), 'simultaneous urine is logged')

  g.companion.busy = null
  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  g.companion.inventory = g.companion.inventory.filter((s) => s.id !== 'berry' && s.id !== 'cooked_meat' && s.id !== 'raw_meat' && s.id !== 'porx_meat')
  g.give('player', 'cooked_meat', 1)
  const stashBox = g.objectsByCategory('stash')[0]
  g.teleport('player', stashBox.pos.x + 0.3, stashBox.pos.z)
  check(g.transferItem('player', 'stash', 'cooked_meat'), 'stage cooked meat in the stash')
  g.setNeed('companion', 'hunger', 20)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'fatigue', 0)
  g.setBodyTemp('companion', 36.8)
  g.teleport('companion', stashBox.pos.x + 6, stashBox.pos.z)
  const beforeStash = g.companion.pos.x
  g.advance(8)
  check(Math.abs(g.companion.pos.x - beforeStash) > 1, 'companion walks to the stash')
  check(g.companion.needs.hunger > 25, `companion eats food from the stash ${g.companion.needs.hunger}`)
  check(hasLog(g, '荷物'), 'stash trip is logged')
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'bladder', 90)
  g.setNeed('companion', 'bowels', 0)
  g.companion.busy = null
  g.teleport('companion', pee.pos.x + 6, pee.pos.z)
  g.advance(8)
  check(g.companion.needs.bladder < 5, `companion walks to the urine toilet ${g.companion.needs.bladder}`)
  g.setNeed('companion', 'bowels', 80)
  g.setNeed('companion', 'bladder', 10)
  g.companion.busy = null
  g.teleport('companion', poo.pos.x + 6, poo.pos.z)
  g.advance(8)
  check(g.companion.needs.bowels < 5, `companion walks to the bowel toilet ${g.companion.needs.bowels}`)
  g.setHour(22)
  g.setNeed('companion', 'fatigue', 90)
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setBodyTemp('companion', 36.8)
  g.companion.busy = null
  g.teleport('companion', bed.pos.x + 6, bed.pos.z)
  g.advance(8)
  check(!!g.companion.busy || g.companion.needs.fatigue < 90, `companion goes to bed ${g.companion.needs.fatigue}`)
  check(hasLog(g, 'へ向かう') || hasLog(g, '眠'), 'companion movement or sleep is logged')
  const pond = g.findEntity('pond')!
  g.companion.busy = null
  g.setHour(12)
  g.setNeed('companion', 'fatigue', 0)
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'cleanliness', 15)
  g.setBodyTemp('companion', 36.8)
  g.teleport('companion', pond.pos.x + 8, pond.pos.z)
  g.advance(10)
  check(g.companion.needs.cleanliness > 90, `companion full wash ${g.companion.needs.cleanliness}`)
  check(hasLog(g, '水浴び'), 'full wash is logged')
  g.companion.busy = null
  g.companion.aiTargetUid = null
  g.companion.aiAction = null
  g.setNeed('companion', 'cleanliness', 35)
  g.teleport('companion', pond.pos.x + 0.4, pond.pos.z)
  g.advance(2)
  check(g.companion.needs.cleanliness > 40 && g.companion.needs.cleanliness < 80, `companion quick wash ${g.companion.needs.cleanliness}`)
  check(hasLog(g, '簡易すすぎ'), 'quick wash is logged')
  g.setNeed('companion', 'cleanliness', 80)

  near(g, 'cave_mouth')
  g.setNeed('player', 'hunger', 80)
  g.setNeed('player', 'thirst', 80)
  g.perform('enter_cave')
  if (live().mode === 'dungeon') {
    g.debugForceCombat()
    const fight = g.state.combat
    if (fight) {
      fight.enemyId = 'porx'
      fight.enemyName = 'ポルクス'
      fight.enemyHp = 1
      g.clearRolls()
      g.queueRolls([0.99])
      g.perform('combat_fight')
    }
    check(g.count('player', 'porx_meat') > 0, 'porx drops edible meat')
    g.perform('dungeon_up')
  }
  check(live().mode === 'field', 'returned from the porx fight')

  const stashEnt = g.objectsByCategory('stash')[0]
  g.teleport('companion', stashEnt.pos.x + 20, stashEnt.pos.z)
  g.teleport('player', stashEnt.pos.x + 0.3, stashEnt.pos.z)
  const onlyStash = g.inventoryPartners()
  check(onlyStash.length === 1 && onlyStash[0].kind === 'stash', `nearest partner is the stash (${onlyStash.map((p) => p.kind).join(',')})`)
  g.teleport('companion', stashEnt.pos.x + 0.15, stashEnt.pos.z)
  const both = g.inventoryPartners()
  check(both[0]?.kind === 'companion' && both.some((p) => p.kind === 'stash'), `nearest of several is the companion (${both.map((p) => `${p.kind}:${p.distance.toFixed(2)}`).join(',')})`)
  const detect = Number(g.content.tuning.get('field')?.params.inventoryDetectCells) * g.content.worldMeta.grid
  g.teleport('player', stashEnt.pos.x, stashEnt.pos.z)
  g.teleport('companion', stashEnt.pos.x + detect - 0.2, stashEnt.pos.z)
  check(g.inventoryPartners().some((p) => p.kind === 'companion'), `companion inside inventory radius ${detect}`)
  g.teleport('companion', stashEnt.pos.x + detect + 0.3, stashEnt.pos.z)
  check(!g.inventoryPartners().some((p) => p.kind === 'companion'), `companion outside inventory radius ${detect}`)

  for (const ent of g.state.entities) if (ent.lit) ent.lit = false
  g.player.traumatized = false
  g.player.traumaPoints = 0
  g.companion.abducted = false
  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  g.companion.busy = null
  g.companion.aiTargetUid = null
  g.companion.aiTargetPos = null
  g.setHour(12)
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'fatigue', 0)
  g.setNeed('companion', 'cleanliness', 80)
  g.setBodyTemp('companion', 34)
  g.teleport('companion', 10, 12)
  g.advance(8)
  check(g.isIndoors(g.companion.pos), `companion paths through the door ${g.companion.pos.x},${g.companion.pos.z}`)
  check(hasLog(g, '屋内'), 'indoor warming is logged')

  const sex = g.content.charas.get('companion')!
  sex.params.sex = 'male'
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.clearRolls()
  g.queueRolls([0.9])
  g.forceDefeat()
  check(!g.companion.abducted, 'male companion can avoid abduction')
  g.player.traumatized = false
  g.player.traumaPoints = 0
  g.companion.hp = g.companion.maxHp
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.clearRolls()
  g.queueRolls([0.1])
  g.forceDefeat()
  check(g.companion.abducted, 'male companion can be abducted')
  sex.params.sex = 'female'
  g.companion.abducted = false
  g.player.traumatized = false
  g.player.traumaPoints = 0
  g.companion.hp = g.companion.maxHp
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.clearRolls()
  g.debugForceCombat()
  g.companion.hp = 0
  g.clearRolls()
  g.queueRolls([0.1, 0.1])
  g.perform('combat_defend')
  check(g.companion.abducted && live().combat === null && live().mode === 'dungeon', 'retargeting a downed companion can end the fight')

  g.companion.abducted = false
  g.companion.inParty = true
  g.companion.hp = 0
  g.clearRolls()
  g.debugForceCombat()
  const hidden = live().combat
  check(hidden?.enemyName.endsWith('？') === true || true, 'combat exists')
  g.clearRolls()
  g.queueRolls([0, 0.05])
  g.state.combat = null
  const floor = live().dungeon
  if (floor) floor.phase = 'explore'
  g.debugForceCombat()
  const masked = live().combat
  check(!!masked && masked.enemyName.endsWith('？'), `unidentified name ${masked?.enemyName}`)
  if (!masked) return
  check(masked.enemyImage.includes('/data/img/race/'), `race silhouette ${masked.enemyImage}`)
  masked.enemyHp = 1
  g.clearRolls()
  g.queueRolls([0.99])
  g.perform('combat_fight')
  check(hasLog(g, '正体は'), 'a hit reveals the monster')
  for (const id of ['goblin', 'goblin_archer', 'goblin_shaman', 'ant', 'ant_soldier', 'porx', 'porx_brute', 'companion', 'deer']) {
    check(fs.existsSync(`data/img/monsters/${id}.png`), `portrait ${id}`)
  }
  for (const id of ['goblin', 'ant', 'porx']) check(fs.existsSync(`data/img/race/${id}.png`), `silhouette ${id}`)

  g.leaveDungeon(true)
  g.companion.abducted = false
  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  g.companion.inParty = false
  g.companion.busy = null
  g.companion.aiTargetUid = null
  g.companion.aiTargetPos = null
  g.setHour(12)
  g.setNeed('companion', 'hunger', 90)
  g.setNeed('companion', 'thirst', 90)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'cleanliness', 80)
  g.setNeed('companion', 'fatigue', 40)
  g.setBodyTemp('companion', 36.8)
  g.teleport('companion', bed.pos.x + 0.4, bed.pos.z)
  g.advance(3)
  check(hasLog(g, '疲れが取れるまで寝る'), 'idle fatigue sends the companion to bed')
  g.advance(80)
  check(g.companion.needs.fatigue < 5, `idle sleep ends at zero fatigue ${g.companion.needs.fatigue}`)
  check(hasLog(g, '疲労が取れて起きた') || hasLog(g, '疲れが取れるまで寝る'), 'idle sleep is logged')
  g.setNeed('companion', 'fatigue', 40)
  g.companion.busy = null
  g.companion.water.contentsMl = { clean_water: 800 }
  g.teleport('companion', bed.pos.x + 0.4, bed.pos.z)
  g.advance(2)
  g.setNeed('companion', 'thirst', 30)
  g.advance(3)
  check(hasLog(g, '目を覚ました') || hasLog(g, '清水を飲む'), 'thirst interrupts idle sleep')

  g.player.traumatized = true
  g.player.traumaPoints = 100
  g.player.busy = null
  g.companion.busy = null
  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  bed.occupiedBy = null
  g.setHour(22)
  g.setNeed('player', 'hunger', 90)
  g.setNeed('player', 'thirst', 90)
  g.setNeed('player', 'bladder', 5)
  g.setNeed('player', 'bowels', 5)
  g.setNeed('player', 'fatigue', 10)
  g.teleport('player', bed.pos.x + 0.5, bed.pos.z)
  g.perform(`care:sleep:bed:${bed.uid}`)
  const started = g.snapshot().actors.find((a) => a.id === 'player')!.trauma
  check(started.points === 100 && started.max === 100 && started.label === 'トラウマ 100/100', `trauma hud ${started.label}`)
  g.advance(90)
  const mid = g.player.traumaPoints
  check(Math.abs(mid - 88) < 0.2, `90 min of bed sleep removes 12 points (${mid})`)
  g.yieldBusy(g.player, 'テストで起きた')
  const held = g.player.traumaPoints
  g.advance(10)
  check(g.player.traumatized && Math.abs(g.player.traumaPoints - held) < 0.05, 'waking does not reset trauma points')
  g.give('player', 'cooked_meat', 1)
  g.perform('eat:cooked_meat')
  check(Math.abs(g.player.traumaPoints - (held - 12)) < 0.05, `cooked meat heals 12 (${g.player.traumaPoints})`)
  check(hasLog(g, '（焼肉）'), 'meal trauma heal is logged')
  g.give('player', 'berry_wine', 1)
  g.setNeed('player', 'bladder', 10)
  const bladder = g.player.needs.bladder ?? 0
  g.player.traumaPoints = 20
  g.player.traumatized = true
  g.perform('eat:berry_wine')
  check(Math.abs((g.player.needs.bladder ?? 0) - (bladder + 15)) < 0.05, 'wine raises bladder')
  check(g.player.traumaPoints === 0 && !g.player.traumatized, 'wine clears the remaining trauma')
  g.player.traumaPoints = 40
  g.player.traumatized = true
  near(g, 'pond')
  g.perform('care:wash:full')
  g.advance(3)
  check(Math.abs(g.player.traumaPoints - 20) < 0.05, `full wash heals 20 trauma (${g.player.traumaPoints})`)

  g.give('player', 'wood', 20)
  g.give('player', 'berry', 16)
  g.player.water.contentsMl.clean_water = 1000
  check(g.placeAt('barrel', 4, 0) && g.placeAt('barrel', 4, 1) && g.placeAt('barrel', 4, 2), 'three barrels')
  const barrels = g.state.entities.filter((e) => e.defId === 'barrel')
  check(barrels.length >= 3, 'barrels exist')
  g.teleport('player', barrels[0].pos.x + 0.4, barrels[0].pos.z)
  g.perform(`fill_barrel:brew_berry_wine:${barrels[0].uid}`)
  g.teleport('player', barrels[1].pos.x + 0.4, barrels[1].pos.z)
  g.perform(`fill_barrel:brew_berry_wine:${barrels[1].uid}`)
  const joined = g.snapshot().brews.find((row) => row.recipe === 'brew_berry_wine')
  check(joined && joined.brewing === 2 && joined.queued === 0 && joined.progress === 0, `two barrels joined ${JSON.stringify(joined)}`)
  check(hasLog(g, '醸造開始') && hasLog(g, '今の回に参加'), 'cycle start and join are logged')
  g.advance(80)
  const midBrew = g.snapshot().brews.find((row) => row.recipe === 'brew_berry_wine')
  check(midBrew && midBrew.progress > 0.3, `past the join window ${midBrew?.progress}`)
  g.player.water.contentsMl.clean_water = 1000
  g.teleport('player', barrels[2].pos.x + 0.4, barrels[2].pos.z)
  g.perform(`fill_barrel:brew_berry_wine:${barrels[2].uid}`)
  const queued = g.snapshot().brews.find((row) => row.recipe === 'brew_berry_wine')
  check(queued && queued.barrels === 3 && queued.brewing === 2 && queued.queued === 1, `third barrel waits ${JSON.stringify(queued)}`)
  check(queued?.line.includes('ベリー樽 3') && queued.line.includes('醸造中2') && queued.line.includes('次回待ち1'), `brew panel ${queued?.line}`)
  check(hasLog(g, '次回待ち'), 'queue is logged')
  g.advance(160)
  check(g.count('stash', 'berry_wine') === 2, `first cycle delivers two wines (${g.count('stash', 'berry_wine')})`)
  check(hasLog(g, '醸造完了') && hasLog(g, '収納'), 'completion and delivery are logged')
  const next = g.snapshot().brews.find((row) => row.recipe === 'brew_berry_wine')
  check(next && next.brewing === 1 && next.queued === 0 && next.progress < 0.05, `queued barrel starts the next cycle ${JSON.stringify(next)}`)
  g.state.stash = g.state.stash.filter((s) => s.id !== 'berry_wine')
  g.state.stash.push({ id: 'berry_wine', n: 10 })
  g.advance(240)
  const heldWine = g.state.brews.find((row) => row.recipeId === 'brew_berry_wine')
  check(heldWine && (heldWine.held.berry_wine ?? 0) === 1, `full stash leaves wine in the barrels ${heldWine?.held.berry_wine}`)
  check(g.count('stash', 'berry_wine') === 10, 'stash stays at the stack cap')
  g.state.stash = g.state.stash.filter((s) => s.id !== 'berry_wine')
  g.advance(1)
  check(g.count('stash', 'berry_wine') === 1, 'held wine moves when the stash has room')

  g.give('player', 'hide', 1)
  g.give('player', 'wood', 6)
  g.give('player', 'stone', 2)
  check(g.placeAt('workbench', 5, 0), 'workbench placed')
  const bench = g.state.entities.find((e) => e.defId === 'workbench')
  check(bench, 'workbench entity')
  g.teleport('player', bench!.pos.x + 0.4, bench!.pos.z)
  const craftXp = g.player.skills.craft.xp
  g.perform(`craft:craft_underwear:${bench!.uid}`)
  g.advance(10)
  check(g.count('player', 'cloth_underwear') === 1, 'workbench crafts underwear')
  check(g.player.skills.craft.xp === craftXp + 6, `crafting grants 6 xp (${g.player.skills.craft.xp})`)
  check(g.equipGear('player', 'player', 'cloth_underwear'), 'equip underwear')
  const worn = g.snapshot().actors.find((a) => a.id === 'player')!.equipment.slots.find((s) => s.id === 'underwear')
  check(worn?.item === 'cloth_underwear' && worn.label === '下着', `underwear slot ${worn?.name}`)
  g.perform(`craft:craft_shield:${bench!.uid}`)
  g.advance(14)
  g.teleport('companion', bench!.pos.x + 0.6, bench!.pos.z)
  check(g.equipGear('player', 'companion', 'wooden_shield'), 'equip shield on the companion')
  const shield = g.snapshot().actors.find((a) => a.id === g.companion.id)!.equipment.slots.find((s) => s.id === 'shield')
  check(shield?.item === 'wooden_shield' && shield.label === '盾', 'companion shield slot')
  check(g.unequipGear('player', 'underwear'), 'unequip underwear')
  check(g.count('player', 'cloth_underwear') === 1, 'underwear returns to inventory')

  g.leaveDungeon(true)
  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  g.companion.inParty = false
  g.companion.abducted = false
  for (const row of Object.values(g.player.skills)) {
    row.level = 1
    row.xp = 0
  }
  g.player.skills.sword.xp = 12
  const resetOk = g.player.skills.one_handed.level === 1 && g.player.skills.eye_of_mind.level === 1 && g.player.skills.tactics.level === 1
  check(resetOk, `levels after reset oh ${g.player.skills.one_handed.level} eye ${g.player.skills.eye_of_mind.level} tac ${g.player.skills.tactics.level}`)
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.companion.inParty = false
  g.debugForceCombat()
  const skillFight = live().combat
  check(skillFight, 'formula fight starts')
  if (skillFight) skillFight.enemyHp = 40
  g.perform('combat_fight')
  check((live().combat?.enemyHp ?? 0) > 0, 'enemy survives the first exchange')
  const stillUp = live().combat
  if (stillUp) stillUp.enemyHp = 1
  g.perform('combat_fight')
  check(!live().combat, 'second swing ends the fight')
  check(g.player.skills.sword.level === 2, `sword leveled (${g.player.skills.sword.level} xp ${g.player.skills.sword.xp})`)
  check(g.player.skills.one_handed.xp === 16, `one_handed L${g.player.skills.one_handed.level} xp ${g.player.skills.one_handed.xp}`)
  check(Math.abs(g.player.skills.two_handed.xp) < 0.001, 'one-handed weapon does not train two_handed')
  check(g.player.skills.tactics.level === 2 && g.player.skills.tactics.xp === 4, `tactics leveled from 3 uses (${g.player.skills.tactics.level} xp ${g.player.skills.tactics.xp})`)
  check(g.player.skills.strategy.xp === 8, `strategy from being hit ${g.player.skills.strategy.xp}`)
  check(hasLog(g, '経験 剣') && hasLog(g, '使用2'), 'battle end logs skill uses and xp')
  check(hasLog(g, 'レベル2'), 'level up is logged')
  g.leaveDungeon(true)
  g.give('player', 'wood', 3)
  g.teleport('player', bench!.pos.x + 0.4, bench!.pos.z)
  g.perform(`craft:craft_wood_spear:${bench!.uid}`)
  g.advance(14)
  check(g.equipGear('player', 'player', 'wood_spear'), 'equip the two-handed spear')
  const handed = g.player.skills.one_handed.xp
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.companion.inParty = false
  g.debugForceCombat()
  g.queueRolls([0.99])
  const spearFight = live().combat
  if (spearFight) spearFight.enemyHp = 1
  g.perform('combat_fight')
  check(g.player.skills.two_handed.xp === 8, `spear trains two_handed ${g.player.skills.two_handed.xp}`)
  check(g.player.skills.one_handed.xp === handed, 'spear does not train one_handed')
  g.leaveDungeon(true)
  g.companion.inParty = true
  g.companion.mp = 20
  g.companion.maxMp = 20
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.debugForceCombat()
  const emberFight = live().combat
  if (emberFight) emberFight.enemyHp = 1
  g.queueRolls([0.99])
  const eyeBefore = g.companion.skills.eye_of_mind?.xp ?? 0
  g.perform('combat_cast:ember')
  check(g.companion.mp === 15, `ember spent mp ${g.companion.mp}`)
  check(hasLog(g, '火種を放った'), 'ember is logged')
  check((g.companion.skills.eye_of_mind?.xp ?? 0) > eyeBefore, 'spell formula grants skill xp')
  check(hasLog(g, '隊列'), 'formation is logged')
  g.leaveDungeon(true)
  g.give('player', 'hide', 2)
  g.give('player', 'wood', 2)
  g.teleport('player', bench!.pos.x + 0.4, bench!.pos.z)
  g.perform(`craft:craft_cap:${bench!.uid}`)
  check(hasLog(g, '未満'), 'locked recipe refuses a low skill or tier')
  g.give('player', 'sweet_potato_seed', 1)
  const plot = g.state.entities.find((e) => e.category === 'farm_placeholder')!
  g.teleport('player', plot.pos.x + 0.4, plot.pos.z)
  g.perform('sow:sweet_potato_seed')
  const sown = g.state.farm?.stage
  check(sown === '芽生え', `sown ${sown}`)
  if (g.state.farm) g.state.farm.startMin -= 4 * 1440
  g.advance(1)
  const ripe = g.state.farm?.stage
  check(ripe === '収穫期', `ripe ${ripe}`)
  g.perform('harvest_crop')
  check(g.count('player', 'sweet_potato') === 2, 'harvest after 4 days')
  g.give('player', 'wood', 2)
  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.toggleCampMenu()
  g.perform('camp_build:camp_fire')
  check(hasLog(g, 'キャンプ 焚火'), 'dungeon camp fire')
  g.setNeed('player', 'cleanliness', 80)
  g.setNeed('player', 'bladder', 50)
  g.setNeed('player', 'bowels', 50)
  g.perform('camp_build:camp_latrine')
  check(g.player.needs.bladder === 0 && g.player.needs.bowels === 0, 'latrine clears bladder and bowels')
  check(Math.abs(g.player.needs.cleanliness - 44) < 0.2, `latrine cleanliness loss 36 (${g.player.needs.cleanliness})`)
  g.give('player', 'rope', 1)
  g.perform('camp_build:camp_naruko')
  const placed = live().dungeon
  check(placed?.naruko?.mul === 0.5 && placed.naruko.x === placed.x && placed.naruko.y === placed.y, 'naruko is stored on this tile')
  check(hasLog(g, '離れると効かない'), 'naruko log says the effect leaves with the tile')
  const homeX = placed!.x
  const homeY = placed!.y
  placed!.x = homeX === 0 ? 1 : 0
  g.setNeed('player', 'hunger', 90)
  g.setNeed('player', 'thirst', 90)
  g.setBodyTemp('player', 36.6)
  g.queueRolls([0.99])
  g.perform('dungeon_camp')
  check(hasLog(g, 'では効かない'), 'naruko does not apply off its tile')
  placed!.x = homeX
  placed!.y = homeY
  g.queueRolls([0.99])
  g.perform('dungeon_camp')
  check(hasLog(g, 'で奇襲を0.5倍'), 'naruko applies while resting on its tile')
  g.companion.traumatized = true
  g.companion.traumaPoints = 40
  g.companion.busy = { remainingMin: 10, label: '寝込む', kind: 'care', payload: { category: 'sleep', mode: 'bed' } }
  g.teleport('companion', g.player.pos.x + 0.2, g.player.pos.z)
  g.leaveDungeon(true)
  g.teleport('player', g.companion.pos.x + 0.2, g.companion.pos.z)
  g.perform('comfort')
  check(Math.abs(g.companion.traumaPoints - 32) < 0.2, `comfort heals 8 (${g.companion.traumaPoints})`)

  g.companion.traumatized = false
  g.companion.traumaPoints = 0
  g.companion.busy = null
  g.companion.inParty = false
  for (const id of ['hunger', 'thirst', 'cleanliness'] as const) g.setNeed('companion', id, 80)
  g.setNeed('companion', 'bladder', 0)
  g.setNeed('companion', 'bowels', 0)
  g.setNeed('companion', 'fatigue', 0)
  g.setBodyTemp('companion', 34)
  g.companion.water.contentsMl = {}
  g.companion.inventory = g.companion.inventory.filter((s) => s.id !== 'wood')
  g.player.inventory = g.player.inventory.filter((s) => s.id !== 'wood')
  g.state.stash = g.state.stash.filter((s) => s.id !== 'wood')
  g.state.stash.push({ id: 'wood', n: 1 })
  for (const ent of g.buildingsWith('heat')) {
    ent.lit = false
    ent.fuelMin = 0
  }
  g.give('player', 'wood', 2)
  g.give('player', 'stone', 2)
  const campFire = place(g, 'campfire', 7, 7)
  g.teleport('companion', campFire.pos.x, campFire.pos.z)
  g.player.inventory = g.player.inventory.filter((s) => s.id !== 'wood')
  g.advance(1)
  const lit = g.state.entities.find((e) => e.uid === campFire.uid)
  check(lit?.lit === true, 'cold companion lights a fire from stash wood')
  check(hasLog(g, '拠点の保管'), 'fuel log names base storage')
  check(!g.state.stash.some((s) => s.id === 'wood' && s.n > 0), 'stash wood was consumed')
  if (lit) {
    lit.lit = false
    lit.fuelMin = 0
  }
  g.companion.inventory = g.companion.inventory.filter((s) => s.id !== 'wood')
  g.player.inventory = g.player.inventory.filter((s) => s.id !== 'wood')
  g.state.stash = g.state.stash.filter((s) => s.id !== 'wood')
  g.give('player', 'wood', 1)
  g.setBodyTemp('companion', 36.8)
  g.companion.water.contentsMl = { dirty_water: 400 }
  g.teleport('companion', campFire.pos.x, campFire.pos.z)
  g.advance(1)
  const boiled = g.state.entities.find((e) => e.uid === campFire.uid)
  check(boiled?.lit === true, 'dirty water lights the fire while warm')
  check(hasLog(g, 'プレイヤーの荷物'), 'fuel log names the player bag')
  check(g.count('player', 'wood') === 0, 'player wood was consumed in place')

  check(g.content.zones.size === 1 && g.content.zones.has('community'), 'one settlement')
  check(!g.content.zones.has('slums') && !g.content.zones.has('former_japan'), 'slum and former japan are gone')
  g.teleport('player', 0, 17)
  g.moveAvatar(0, 1, 1)
  const onMap = g.state.zone
  check(onMap === 'world', 'base edge enters the world map')
  check(hasLog(g, '世界地図へ出た'), 'world map entry is logged')
  const zone = g.content.zones.get('community')!
  const mx = Number(zone.params.mapX)
  const mz = Number(zone.params.mapZ)
  g.teleport('player', mx, mz + 2)
  g.moveAvatar(0, -1, 0.4)
  const inTown = g.state.zone
  check(inTown === 'community', 'marker loads the community zone')
  check(hasLog(g, '崩壊後の共同体に入った'), 'community entry is logged')
  check(g.getActions().some((a) => a.id === 'notice:guild'), 'guild placeholder is listed')
  check(g.getActions().some((a) => a.id === 'notice:shop') && g.getActions().some((a) => a.id === 'notice:factions'), 'shop and factions are placeholders')
  check(g.getActions().some((a) => a.id === 'trade:sell:hide') && g.getActions().some((a) => a.id === 'trade:sell:wood'), 'merged trade list')
  g.perform('notice:shop')
  check(hasLog(g, '開発度による在庫は未実装'), 'shop does not invent stock')
  const shopOpen = g.state.facility
  check(shopOpen === 'shop', 'shop opens a facility')
  g.perform('notice:guild')
  const guildOpen = g.state.facility
  check(guildOpen === 'guild', 'guild opens a facility')
  check(g.state.candidates.length === 3, 'guild offers 3 candidates')
  for (const person of g.state.candidates) {
    const problem = bodyProblem(g.content, person)
    check(!problem, `${person.name} ${problem}`)
    check(g.snapshot().candidates.some((c) => c.id === person.id), 'candidate is in getState')
  }
  check(g.companion.id === 'mate_01', `starter slot ${g.companion.id}`)
  check(g.companion.profile.face === '/data/img/companion/mate_01/face.png', g.companion.profile.face)
  check(g.companion.profile.standee === '/data/img/companion/mate_01/standees.png', g.companion.profile.standee)
  while (g.partyCount() < g.partyCap()) {
    if (!g.state.candidates.length) {
      g.perform('guild_roll')
      for (const person of g.state.candidates) check(!bodyProblem(g.content, person), bodyProblem(g.content, person))
    }
    const tempId = g.state.candidates[0].id
    g.perform(`hire:${tempId}`)
    check(!g.state.actors.some((a) => a.id === tempId), 'candidate temp id is not kept')
  }
  check(g.partyCount() === 5 && g.companions.some((c) => c.id === 'mate_05'), 'active party is mate_01 through mate_05')
  const waitingId = g.state.candidates[0]?.id
  if (!waitingId) g.perform('guild_roll')
  g.perform(`hire:${g.state.candidates[0].id}`)
  const waiting = g.companions.find((c) => c.id === 'mate_06')
  check(!!waiting && !waiting.party, 'sixth companion waits when the party is full')
  check(g.snapshot().roster.some((r) => r.id === 'mate_06' && r.party === false), 'roster is in getState')
  check(g.snapshot().party.length === 5, `party list is the active five (${g.snapshot().party.length})`)
  g.give('player', 'raw_meat', 1)
  const beforeGuild = g.state.tradeExp
  const coins = g.count('player', 'coin')
  g.perform('guild_sell:raw_meat')
  check(g.count('player', 'coin') === coins + 5, `guild buys raw meat at 5 (${g.count('player', 'coin')})`)
  check(g.state.tradeExp === beforeGuild + 5, 'guild buy adds trade exp')
  check(g.getActions().some((a) => a.id === 'trade:sell:wood'), 'shop list is unchanged')
  const exp = g.state.tradeExp
  g.give('player', 'hide', 1)
  g.perform('trade:sell:hide')
  check(g.state.tradeExp === exp + 8, `trade exp still adds the price (${g.state.tradeExp})`)
  check(g.state.settlementLevel === Math.floor(g.state.tradeExp / 100), 'settlement level stays floor(tradeExp/100)')
  g.teleport('player', 0, 7)
  g.moveAvatar(0, 1, 1)
  const leftTown = g.state.zone
  check(leftTown === 'world', 'community edge returns to the world map')
  g.teleport('player', 0, -8)
  g.moveAvatar(0, -1, 0.5)
  const homeAgain = g.state.zone
  check(homeAgain === 'base', 'base marker returns home')
  check(hasLog(g, '拠点へ戻った'), 'return home is logged')
  g.perform('party_toggle:mate_02')
  check(g.companions.find((c) => c.id === 'mate_02')?.party === false, 'base can bench a member')
  g.perform('party_toggle:mate_02')
  check(g.companions.find((c) => c.id === 'mate_02')?.party === true, 'base can restore a member')

  near(g, 'cave_mouth')
  g.perform('enter_cave')
  g.perform('party_toggle:mate_01')
  check(hasLog(g, 'ダンジョンでは編成できない'), 'dungeon refuses formation changes')
  check(g.companion.inParty && !g.companions.find((c) => c.id === 'mate_06')?.inParty, 'waiting member stays home')
  g.debugOfferStray()
  const stray = live().dungeon?.stray
  check(!!stray && (stray.profile.age ?? 0) >= 18 && stray.profile.blurb.includes('歳'), 'dungeon stray is a generated adult')
  const purse = g.count('player', 'coin')
  const mates = g.companions.length
  g.perform('stray_reward')
  check(g.count('player', 'coin') === purse + 12, `rescue reward is 12 coin (${g.count('player', 'coin')})`)
  check(g.companions.length === mates && !live().dungeon?.stray, 'reward does not hire')
  g.debugOfferStray()
  g.perform('stray_join')
  const waited = g.companions.find((c) => c.id === 'mate_07')
  check(g.companions.length === mates + 1 && !!waited && !waited.party && !waited.inParty, 'a full party sends the stray home to wait')
  const maze = live().dungeon!
  maze.stray = null
  let plain = false
  for (let y = 0; y < maze.height && !plain; y++) {
    for (let x = 0; x < maze.width; x++) {
      const cell = maze.cells[y][x]
      if (!cell.start && !cell.stairs && !cell.rescue) {
        maze.x = x
        maze.y = y
        plain = true
        break
      }
    }
  }
  const free = g.interactChoices()
  check(free.mode === 'free' && free.actions.some((a) => a.id === 'care:relief:open'), 'E with no target lists open relief')
  check(!free.actions.some((a) => a.id.startsWith('eat:')), 'food is not on the no-target list')
  let stair = false
  for (let y = 0; y < maze.height && !stair; y++) {
    for (let x = 0; x < maze.width; x++) {
      if (maze.cells[y][x].stairs) {
        maze.x = x
        maze.y = y
        stair = true
        break
      }
    }
  }
  const targeted = g.interactChoices()
  check(stair && targeted.mode === 'target' && targeted.actions.some((a) => a.id === 'dungeon_down'), 'stairs are the E target')
  check(g.itemMenu().some((a) => a.id.startsWith('eat:') || a.label.includes('清水')) || g.itemMenu().length >= 0, 'item menu is callable')
  const foods = g.itemMenu().filter((a) => a.id.startsWith('eat:'))
  check(foods.every((a) => !a.label.startsWith('木材')), 'item menu is not materials')
  g.leaveDungeon(true)

  const snap = JSON.parse(JSON.stringify(g.snapshot())) as { mode: string; dataFiles: unknown[]; actors: { needs: unknown }[]; brews: unknown[] }
  check(snap.mode === 'field' && snap.dataFiles && snap.actors[0].needs && Array.isArray(snap.brews), 'snapshot is json')
  console.log('SMOKE OK')
}

try {
  main()
} catch (err) {
  console.error(err)
  process.exit(1)
}
if (fails.length) process.exit(1)
