import { pBool, pNum, pObj } from '../data/params'
import type { Content, Rec } from '../data/types'
import type { Game } from './game'
import type { Actor } from './types'

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

export function needRecords(content: Content): Rec[] {
  return [...content.needs.values()].filter((n) => n.category === 'need')
}

export function temperatureRec(content: Content): Rec {
  const t = [...content.needs.values()].find((n) => n.category === 'temperature')
  if (!t) throw new Error('[DATA] temperature がありません')
  return t
}

export function tuningRec(content: Content, category: string): Rec {
  const t = content.tuning.get(category)
  if (!t) throw new Error(`[DATA] tuning ${category} がありません`)
  return t
}

export function findCare(content: Content, category: string, mode: string): Rec | undefined {
  return content.care.find((c) => c.category === category && c.params.mode === mode)
}

export function hourOf(timeMin: number): number {
  const tod = ((timeMin % 1440) + 1440) % 1440
  return Math.floor(tod / 60)
}

export function isNight(game: Game): boolean {
  const t = temperatureRec(game.content)
  const h = hourOf(game.state.timeMin)
  return h >= pNum(t, 'nightStartHour') || h < pNum(t, 'dayStartHour')
}

export function minutesUntil(timeMin: number, hour: number): number {
  const tod = ((timeMin % 1440) + 1440) % 1440
  let d = hour * 60 - tod
  if (d <= 1) d += 1440
  return d
}

export function ambientTemp(game: Game): number {
  const t = temperatureRec(game.content)
  const tod = ((game.state.timeMin % 1440) + 1440) % 1440
  const h = tod / 60
  const dayStart = pNum(t, 'dayStartHour')
  const nightStart = pNum(t, 'nightStartHour')
  if (h >= dayStart && h < nightStart) {
    const u = (h - dayStart) / (nightStart - dayStart)
    return pNum(t, 'ambientNight') + (pNum(t, 'ambientDay') - pNum(t, 'ambientNight')) * Math.sin(u * Math.PI)
  }
  return pNum(t, 'ambientNight')
}

export function isRaining(game: Game): boolean {
  const w = game.content.tuning.get('weather')
  if (!w || game.state.mode !== 'field') return false
  const hour = hourOf(game.state.timeMin)
  const start = pNum(w, 'rainStartHour')
  const end = pNum(w, 'rainEndHour')
  if (end > start) return hour >= start && hour < end
  return hour >= start || hour < end
}

export function perceivedTemp(game: Game, actor: Actor): number {
  let felt = ambientTemp(game)
  const weather = game.content.tuning.get('weather')
  if (weather && game.state.mode === 'field') {
    felt -= pNum(weather, 'windCold')
    if (isRaining(game)) felt -= pNum(weather, 'rainCold')
    if (game.isIndoors(actor.pos)) {
      const comfort = pNum(temperatureRec(game.content), 'comfortAmbient')
      const remain = pNum(weather, 'indoorRemain')
      if (felt < comfort) felt = comfort - (comfort - felt) * remain
    }
  }
  let bonus = 0
  for (const e of game.state.entities) {
    if (!e.lit || e.source !== 'building') continue
    const b = game.content.buildings.get(e.defId)
    if (!b) continue
    const fns = b.params.functions
    if (!Array.isArray(fns) || !fns.includes('heat')) continue
    const dx = actor.pos.x - e.pos.x
    const dz = actor.pos.z - e.pos.z
    if (Math.hypot(dx, dz) <= pNum(b, 'heatRange')) {
      const tier = typeof b.params.tier === 'number' ? b.params.tier : 1
      const step = game.content.tuning.get('facility')
      const mul = 1 + Math.max(0, tier - 1) * (step ? pNum(step, 'heatTierStep') : 0)
      bonus = Math.max(bonus, pNum(b, 'heatBonus') * mul)
    }
  }
  let cold = 0
  for (const slot of ['shield', 'head', 'body', 'arms', 'legs', 'feet', 'accessory1', 'accessory2', 'underwear'] as const) {
    const piece = game.content.armor.get(actor.equipment[slot])
    if (piece) cold += pNum(piece, 'coldResist')
  }
  return felt + bonus + cold
}

function targetBody(game: Game, perceived: number): number {
  const t = temperatureRec(game.content)
  const comfortA = pNum(t, 'comfortAmbient')
  const comfortB = pNum(t, 'comfortBody')
  if (perceived >= comfortA) return comfortB
  return comfortB - (comfortA - perceived) * pNum(t, 'coldSlope')
}

