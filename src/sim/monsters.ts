import { pNum } from '../data/params'
import type { Content, Rec } from '../data/types'
import { monsterPortrait } from './images'
import { Rng } from './rng'

export interface ScaledMonster {
  id: string
  name: string
  variant: string
  tierMin: number
  image: string
  hp: number
  attack: number
  defense: number
  hitBonus: number
  attackMul: number
  skillName: string | null
  magicPower: number
  magicName: string | null
}

const STATS = ['hp', 'attack', 'defense', 'hitBonus'] as const

export function mixSeed(session: number, floor: number, salt: number): number {
  const x = (session ^ Math.imul(floor + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0
  return x || 1
}

export function growthFactor(tier: number, statGrowth: number): number {
  return 1 + (tier - 1) * statGrowth
}

export function scaleMonster(content: Content, npc: Rec, tier: number): ScaledMonster {
  const race = content.races.get(String(npc.params.race))
  const rules = content.dungeons[0]
  const floorTune = content.tuning.get('floor')
  const growth = floorTune && typeof floorTune.params.statGrowth === 'number'
    ? Number(floorTune.params.statGrowth)
    : (rules ? pNum(rules, 'statGrowth') : 0)
  const factor = growthFactor(tier, growth)
  const mult = (npc.params.multipliers ?? {}) as Record<string, unknown>
  const scaled: Record<string, number> = {}
  for (const key of STATS) {
    const base = race ? Number(race.params[key] ?? 0) : 0
    const mul = typeof mult[key] === 'number' ? (mult[key] as number) : 1
    const raw = base * mul * factor
    const rounded = Math.round(raw)
    scaled[key] = key === 'hp' || key === 'attack' ? Math.max(1, rounded) : Math.max(0, rounded)
  }
  const skillIds = Array.isArray(npc.params.skills) ? (npc.params.skills as string[]) : []
  const magicIds = Array.isArray(npc.params.magic) ? (npc.params.magic as string[]) : []
  const skill = skillIds.length ? content.skills.get(skillIds[0]) : undefined
  const magic = magicIds.length ? content.magics.get(magicIds[0]) : undefined
  return {
    id: npc.id,
    name: npc.name,
    variant: String(npc.params.variant ?? ''),
    tierMin: Number(npc.params.tierMin ?? 1),
    image: monsterPortrait(npc.id),
    hp: scaled.hp,
    attack: scaled.attack,
    defense: scaled.defense,
    hitBonus: scaled.hitBonus,
    attackMul: skill ? pNum(skill, 'attackMul') : 1,
    skillName: skill?.name ?? null,
    magicPower: magic ? pNum(magic, 'power') : 0,
    magicName: magic?.name ?? null,
  }
}

export interface FloorRoll {
  floor: number
  tier: number
  jitter: number
  landscapeId: string
  landscapeName: string
  mazeSeed: number
  eligible: ScaledMonster[]
  locked: { id: string; name: string; tierMin: number }[]
}

export function rollFloor(content: Content, sessionSeed: number, floor: number): FloorRoll {
  const rules = content.dungeons[0]
  const jitterMax = rules ? pNum(rules, 'tierJitter') : 0
  const rng = new Rng(mixSeed(sessionSeed, floor, 2))
  const list = [...content.landscapes.values()]
  const landscape = list[Math.floor(rng.next() * list.length)]
  const span = jitterMax * 2 + 1
  const jitter = jitterMax === 0 ? 0 : Math.floor(rng.next() * span) - jitterMax
  const tier = Math.max(1, floor + jitter)
  const raceIds = new Set(Array.isArray(landscape?.params.races) ? (landscape.params.races as string[]) : [])
  const monsters = [...content.charas.values()].filter(
    (c) => c.category === 'monster' && raceIds.has(String(c.params.race ?? '')),
  )
  const eligibleNpcs = monsters.filter((m) => Number(m.params.tierMin ?? 1) <= tier)
  const locked = monsters
    .filter((m) => Number(m.params.tierMin ?? 1) > tier)
    .map((m) => ({ id: m.id, name: m.name, tierMin: Number(m.params.tierMin) }))
  return {
    floor,
    tier,
    jitter,
    landscapeId: landscape?.id ?? '',
    landscapeName: landscape?.name ?? '',
    mazeSeed: mixSeed(sessionSeed, floor, 1),
    eligible: eligibleNpcs.map((npc) => scaleMonster(content, npc, tier)),
    locked,
  }
}

export function pickFrom<T>(rngValue: number, list: T[]): T | null {
  if (!list.length) return null
  return list[Math.min(list.length - 1, Math.floor(rngValue * list.length))]
}
