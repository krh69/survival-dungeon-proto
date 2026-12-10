import { pNum, pObj } from '../data/params'
import { brewRunning } from './brew'
import { bestFood, countOf, foodScore, waterTotal } from './items'
import { isNight } from './needs'
import type { Game } from './game'
import type { Actor, Entity, Vec3 } from './types'

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function setGoal(game: Game, actor: Actor, goal: string) {
  if (actor.aiGoal === goal) return
  actor.aiGoal = goal
  game.log('ai', `${actor.name}: ${goal}`)
}

function nearest(list: Entity[], from: Vec3): Entity | null {
  let best: Entity | null = null
  let bd = Infinity
  for (const e of list) {
    const d = dist(from, e.pos)
    if (d < bd) {
      bd = d
      best = e
    }
  }
  return best
}

function go(game: Game, actor: Actor, target: Entity, action: string | null, goal: string): boolean {
  const stop = game.arriveDistance()
  const walking = dist(actor.pos, target.pos) > stop
  setGoal(game, actor, walking ? `${target.name}へ向かう（${goal}）` : goal)
  if (!walking) {
    actor.aiTargetUid = null
    actor.aiTargetPos = null
    actor.aiAction = null
    if (action) game.performAs(actor, action)
  } else {
    actor.aiTargetUid = target.uid
    actor.aiTargetPos = null
    actor.aiAction = action
  }
  return true
}

function sleepMode(actor: Actor): string {
  return actor.busy?.kind === 'care' ? actor.busy.payload.mode ?? '' : ''
}

