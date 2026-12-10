import type { Content, Rec } from '../data/types'
import type { Rng } from './rng'
import type { GeneratedPerson, PersonProfile } from './types'

const ADULT_FLOOR = 18

export function profileForChara(content: Content, chara: Rec, id: string): PersonProfile {
  const rules = content.people.get('rules')
  const faceDir = str(rules?.params.faceDir, '/data/img/faces')
  const standDir = str(rules?.params.standDir, '/data/img/standees')
  const sex = chara.params.sex === 'male' || chara.params.sex === 'female' ? chara.params.sex : ''
  return {
    sex,
    age: null,
    bust: null,
    waist: null,
    hip: null,
    cup: '',
    hairColor: '',
    hairstyle: '',
    eyeShape: '',
    vibe: '',
    archetypeId: '',
    archetypeName: '',
    row: chara.params.row === 'back' ? 'back' : 'front',
    blurb: chara.flavor,
    face: `${faceDir}/${id}.png`,
    standee: `${standDir}/${id}.png`,
  }
}

export function generatePerson(content: Content, rng: Rng, id: string): GeneratedPerson {
  const rules = content.people.get('rules')
  const sex = rng.next() < 0.5 ? 'female' : 'male'
  const age = rollAge(rng, rules)
  const body = rollBody(content, rng, sex, rules)
  const hair = pick(rng, ofCat(content, 'hair'))
  const style = pick(rng, ofCat(content, 'hairstyle'))
  const eye = pick(rng, ofCat(content, 'eye'))
  const arch = pick(rng, ofCat(content, 'archetype'))
  const surname = pick(rng, ofCat(content, 'name').filter((r) => r.params.kind === 'surname'))
  const given = pick(rng, ofCat(content, 'name').filter((r) => r.params.kind === 'given' && r.params.sex === sex))
  const name = `${pickStr(rng, surname.params.values)}${pickStr(rng, given.params.values)}`
  const sexLabel = sexWord(rules, sex)
  const hairColor = str(hair.params.label, hair.name)
  const hairstyle = str(style.params.label, style.name)
  const eyeShape = str(eye.params.shape, eye.name)
  const vibe = str(eye.params.vibe, '')
  const row = arch.params.row === 'back' ? 'back' : 'front'
  const faceDir = str(rules?.params.faceDir, '/data/img/faces')
  const standDir = str(rules?.params.standDir, '/data/img/standees')
  const profile: PersonProfile = {
    sex,
    age,
    bust: body.bust,
    waist: body.waist,
    hip: body.hip,
    cup: body.cup,
    hairColor,
    hairstyle,
    eyeShape,
    vibe,
    archetypeId: arch.id,
    archetypeName: arch.name,
    row,
    blurb: fill(str(content.people.get('blurb')?.params.text, '{name}は{age}歳。'), {
      name,
      age,
      sexLabel,
      hairColor,
      hairstyle,
      eyeShape,
      vibe,
      bust: body.bust,
      waist: body.waist,
      hip: body.hip,
      cup: body.cup,
    }),
    face: `${faceDir}/${id}.png`,
    standee: `${standDir}/${id}.png`,
  }
  const stats = readNumMap(arch.params.stats)
  return {
    id,
    name,
    stats,
    traits: strList(arch.params.traits),
    skills: strList(arch.params.skills),
    magic: strList(arch.params.magic),
    mp: typeof arch.params.mp === 'number' ? arch.params.mp : 0,
    equipment: {
      weapon: str(equipOf(arch.params.equipment).weapon, ''),
      body: str(equipOf(arch.params.equipment).body, ''),
    },
    profile,
  }
}

/** Empty string when the body matches its frame, the adult floor, and the cup cap. */
export function bodyProblem(content: Content, person: GeneratedPerson): string {
  const rules = content.people.get('rules')
  const profile = person.profile
  const floor = Math.max(ADULT_FLOOR, num(rules?.params.adultFloor, ADULT_FLOOR))
  if (profile.age == null || profile.age < floor) return `age ${profile.age}`
  if (profile.sex !== 'female' && profile.sex !== 'male') return 'sex'
  const cups = strList(rules?.params.cups)
  const cap = str(rules?.params.cupCap, 'H')
  if (!cups.includes(profile.cup)) return `cup ${profile.cup}`
  if (cups.indexOf(profile.cup) > cups.indexOf(cap)) return `cup over cap ${profile.cup}`
  const frame = content.people.get(profile.sex === 'female' ? 'frame_f' : 'frame_m')
  if (!frame || profile.waist == null || profile.hip == null || profile.bust == null) return 'size'
  const waist = pair(frame.params.waist)
  const hipOver = pair(frame.params.hipOverWaist)
  const bustOver = pair(frame.params.bustOverWaist)
  const maxOverHip = num(frame.params.maxBustOverHip, 8)
  if (profile.waist < waist[0] || profile.waist > waist[1]) return `waist ${profile.waist}`
  const hipDelta = profile.hip - profile.waist
  if (hipDelta < hipOver[0] || hipDelta > hipOver[1]) return `hip ${profile.hip}`
  const bustDelta = profile.bust - profile.waist
  if (bustDelta < bustOver[0] || bustDelta > bustOver[1]) return `bust ${profile.bust}`
  if (profile.bust > profile.hip + maxOverHip) return `bust over hip ${profile.bust}`
  if (!profile.blurb.includes('歳') || !profile.blurb.includes(person.name)) return 'blurb'
  return ''
}

