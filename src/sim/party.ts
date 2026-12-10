import { pNum } from '../data/params'
import type { Rec } from '../data/types'
import { addItems, removeItems, stackMaxOf } from './items'
import { tuningRec } from './needs'
import type { Game } from './game'
import type { Actor, CombatState, Equipment, SkillProgress } from './types'

export const EQUIP_SLOTS = ['weapon', 'shield', 'head', 'body', 'arms', 'legs', 'feet', 'accessory1', 'accessory2', 'underwear'] as const
export type EquipSlot = (typeof EQUIP_SLOTS)[number]

export const SLOT_LABEL: Record<EquipSlot, string> = {
  weapon: '武器',
  shield: '盾',
  head: '頭',
  body: '胴',
  arms: '腕',
  legs: '脚',
  feet: '足',
  accessory1: '装飾品1',
  accessory2: '装飾品2',
  underwear: '下着',
}

export const ARMOR_SLOTS = ['shield', 'head', 'body', 'arms', 'legs', 'feet', 'accessory', 'underwear'] as const

export const STAT_IDS = ['str', 'int', 'pie', 'vit', 'agi', 'luk'] as const

export function emptyEquipment(): Equipment {
  return { weapon: '', shield: '', head: '', body: '', arms: '', legs: '', feet: '', accessory1: '', accessory2: '', underwear: '' }
}

export function readEquipment(raw: unknown): Equipment {
  const eq = emptyEquipment()
  if (!raw || typeof raw !== 'object') return eq
  const row = raw as Record<string, unknown>
  if (typeof row.armor === 'string' && typeof row.body !== 'string') eq.body = row.armor
  for (const slot of EQUIP_SLOTS) {
    if (typeof row[slot] === 'string') eq[slot] = row[slot]
  }
  return eq
}

export function readProgress(ids: unknown): Record<string, SkillProgress> {
  const out: Record<string, SkillProgress> = {}
  if (!Array.isArray(ids)) return out
  for (const id of ids) if (typeof id === 'string' && id) out[id] = { level: 1, xp: 0 }
  return out
}

export function readStats(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  for (const id of STAT_IDS) out[id] = 10
  if (!raw || typeof raw !== 'object') return out
  for (const id of STAT_IDS) {
    const v = (raw as Record<string, unknown>)[id]
    if (typeof v === 'number') out[id] = v
  }
  return out
}