export function decide(game: Game, actor: Actor) {
  if (actor.category !== 'companion' || actor.abducted) return
  if (actor.busy) {
    const mode = sleepMode(actor)
    const rest = mode === 'idle' || mode === 'rest' || mode === 'ground'
    if (!rest) return
    if (mode === 'idle' && (actor.needs.fatigue ?? 0) <= 0) game.yieldBusy(actor, `${actor.name}は疲労が取れて起きた`)
    else if (actor.traumatized && mode === 'idle') game.yieldBusy(actor, `${actor.name}は寝込むために起きた`)
    else if (actor.traumatized ? bodyUrgent(game, actor) : urgent(game, actor)) game.yieldBusy(actor, `${actor.name}は用事があって目を覚ました`)
    else return
  }
  if (game.state.mode === 'dungeon' && actor.inParty) {
    setGoal(game, actor, 'ダンジョンに同行')
    actor.aiAction = null
    actor.aiTargetUid = null
    actor.aiTargetPos = null
    return
  }
  if (game.state.zone !== 'base') {
    setGoal(game, actor, '拠点で待つ')
    actor.aiAction = null
    actor.aiTargetUid = null
    actor.aiTargetPos = { ...actor.home }
    return
  }
  const chara = game.content.charas.get(actor.charaId)
  if (!chara) return
  const ai = pObj(chara, 'aiParams')
  const num = (k: string) => (typeof ai[k] === 'number' ? (ai[k] as number) : 0)

  const bladderToilet = nearest(game.buildingsWith('relief_bladder'), actor.pos)
  if (actor.needs.bladder >= num('toiletBladder') && bladderToilet) {
    go(game, actor, bladderToilet, `care:relief:bladder:${bladderToilet.uid}`, '小便器を使う')
    return
  }
  const bowelToilet = nearest(game.buildingsWith('relief_bowels'), actor.pos)
  if (actor.needs.bowels >= num('toiletBowels') && bowelToilet) {
    go(game, actor, bowelToilet, `care:relief:bowels:${bowelToilet.uid}`, '大便器を使う')
    return
  }
  if (hasDirtyWater(game, actor) && boilDirty(game, actor)) return
  if (actor.needs.thirst <= num('drinkBelowThirst')) {
    if (game.canDrink(actor)) {
      setGoal(game, actor, '清水を飲む')
      actor.aiAction = null
      actor.aiTargetUid = null
      game.performAs(actor, 'drink')
      return
    }
    const recipe = [...game.content.recipes.values()].find((r) => r.category === 'process_liquid')
    const dirty = Object.entries(actor.water.contentsMl).some(([id, ml]) => {
      const rec = game.content.consumables.get(id)
      return ml > 0 && rec?.params.drinkable === false
    })
    if (dirty && recipe) {
      const lit = nearest(
        game.buildingsWith('boil').filter((e) => e.lit),
        actor.pos,
      )
      if (lit) {
        go(game, actor, lit, `craft:${recipe.id}:${lit.uid}`, '水を沸かす')
        return
      }
      const station = nearest(game.buildingsWith('boil'), actor.pos)
      if (station) {
        const b = game.content.buildings.get(station.defId)
        const fuel = b && typeof b.params.fuelItem === 'string' ? b.params.fuelItem : ''
        if (fuel && game.hasFuel(actor, fuel)) {
          go(game, actor, station, `fuel:${station.uid}`, '焚火に薪をくべる')
          return
        }
      }
    }
    const pond = nearest(game.objectsByCategory('water'), actor.pos)
    const tool = game.content.tools.get(actor.water.toolId)
    const room = tool ? pNum(tool, 'capacityMl') - waterTotal(actor.water.contentsMl) : 0
    if (pond && room > 0) {
      go(game, actor, pond, `collect:${pond.uid}`, '水を汲む')
      return
    }
  }
  if (actor.needs.hunger <= num('eatBelowHunger')) {
    const food = bestFood(game.content, actor.inventory)
    if (food) {
      setGoal(game, actor, `${food.name}を食べる`)
      actor.aiAction = null
      actor.aiTargetUid = null
      game.performAs(actor, `eat:${food.id}`)
      return
    }
    let stashId = ''
    let stashScore = -1
    for (const s of game.state.stash) {
      const sc = foodScore(game.content, s.id)
      if (s.n > 0 && sc > stashScore) {
        stashScore = sc
        stashId = s.id
      }
    }
    const stash = nearest(game.objectsByCategory('stash'), actor.pos)
    if (stash && stashId) {
      go(game, actor, stash, `stash_take:${stashId}`, '荷物から食べ物を取る')
      return
    }
  }
  if (actor.traumatized) {
    bedridden(game, actor)
    return
  }
  if (actor.bodyTemp < num('warmBelowTemp')) {
    if (game.isIndoors(actor.pos)) {
      setGoal(game, actor, '屋内で暖を取る')
      actor.aiAction = null
      actor.aiTargetUid = null
      actor.aiTargetPos = null
      return
    }
    const indoors = game.nearestIndoor(actor.pos)
    const fire = nearest(game.buildingsWith('heat').filter((e) => e.lit), actor.pos)
    const unlit = nearest(game.buildingsWith('heat').filter((e) => !e.lit), actor.pos)
    const unlitDef = unlit ? game.content.buildings.get(unlit.defId) : undefined
    const unlitFuel = unlitDef && typeof unlitDef.params.fuelItem === 'string' ? unlitDef.params.fuelItem : ''
    const canLight = !!unlit && !!unlitFuel && game.hasFuel(actor, unlitFuel)
    const indoorDist = indoors ? dist(actor.pos, indoors) : Infinity
    const fireDist = fire ? dist(actor.pos, fire.pos) : Infinity
    const lightDist = canLight && unlit ? dist(actor.pos, unlit.pos) : Infinity
    if (indoors && indoorDist <= Math.min(fireDist, lightDist)) {
      setGoal(game, actor, '屋内へ向かう（暖を取る）')
      actor.aiAction = null
      actor.aiTargetUid = null
      actor.aiTargetPos = indoors
      return
    }
    if (fire) {
      const nearFire = fireDist <= game.arriveDistance()
      setGoal(game, actor, nearFire ? '焚火で暖を取る' : `${fire.name}へ向かう（暖を取る）`)
      actor.aiAction = null
      actor.aiTargetPos = null
      actor.aiTargetUid = nearFire ? null : fire.uid
      return
    }
    if (unlit) {
      const def = game.content.buildings.get(unlit.defId)
      const fuel = def && typeof def.params.fuelItem === 'string' ? def.params.fuelItem : ''
      if (fuel && game.hasFuel(actor, fuel)) {
        go(game, actor, unlit, `fuel:${unlit.uid}`, '焚火に火をつける')
        return
      }
    }
  }
  const night = isNight(game)
  if ((actor.needs.fatigue >= num('sleepAboveFatigue') && night) || actor.needs.fatigue >= num('sleepEmergency')) {
    const bed = nearest(
      game.buildingsWith('sleep').filter((e) => !e.occupiedBy || e.occupiedBy === actor.id),
      actor.pos,
    )
    if (bed) {
      go(game, actor, bed, `care:sleep:bed:${bed.uid}`, 'ベッドで眠る')
      return
    }
  }
  if ((actor.needs.cleanliness ?? 100) <= num('washBelowCleanliness')) {
    const pond = nearest(game.objectsByCategory('water'), actor.pos)
    if (pond) {
      const full = (actor.needs.cleanliness ?? 100) <= num('washFullBelowCleanliness')
      go(game, actor, pond, full ? 'care:wash:full' : 'care:wash:quick', full ? '水浴びする' : '簡易すすぎする')
      return
    }
  }
  if ((actor.needs.fatigue ?? 0) >= num('idleSleepFatigue')) {
    const bed = nearest(
      game.buildingsWith('sleep').filter((e) => !e.occupiedBy || e.occupiedBy === actor.id),
      actor.pos,
    )
    if (bed) {
      go(game, actor, bed, `care:sleep:idle:${bed.uid}`, '疲れが取れるまで寝る')
      return
    }
  }
  if ((actor.traumaPoints ?? 0) > 0 && countOf(actor.inventory, 'berry_wine') > 0) {
    setGoal(game, actor, 'ベリー酒を飲む')
    actor.aiAction = null
    actor.aiTargetUid = null
    actor.aiTargetPos = null
    game.performAs(actor, 'eat:berry_wine')
    return
  }
  if (brewRunning(game) && game.state.brewLoiterMin <= 0) {
    const barrel = nearest(game.buildingsWith('brew'), actor.pos)
    if (barrel) {
      go(game, actor, barrel, `loiter:${barrel.uid}`, '樽を見回る')
      return
    }
  }
  setGoal(game, actor, 'プレイヤーに付く')
  actor.aiTargetUid = game.player.id
  actor.aiTargetPos = null
  actor.aiAction = null
}