export function changeNeed(game: Game, actor: Actor, id: string, value: number, mode: 'add' | 'set', reason: string) {
  const rec = game.content.needs.get(id)
  if (!rec || rec.category !== 'need') return
  const before = actor.needs[id] ?? pNum(rec, 'initial')
  const next = clamp(mode === 'set' ? value : before + value, pNum(rec, 'min'), pNum(rec, 'max'))
  actor.needs[id] = next
  if (Math.abs(next - before) > 0.01) {
    game.log('need', `${actor.name} ${rec.name} ${before.toFixed(0)}→${next.toFixed(0)}（${reason}）`)
  }
}

export function applyDebuff(game: Game, actor: Actor, id: string) {
  const rec = game.content.debuffs.get(id)
  if (!rec) {
    game.log('system', `未知のデバフ ${id}`)
    return
  }
  const mins = rec.category === 'timed' ? pNum(rec, 'defaultMinutes') : null
  const existing = actor.debuffs.find((d) => d.id === id)
  if (existing) {
    if (mins != null) existing.remainingMin = mins
    return
  }
  actor.debuffs.push({ id, name: rec.name, remainingMin: mins })
  game.log('debuff', `デバフ付与 ${actor.name}: ${rec.name}（${rec.flavor}）`)
  recomputeMuls(game, actor)
}

function recomputeMuls(game: Game, actor: Actor) {
  actor.detectionMul = 1
  actor.moveMul = 1
  for (const d of actor.debuffs) {
    const rec = game.content.debuffs.get(d.id)
    const effects = rec?.params.effects
    if (!effects || typeof effects !== 'object') continue
    const e = effects as Record<string, unknown>
    if (typeof e.detectionMul === 'number') actor.detectionMul *= e.detectionMul
    if (typeof e.moveMul === 'number') actor.moveMul *= e.moveMul
  }
}

function whenMatches(actor: Actor, rec: Rec): boolean {
  const when = pObj(rec, 'when')
  const below = when.needBelow as { need?: string; value?: number } | undefined
  if (below && typeof below.need === 'string' && typeof below.value === 'number') {
    if (!((actor.needs[below.need] ?? 0) < below.value)) return false
  }
  const above = when.needAbove as { need?: string; value?: number } | undefined
  if (above && typeof above.need === 'string' && typeof above.value === 'number') {
    if (!((actor.needs[above.need] ?? 0) > above.value)) return false
  }
  if (typeof when.bodyTempBelow === 'number' && !(actor.bodyTemp < when.bodyTempBelow)) return false
  if (typeof when.bodyTempAbove === 'number' && !(actor.bodyTemp > when.bodyTempAbove)) return false
  return true
}

export function syncDebuffs(game: Game, actor: Actor, dmins: number) {
  for (const d of [...actor.debuffs]) {
    if (d.remainingMin == null) continue
    d.remainingMin -= dmins
    if (d.remainingMin <= 0) {
      actor.debuffs = actor.debuffs.filter((x) => x !== d)
      game.log('debuff', `デバフ解除 ${actor.name}: ${d.name}`)
    }
  }
  for (const rec of game.content.debuffs.values()) {
    if (rec.category !== 'condition') continue
    const on = whenMatches(actor, rec)
    const has = actor.debuffs.some((d) => d.id === rec.id)
    if (on && !has) {
      actor.debuffs.push({ id: rec.id, name: rec.name, remainingMin: null })
      game.log('debuff', `デバフ付与 ${actor.name}: ${rec.name}（${rec.flavor}）`)
    } else if (!on && has) {
      actor.debuffs = actor.debuffs.filter((d) => d.id !== rec.id)
      game.log('debuff', `デバフ解除 ${actor.name}: ${rec.name}`)
    }
  }
  recomputeMuls(game, actor)
}

export function applyOverflow(game: Game, actor: Actor, rec: Rec) {
  const o = pObj(rec, 'overflow')
  if (typeof o.set === 'number') actor.needs[rec.id] = clamp(o.set, pNum(rec, 'min'), pNum(rec, 'max'))
  if (typeof o.log === 'string') game.log('need', `${actor.name}: ${o.log}`)
  if (typeof o.cleanlinessAdd === 'number') changeNeed(game, actor, 'cleanliness', o.cleanlinessAdd, 'add', rec.name)
  if (typeof o.applyDebuff === 'string') applyDebuff(game, actor, o.applyDebuff)
}