export function readTraits(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

export function gearRecord(game: Game, itemId: string): { kind: 'weapon' | 'armor'; rec: Rec; slot: string } | null {
  if (!itemId) return null
  const weapon = game.content.weapons.get(itemId)
  if (weapon) return { kind: 'weapon', rec: weapon, slot: String(weapon.params.slot ?? 'weapon') }
  const armor = game.content.armor.get(itemId)
  if (armor) return { kind: 'armor', rec: armor, slot: String(armor.params.slot ?? armor.category) }
  return null
}

export function effectiveStats(game: Game, actor: Actor): Record<string, number> {
  const stats = { ...actor.stats }
  for (const id of actor.traits) {
    const trait = game.content.traits.get(id)
    const add = trait?.params.statAdd
    if (!add || typeof add !== 'object') continue
    for (const [key, value] of Object.entries(add as Record<string, unknown>)) {
      if (typeof value === 'number' && key in stats) stats[key] += value
    }
  }
  return stats
}

export interface DerivedStats {
  hpBonus: number
  attackBonus: number
  hitBonus: number
  defenseBonus: number
  magicBonus: number
  stats: Record<string, number>
}

export function derivedStats(game: Game, actor: Actor): DerivedStats {
  const tune = tuningRec(game.content, 'growth')
  const base = pNum(tune, 'statBase')
  const stats = effectiveStats(game, actor)
  const over = (id: string) => stats[id] - base
  return {
    hpBonus: Math.round(over('vit') * pNum(tune, 'hpPerVit')),
    attackBonus: Math.round(over('str') * pNum(tune, 'attackPerStr')),
    hitBonus: Math.round(over('agi') * pNum(tune, 'hitPerAgi') + over('luk') * pNum(tune, 'hitPerLuk')),
    defenseBonus: Math.round(over('vit') * pNum(tune, 'defensePerVit')),
    magicBonus: Math.round(over('int') * pNum(tune, 'magicPerInt') + over('pie') * pNum(tune, 'magicPerPie')),
    stats,
  }
}

/** Level 1 keeps the record's attackMul. Later levels scale it. */
export function skillAttackFactor(level: number, attackMul: number, perLevel: number): number {
  return attackMul * (1 + Math.max(0, level - 1) * perLevel)
}

/** Level 1 keeps the record's power. Later levels scale it. */
export function skillPower(level: number, power: number, perLevel: number): number {
  return power * (1 + Math.max(0, level - 1) * perLevel)
}

export interface ActionRead {
  combat: CombatState | null
  seen: Set<string>
}

export function beginAction(combat: CombatState | null): ActionRead {
  return { combat, seen: new Set() }
}

export function weaponHands(game: Game, actor: Actor): number {
  const hands = game.content.weapons.get(actor.equipment.weapon)?.params.hands
  return hands === 2 ? 2 : 1
}

/** `one_handed` in a formula is the weapon's hand style. A two-handed weapon reads `two_handed` instead. */
export function formulaSkillIds(game: Game, key: string, hands: number): string[] {
  const raw = tuningRec(game.content, 'formulas').params[key]
  const ids = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  return ids.map((id) => (id === 'one_handed' && hands >= 2 ? 'two_handed' : id))
}

/** Sum of (level - 1) for every skill the formula lists. Each skill is counted once per action. */
export function readFormula(game: Game, actor: Actor, key: string, hands: number, action: ActionRead | null): number {
  const ids = formulaSkillIds(game, key, hands)
  if (action) {
    for (const id of ids) {
      if (action.seen.has(id)) continue
      action.seen.add(id)
      if (action.combat) noteUse(action.combat, actor.id, id)
    }
  }
  let levels = 0
  for (const id of ids) levels += Math.max(0, (actor.skills[id]?.level ?? 1) - 1)
  return levels
}

export function gearDefense(game: Game, actor: Actor): number {
  const derived = derivedStats(game, actor)
  const chara = game.content.charas.get(actor.charaId)
  let defense = derived.defenseBonus
  if (actor.category !== 'avatar' && chara && typeof chara.params.defense === 'number') defense += pNum(chara, 'defense')
  for (const slot of EQUIP_SLOTS) {
    if (slot === 'weapon') continue
    const piece = game.content.armor.get(actor.equipment[slot])
    if (piece) defense += pNum(piece, 'defense')
  }
  return defense
}

export function combatProfile(game: Game, actor: Actor, action: ActionRead | null = null): { attack: number; hitBonus: number; defense: number; via: string } {
  const tune = tuningRec(game.content, 'growth')
  const derived = derivedStats(game, actor)
  const chara = game.content.charas.get(actor.charaId)
  const weapon = game.content.weapons.get(actor.equipment.weapon)
  const bareAtk = chara && typeof chara.params.unarmedAttack === 'number' ? pNum(chara, 'unarmedAttack') : 1
  const bareHit = chara && typeof chara.params.unarmedHitBonus === 'number' ? pNum(chara, 'unarmedHitBonus') : 0
  const wAtk = weapon ? pNum(weapon, 'attack') : bareAtk
  const wHit = weapon ? pNum(weapon, 'hitBonus') : bareHit
  const hands = weaponHands(game, actor)
  const hitLevels = readFormula(game, actor, 'meleeHit', hands, action)
  const damageLevels = readFormula(game, actor, 'meleeDamage', hands, action)
  return {
    attack: Math.max(1, Math.round((wAtk + derived.attackBonus) * (1 + damageLevels * pNum(tune, 'skillPerLevel')))),
    hitBonus: wHit + derived.hitBonus + hitLevels * pNum(tune, 'hitPerSkillLevel'),
    defense: defenseTotal(game, actor, null),
    via: weapon?.name ?? '素手',
  }
}

export function defenseTotal(game: Game, actor: Actor, action: ActionRead | null): number {
  const tune = tuningRec(game.content, 'growth')
  const hands = weaponHands(game, actor)
  const guard = readFormula(game, actor, 'defense', hands, action)
  const evade = readFormula(game, actor, 'evasion', hands, action)
  return gearDefense(game, actor)
    + guard * pNum(tune, 'defensePerSkillLevel')
    + evade * pNum(tune, 'evasionPerSkillLevel')
}

export function spellPower(game: Game, actor: Actor, base: number, action: ActionRead | null): { hitBonus: number; power: number } {
  const tune = tuningRec(game.content, 'growth')
  const derived = derivedStats(game, actor)
  const hands = weaponHands(game, actor)
  const hitLevels = readFormula(game, actor, 'spellHit', hands, action)
  const powerLevels = readFormula(game, actor, 'spellPower', hands, action)
  return {
    hitBonus: derived.hitBonus + hitLevels * pNum(tune, 'hitPerSkillLevel'),
    power: (base + derived.magicBonus) * (1 + powerLevels * pNum(tune, 'magicPerLevel')),
  }
}

export function coldResist(game: Game, actor: Actor): number {
  let cold = 0
  for (const slot of EQUIP_SLOTS) {
    if (slot === 'weapon') continue
    const piece = game.content.armor.get(actor.equipment[slot])
    if (piece) cold += pNum(piece, 'coldResist')
  }
  return cold
}

export function applyHpBonus(actor: Actor, bonus: number) {
  if (!bonus) return
  actor.maxHp += bonus
  actor.hp += bonus
}

function destinationSlot(eq: Equipment, slot: string): EquipSlot | null {
  if (slot === 'weapon') return 'weapon'
  if (slot === 'accessory') return eq.accessory1 ? (eq.accessory2 ? 'accessory1' : 'accessory2') : 'accessory1'
  if ((EQUIP_SLOTS as readonly string[]).includes(slot)) return slot as EquipSlot
  return null
}

export function equipItem(game: Game, wearer: Actor, itemId: string): string | null {
  const gear = gearRecord(game, itemId)
  if (!gear) return '装備できない'
  const slot = destinationSlot(wearer.equipment, gear.slot)
  if (!slot) return 'スロットが不明'
  if (gear.kind === 'weapon' && slot !== 'weapon') return '武器スロットではない'
  if (gear.kind === 'armor' && slot === 'weapon') return '防具スロットではない'
  if (!removeItems(wearer.inventory, itemId, 1)) return `${gear.rec.name}を持っていない`
  const previous = wearer.equipment[slot]
  if (previous) addItems(wearer.inventory, previous, 1, stackMaxOf(game.content, previous))
  wearer.equipment[slot] = itemId
  game.log('action', `${wearer.name}は${gear.rec.name}を${SLOT_LABEL[slot]}に装備した`)
  return null
}

export function unequipSlot(game: Game, wearer: Actor, slot: string): string | null {
  if (!(EQUIP_SLOTS as readonly string[]).includes(slot)) return 'スロットが不明'
  const key = slot as EquipSlot
  const itemId = wearer.equipment[key]
  if (!itemId) return '何も装備していない'
  const added = addItems(wearer.inventory, itemId, 1, stackMaxOf(game.content, itemId))
  if (added < 1) return '所持がいっぱい'
  wearer.equipment[key] = ''
  game.log('action', `${wearer.name}は${game.itemName(itemId)}を外した`)
  return null
}

export function noteUse(combat: CombatState, actorId: string, skillId: string) {
  const key = `${actorId}:${skillId}`
  combat.uses[key] = (combat.uses[key] ?? 0) + 1
}

export function settleBattleXp(game: Game, combat: CombatState) {
  const tune = tuningRec(game.content, 'growth')
  const perUse = pNum(tune, 'xpPerUse')
  const cap = pNum(tune, 'xpCapPerBattle')
  const step = pNum(tune, 'weakerTierStep')
  const minScale = pNum(tune, 'minXpScale')
  for (const [key, uses] of Object.entries(combat.uses)) {
    if (uses <= 0) continue
    const split = key.indexOf(':')
    const actorId = key.slice(0, split)
    const skillId = key.slice(split + 1)
    const actor = game.actorById(actorId)
    if (!actor) continue
    const level = actor.skills[skillId]?.level ?? actor.magic[skillId]?.level ?? 1
    const gap = Math.max(0, level - combat.tier)
    const scale = Math.min(1, Math.max(minScale, 1 - gap * step))
    const gain = Math.min(cap, uses * perUse * scale)
    const skill = game.content.skills.get(skillId)
    const magic = game.content.magics.get(skillId)
    const name = skill?.name ?? magic?.name ?? skillId
    game.log('combat', `${actor.name} 経験 ${name} 使用${uses} +${gain.toFixed(1)}（倍率${scale.toFixed(2)}）`)
    if (gain > 0) grantXp(game, actor, skillId, gain)
  }
  combat.uses = {}
}

export function grantCraftXp(game: Game, actor: Actor) {
  const tune = tuningRec(game.content, 'growth')
  grantXp(game, actor, 'craft', pNum(tune, 'craftXp'))
}

export function grantXp(game: Game, actor: Actor, skillId: string, gain: number) {
  if (gain <= 0) return
  const skill = game.content.skills.get(skillId)
  const magic = game.content.magics.get(skillId)
  const table = skill ? actor.skills : actor.magic
  if (!skill && !magic) return
  const row = table[skillId] ?? { level: 1, xp: 0 }
  table[skillId] = row
  row.xp += gain
  const need = pNum(tuningRec(game.content, 'growth'), 'xpToLevelBase')
  const name = skill?.name ?? magic?.name ?? skillId
  while (row.xp + 1e-9 >= need * row.level) {
    row.xp -= need * row.level
    row.level += 1
    game.log('combat', `${actor.name}の${name}がレベル${row.level}になった`)
  }
}