function bedridden(game: Game, actor: Actor) {
  const bed = nearest(
    game.buildingsWith('sleep').filter((e) => !e.occupiedBy || e.occupiedBy === actor.id),
    actor.pos,
  )
  if (bed) {
    go(game, actor, bed, `care:sleep:rest:${bed.uid}`, '寝込む')
    return
  }
  if (dist(actor.pos, actor.home) > game.arriveDistance()) {
    setGoal(game, actor, '拠点で寝込む')
    actor.aiTargetPos = { ...actor.home }
    actor.aiTargetUid = null
    actor.aiAction = null
    return
  }
  setGoal(game, actor, '寝込む')
  actor.aiTargetPos = null
  actor.aiTargetUid = null
  actor.aiAction = null
  game.performAs(actor, 'care:sleep:ground')
}

function bodyUrgent(game: Game, actor: Actor): boolean {
  const chara = game.content.charas.get(actor.charaId)
  if (!chara) return false
  const ai = pObj(chara, 'aiParams')
  const num = (k: string) => (typeof ai[k] === 'number' ? (ai[k] as number) : 0)
  if (actor.needs.bladder >= num('toiletBladder') && nearest(game.buildingsWith('relief_bladder'), actor.pos)) return true
  if (actor.needs.bowels >= num('toiletBowels') && nearest(game.buildingsWith('relief_bowels'), actor.pos)) return true
  if (actor.needs.thirst <= num('drinkBelowThirst')) return true
  if (actor.needs.hunger <= num('eatBelowHunger')) return true
  return false
}

function urgent(game: Game, actor: Actor): boolean {
  const chara = game.content.charas.get(actor.charaId)
  if (!chara) return false
  const ai = pObj(chara, 'aiParams')
  const num = (k: string) => (typeof ai[k] === 'number' ? (ai[k] as number) : 0)
  if (actor.needs.bladder >= num('toiletBladder') && nearest(game.buildingsWith('relief_bladder'), actor.pos)) return true
  if (actor.needs.bowels >= num('toiletBowels') && nearest(game.buildingsWith('relief_bowels'), actor.pos)) return true
  if (actor.needs.thirst <= num('drinkBelowThirst')) return true
  if (actor.needs.hunger <= num('eatBelowHunger')) return true
  if (actor.bodyTemp < num('warmBelowTemp') && !game.isIndoors(actor.pos)) {
    const fire = nearest(game.buildingsWith('heat').filter((e) => e.lit), actor.pos)
    const unlit = nearest(game.buildingsWith('heat').filter((e) => !e.lit), actor.pos)
    const fuel = unlit ? String(game.content.buildings.get(unlit.defId)?.params.fuelItem ?? '') : ''
    const canLight = !!fuel && game.hasFuel(actor, fuel)
    if (game.nearestIndoor(actor.pos) || fire || canLight) return true
  }
  if (hasDirtyWater(game, actor)) {
    const litBoil = nearest(game.buildingsWith('boil').filter((e) => e.lit), actor.pos)
    const unlitBoil = nearest(game.buildingsWith('boil').filter((e) => !e.lit), actor.pos)
    const boilFuel = unlitBoil ? String(game.content.buildings.get(unlitBoil.defId)?.params.fuelItem ?? '') : ''
    if (litBoil || (unlitBoil && game.hasFuel(actor, boilFuel))) return true
  }
  if ((actor.needs.cleanliness ?? 100) <= num('washBelowCleanliness')) return true
  const night = isNight(game)
  if ((actor.needs.fatigue >= num('sleepAboveFatigue') && night) || actor.needs.fatigue >= num('sleepEmergency')) return true
  return false
}

function hasDirtyWater(game: Game, actor: Actor): boolean {
  return Object.entries(actor.water.contentsMl).some(([id, ml]) => {
    const rec = game.content.consumables.get(id)
    return ml > 0 && rec?.params.drinkable === false
  })
}

function boilDirty(game: Game, actor: Actor): boolean {
  const recipe = [...game.content.recipes.values()].find((r) => r.category === 'process_liquid')
  if (!recipe) return false
  const lit = nearest(game.buildingsWith('boil').filter((e) => e.lit), actor.pos)
  if (lit) {
    go(game, actor, lit, `craft:${recipe.id}:${lit.uid}`, '汚水を沸かす')
    return true
  }
  const station = nearest(game.buildingsWith('boil'), actor.pos)
  if (!station) return false
  const def = game.content.buildings.get(station.defId)
  const fuel = def && typeof def.params.fuelItem === 'string' ? def.params.fuelItem : ''
  if (!fuel) return false
  if (game.hasFuel(actor, fuel)) {
    go(game, actor, station, `fuel:${station.uid}`, '焚火に火をつけてから沸かす')
    return true
  }
  return false
}