export function driftActor(game: Game, actor: Actor, dmins: number) {
  const bucket = pNum(tuningRec(game.content, 'field'), 'logNeedBucket')
  const sleeping = actor.busy?.kind === 'care' && actor.busy.payload.category === 'sleep'
  const sleepCare = sleeping ? findCare(game.content, actor.busy?.payload.category ?? '', actor.busy?.payload.mode ?? '') : undefined
  for (const rec of needRecords(game.content)) {
    let per = pNum(rec, 'perGameHour')
    if (rec.id === 'fatigue' && sleeping) {
      per = typeof sleepCare?.params.fatiguePerHour === 'number' ? sleepCare.params.fatiguePerHour : 0
    }
    if (rec.id === 'cleanliness' && isRaining(game)) {
      const weather = game.content.tuning.get('weather')
      if (weather) {
        const remain = game.isIndoors(actor.pos) ? pNum(weather, 'indoorRemain') : 1
        per += pNum(weather, 'rainCleanlinessPerHour') * remain
      }
    }
    const before = actor.needs[rec.id] ?? pNum(rec, 'initial')
    const next = clamp(before + (per * dmins) / 60, pNum(rec, 'min'), pNum(rec, 'max'))
    actor.needs[rec.id] = next
    if (Math.floor(before / bucket) !== Math.floor(next / bucket)) {
      game.log('need', `${actor.name} ${rec.name} ${before.toFixed(0)}→${next.toFixed(0)}`)
    }
    if (next >= pNum(rec, 'max') - 1e-6 && rec.params.overflow) applyOverflow(game, actor, rec)
  }
  const perceived = perceivedTemp(game, actor)
  const target = targetBody(game, perceived)
  const factor = Math.min(1, pNum(temperatureRec(game.content), 'lerpPerHour') * (dmins / 60))
  actor.bodyTemp += (target - actor.bodyTemp) * factor
  syncDebuffs(game, actor, dmins)
  let hpPer = 0
  for (const d of actor.debuffs) {
    const effects = game.content.debuffs.get(d.id)?.params.effects
    if (effects && typeof effects === 'object' && typeof (effects as { hpPerHour?: unknown }).hpPerHour === 'number') {
      hpPer += (effects as { hpPerHour: number }).hpPerHour
    }
  }
  if (hpPer) actor.hp += (hpPer * dmins) / 60
  applyRegen(game, actor, dmins)
  applySleepTrauma(game, actor, dmins)
}

export function reduceTrauma(game: Game, actor: Actor, amount: number, source: string) {
  if (amount <= 0 || actor.traumaPoints <= 0) return
  const before = actor.traumaPoints
  actor.traumaPoints = Math.max(0, before - amount)
  if (Math.floor(before) !== Math.floor(actor.traumaPoints)) {
    game.log('need', `${actor.name} トラウマ ${Math.floor(before)}→${Math.floor(actor.traumaPoints)}（${source}）`)
  }
  if (actor.traumaPoints <= 0) {
    actor.traumaPoints = 0
    actor.traumatized = false
    game.log('transition', `${actor.name}のトラウマが消えた（${source}）`)
  }
}

function applySleepTrauma(game: Game, actor: Actor, dmins: number) {
  const busy = actor.busy
  if (!busy || busy.kind !== 'care' || busy.payload.category !== 'sleep' || actor.traumaPoints <= 0) return
  const tune = game.content.tuning.get('trauma')
  if (!tune) return
  const mode = busy.payload.mode ?? ''
  const bed = mode === 'bed' || mode === 'idle' || mode === 'rest'
  const ground = mode === 'nap' || mode === 'ground'
  if (!bed && !ground) return
  let rate = pNum(tune, bed ? 'bedPerHour' : 'groundPerHour')
  if (bed) {
    const station = game.findEntity(busy.payload.stationUid ?? '')
    const def = station ? game.content.buildings.get(station.defId) : undefined
    const tier = typeof def?.params.tier === 'number' ? def.params.tier : 1
    const fac = game.content.tuning.get('facility')
    if (fac) {
      rate *= 1 + Math.max(0, tier - 1) * pNum(fac, 'bedTraumaStep')
      const hpRate = pNum(fac, 'bedHpPerHour') * (1 + Math.max(0, tier - 1) * pNum(fac, 'bedTraumaStep'))
      if (actor.hp < actor.maxHp && hpRate > 0) actor.hp = Math.min(actor.maxHp, actor.hp + (hpRate * dmins) / 60)
    }
  }
  reduceTrauma(game, actor, (rate * dmins) / 60, bed ? 'ベッドで眠る' : '地面で横になる')
}

export function healTraumaItem(game: Game, actor: Actor, rec: Rec) {
  const n = rec.params.traumaHeal
  if (typeof n === 'number' && n > 0) reduceTrauma(game, actor, n, rec.name)
}