function rollAge(rng: Rng, rules: Rec | undefined): number {
  const floor = Math.max(ADULT_FLOOR, num(rules?.params.adultFloor, ADULT_FLOOR), num(rules?.params.minAge, ADULT_FLOOR))
  const max = Math.max(floor, num(rules?.params.maxAge, 40))
  let age = floor + Math.floor(rng.next() * (max - floor + 1))
  if (age < ADULT_FLOOR) age = ADULT_FLOOR
  if (age < floor) age = floor
  if (age > max) age = max
  return age
}

function rollBody(content: Content, rng: Rng, sex: 'female' | 'male', rules: Rec | undefined): { bust: number; waist: number; hip: number; cup: string } {
  const frame = ofCat(content, 'frame').find((r) => r.params.sex === sex) ?? ofCat(content, 'frame')[0]
  const waistR = pair(frame?.params.waist)
  const hipR = pair(frame?.params.hipOverWaist)
  const bustR = pair(frame?.params.bustOverWaist)
  const maxOverHip = num(frame?.params.maxBustOverHip, 8)
  const waist = iint(rng, waistR[0], waistR[1])
  const hip = waist + iint(rng, hipR[0], hipR[1])
  let bust = waist + iint(rng, bustR[0], bustR[1])
  if (bust > hip + maxOverHip) bust = hip + maxOverHip
  if (bust < waist + bustR[0]) bust = waist + bustR[0]
  if (bust > hip + maxOverHip) bust = hip + maxOverHip
  const cups = strList(rules?.params.cups)
  const cap = str(rules?.params.cupCap, 'H')
  const table = cupTable(rules)
  let cup = cupFor(table, cups, bust - waist)
  const capAt = cups.indexOf(cap)
  if (capAt >= 0 && cups.indexOf(cup) > capAt) {
    cup = cap
    const next = table.find((row) => cups.indexOf(row.cup) > capAt)
    if (next && bust - waist >= next.min) bust = waist + next.min - 1
    if (bust > hip + maxOverHip) bust = hip + maxOverHip
    cup = cupFor(table, cups, bust - waist)
    if (capAt >= 0 && cups.indexOf(cup) > capAt) cup = cap
  }
  return { bust, waist, hip, cup }
}

function cupFor(table: { min: number; cup: string }[], cups: string[], delta: number): string {
  let cup = table[0]?.cup ?? cups[0] ?? 'A'
  for (const row of table) if (delta >= row.min && cups.includes(row.cup)) cup = row.cup
  return cup
}

function cupTable(rules: Rec | undefined): { min: number; cup: string }[] {
  const raw = rules?.params.cupTable
  if (!Array.isArray(raw)) return [{ min: 8, cup: 'A' }]
  const out: { min: number; cup: string }[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const rec = row as { min?: unknown; cup?: unknown }
    if (typeof rec.min === 'number' && typeof rec.cup === 'string') out.push({ min: rec.min, cup: rec.cup })
  }
  return out.length ? out : [{ min: 8, cup: 'A' }]
}

function ofCat(content: Content, category: string): Rec[] {
  return [...content.people.values()].filter((r) => r.category === category)
}

function pick<T>(rng: Rng, list: T[]): T {
  if (!list.length) throw new Error('people table is empty')
  return list[Math.min(list.length - 1, Math.floor(rng.next() * list.length))]
}

function pickStr(rng: Rng, raw: unknown): string {
  const list = strList(raw)
  if (!list.length) return ''
  return pick(rng, list)
}

function iint(rng: Rng, min: number, max: number): number {
  const a = Math.round(min)
  const b = Math.round(max)
  if (b <= a) return a
  return a + Math.floor(rng.next() * (b - a + 1))
}

function pair(raw: unknown): [number, number] {
  if (!Array.isArray(raw) || raw.length < 2) return [0, 0]
  return [num(raw[0], 0), num(raw[1], 0)]
}

function fill(text: string, map: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => (key in map ? String(map[key]) : ''))
}

function sexWord(rules: Rec | undefined, sex: 'female' | 'male'): string {
  const labels = rules?.params.sexLabel
  if (labels && typeof labels === 'object') {
    const word = (labels as Record<string, unknown>)[sex]
    if (typeof word === 'string') return word
  }
  return sex === 'female' ? '女性' : '男性'
}

function readNumMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = { str: 10, int: 10, pie: 10, vit: 10, agi: 10, luk: 10 }
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number') out[k] = v
  return out
}

function equipOf(raw: unknown): { weapon?: unknown; body?: unknown } {
  return raw && typeof raw === 'object' ? (raw as { weapon?: unknown; body?: unknown }) : {}
}

function strList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string' && v.length > 0)
}

function str(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback
}

function num(raw: unknown, fallback: number): number {
  return typeof raw === 'number' ? raw : fallback
}