function applyRegen(game: Game, actor: Actor, dmins: number) {
  const tune = game.content.tuning.get('regen')
  if (!tune || actor.hp >= actor.maxHp - 0.05) return
  const hunger = actor.needs.hunger ?? 0
  const thirst = actor.needs.thirst ?? 0
  if (hunger <= pNum(tune, 'minHunger') || thirst <= pNum(tune, 'minThirst')) return
  const gain = Math.min(actor.maxHp - actor.hp, (pNum(tune, 'hpPerHour') * dmins) / 60)
  if (gain <= 0) return
  const before = actor.hp
  actor.hp += gain
  const hungerRec = game.content.needs.get('hunger')
  const thirstRec = game.content.needs.get('thirst')
  if (hungerRec) {
    actor.needs.hunger = clamp(hunger - gain * pNum(tune, 'hungerPerHp'), pNum(hungerRec, 'min'), pNum(hungerRec, 'max'))
  }
  if (thirstRec) {
    actor.needs.thirst = clamp(thirst - gain * pNum(tune, 'thirstPerHp'), pNum(thirstRec, 'min'), pNum(thirstRec, 'max'))
  }
  if (Math.floor(actor.hp) !== Math.floor(before)) {
    game.log('need', `${actor.name} 体力 ${before.toFixed(0)}→${actor.hp.toFixed(0)}（満腹と水分を使って回復）`)
  }
}

export function collapseReason(game: Game, actor: Actor): string | null {
  if (actor.hp <= 0) return 'hp'
  for (const rec of needRecords(game.content)) {
    if (typeof rec.params.collapseAt !== 'number') continue
    const v = actor.needs[rec.id] ?? 0
    if (pBool(rec, 'higherIsBetter') ? v <= rec.params.collapseAt : v >= rec.params.collapseAt) return rec.id
  }
  const temp = temperatureRec(game.content)
  if (actor.bodyTemp <= pNum(temp, 'criticalLow')) return 'bodyTempLow'
  if (actor.bodyTemp >= pNum(temp, 'criticalHigh')) return 'bodyTempHigh'
  return null
}

function reliefMin(game: Game, id: string): number {
  const rec = game.content.needs.get(id)
  return typeof rec?.params.reliefMin === 'number' ? rec.params.reliefMin : 0
}

function applyRelief(game: Game, actor: Actor, care: Rec) {
  const mode = String(care.params.mode ?? '')
  const bladder = actor.needs.bladder ?? 0
  const bowels = actor.needs.bowels ?? 0
  const bMin = reliefMin(game, 'bladder')
  const wMin = reliefMin(game, 'bowels')
  if (mode === 'bladder') {
    if (bladder >= bMin) changeNeed(game, actor, 'bladder', 0, 'set', care.name)
    return
  }
  if (mode === 'bowels') {
    if (bowels >= wMin) changeNeed(game, actor, 'bowels', 0, 'set', care.name)
    if (bladder >= bMin) {
      changeNeed(game, actor, 'bladder', 0, 'set', care.name)
      game.log('action', `${actor.name}は大便と一緒に小便した`)
    }
    return
  }
  if (bladder >= bMin && typeof care.params.bladderAdd === 'number') {
    changeNeed(game, actor, 'bladder', care.params.bladderAdd, 'add', care.name)
  }
  if (bowels >= wMin && typeof care.params.bowelsAdd === 'number') {
    changeNeed(game, actor, 'bowels', care.params.bowelsAdd, 'add', care.name)
  }
  if (bowels >= wMin && bladder >= bMin) game.log('action', `${actor.name}は排泄と一緒に小便した`)
  if (typeof care.params.cleanlinessAdd === 'number') {
    changeNeed(game, actor, 'cleanliness', care.params.cleanlinessAdd, 'add', care.name)
  }
}

export function applyCare(game: Game, actor: Actor, care: Rec) {
  if (care.category === 'relief') applyRelief(game, actor, care)
  else {
    for (const rec of needRecords(game.content)) {
      const set = care.params[`${rec.id}Set`]
      const add = care.params[`${rec.id}Add`]
      if (typeof set === 'number') changeNeed(game, actor, rec.id, set, 'set', care.name)
      if (typeof add === 'number') changeNeed(game, actor, rec.id, add, 'add', care.name)
    }
  }
  if (typeof care.params.traumaHeal === 'number') healTraumaItem(game, actor, care)
  if (typeof care.params.applyDebuff === 'string') applyDebuff(game, actor, care.params.applyDebuff)
  syncDebuffs(game, actor, 0)
}

export function applyUse(game: Game, actor: Actor, use: Record<string, unknown>, reason: string): string | null {
  let effect: string | null = null
  for (const [k, v] of Object.entries(use)) {
    if (k === 'effect' && typeof v === 'string') effect = v
    else if (typeof v === 'number') changeNeed(game, actor, k, v, 'add', reason)
  }
  syncDebuffs(game, actor, 0)
  return effect
}
