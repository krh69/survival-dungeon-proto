import Ajv, { type ErrorObject } from 'ajv'
import { BUILDING_FUNCTIONS, REQUIRED_CARE, REQUIRED_TUNING } from './files'
import { stacksOf } from './params'
import type { Content, DataError, FileInfo, RawFile, Rec } from './types'

const ajv = new Ajv({ allErrors: true, strict: false })
const compiled = new Map<string, ReturnType<typeof ajv.compile>>()

interface Envelope {
  format?: unknown
  formatVersion?: unknown
  records?: unknown
  meta?: unknown
}

function isRec(v: unknown): v is Rec {
  if (!v || typeof v !== 'object') return false
  const r = v as Rec
  return typeof r.id === 'string' && typeof r.name === 'string' && typeof r.category === 'string' && typeof r.flavor === 'string' && !!r.params && typeof r.params === 'object'
}

function formatAjv(file: string, data: unknown, errors: ErrorObject[] | null | undefined): DataError[] {
  if (!errors?.length) return []
  return errors.map((err) => {
    const path = err.instancePath || '/'
    let recordId: string | undefined
    const m = path.match(/^\/records\/(\d+)/)
    if (m && data && typeof data === 'object') {
      const recs = (data as { records?: unknown[] }).records
      const rec = recs?.[Number(m[1])]
      if (rec && typeof rec === 'object' && typeof (rec as { id?: unknown }).id === 'string') {
        recordId = (rec as { id: string }).id
      }
    }
    const params = err.params as Record<string, unknown>
    let message = err.message ?? 'invalid'
    if (err.keyword === 'required') message = `必須項目 ${String(params.missingProperty)} がありません`
    else if (err.keyword === 'additionalProperties') message = `未知の項目 ${String(params.additionalProperty)} があります`
    else if (err.keyword === 'type') message = `型が違います（期待: ${String(params.type)}）`
    else if (err.keyword === 'enum') message = `許可されていない値です`
    else if (err.keyword === 'const') message = `決まった値と一致しません`
    else if (err.keyword === 'minLength') message = `空です`
    else if (err.keyword === 'minItems') message = `要素が足りません`
    else if (err.keyword === 'pattern') message = `id の形が違います（英小文字・数字・_）`
    return { file, recordId, path, message }
  })
}

function err(file: string, message: string, recordId?: string, path = '/'): DataError {
  return { file, recordId, path, message }
}

function indexMap(file: string, records: Rec[], map: Map<string, Rec>, errors: DataError[]) {
  for (const rec of records) {
    if (map.has(rec.id)) errors.push(err(file, `id が重複しています: ${rec.id}`, rec.id, '/id'))
    else map.set(rec.id, rec)
  }
}

function strArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string')
}

function num(rec: Rec, key: string): number | null {
  const v = rec.params[key]
  return typeof v === 'number' ? v : null
}

export function buildContent(raws: RawFile[], schemas: RawFile[]): Content {
  const errors: DataError[] = []
  const schemaByName = new Map(schemas.map((s) => [s.name, s.json]))
  const rawByName = new Map(raws.map((r) => [r.name, r.json]))
  const files: FileInfo[] = []
  const buckets = {
    weapons: new Map<string, Rec>(),
    armor: new Map<string, Rec>(),
    consumables: new Map<string, Rec>(),
    tools: new Map<string, Rec>(),
    charas: new Map<string, Rec>(),
    races: new Map<string, Rec>(),
    sizeClasses: new Map<string, Rec>(),
    landscapes: new Map<string, Rec>(),
    skills: new Map<string, Rec>(),
    magics: new Map<string, Rec>(),
    stats: new Map<string, Rec>(),
    traits: new Map<string, Rec>(),
    buildings: new Map<string, Rec>(),
    objects: new Map<string, Rec>(),
    recipes: new Map<string, Rec>(),
    needs: new Map<string, Rec>(),
    debuffs: new Map<string, Rec>(),
  }
  const dungeons: Rec[] = []
  const places: Rec[] = []
  const care: Rec[] = []
  const livestock: Rec[] = []
  const camps = new Map<string, Rec>()
  const crops = new Map<string, Rec>()
  const zones = new Map<string, Rec>()
  const people = new Map<string, Rec>()
  const tuning = new Map<string, Rec>()
  let worldMeta = { size: 40, grid: 2 }
  let sizeMeta = { referenceWidth: 1280, referenceHeight: 720 }
  let schemaFailed = false

  const fileToBucket: Record<string, Map<string, Rec> | 'dungeon' | 'world' | 'tuning' | 'care' | 'livestock' | 'chara'> = {
    'weapons.json': buckets.weapons,
    'armor.json': buckets.armor,
    'consumables.json': buckets.consumables,
    'tools.json': buckets.tools,
    'landscapes.json': buckets.landscapes,
    'races.json': buckets.races,
    'sizeClasses.json': buckets.sizeClasses,
    'skills.json': buckets.skills,
    'magic.json': buckets.magics,
    'stats.json': buckets.stats,
    'traits.json': buckets.traits,
    'npcs.json': 'chara',
    'player.json': 'chara',
    'buildings.json': buckets.buildings,
    'objects.json': buckets.objects,
    'recipes.json': buckets.recipes,
    'needs.json': buckets.needs,
    'debuffs.json': buckets.debuffs,
    'dungeon.json': 'dungeon',
    'world.json': 'world',
    'balance.json': 'tuning',
    'care.json': 'care',
    'livestock.json': 'livestock',
    'camp.json': camps,
    'crops.json': crops,
    'worldmap.json': zones,
    'people.json': people,
  }

  for (const raw of raws) {
    const spec = schemas.find((s) => s.name === expectedSchema(raw.name))
    const schema = spec ? schemaByName.get(spec.name) : undefined
    if (!spec || !schema || typeof schema !== 'object') {
      errors.push(err(raw.name, `スキーマがありません`))
      schemaFailed = true
      continue
    }
    let validate: ReturnType<typeof ajv.compile>
    try {
      const cached = compiled.get(spec.name)
      validate = cached ?? ajv.compile(schema)
      if (!cached) compiled.set(spec.name, validate)
    } catch (e) {
      errors.push(err(raw.name, `スキーマを解釈できません: ${e instanceof Error ? e.message : String(e)}`))
      schemaFailed = true
      continue
    }
    const ok = validate(raw.json)
    if (!ok) {
      schemaFailed = true
      errors.push(...formatAjv(raw.name, raw.json, validate.errors))
      continue
    }
    const env = raw.json as Envelope
    const records = (Array.isArray(env.records) ? env.records : []).filter(isRec)
    files.push({
      name: raw.name,
      format: String(env.format),
      version: Number(env.formatVersion),
      count: records.length,
    })
    const bucket = fileToBucket[raw.name]
    if (bucket === 'chara') indexMap(raw.name, records, buckets.charas, errors)
    else if (bucket === 'dungeon') dungeons.push(...records)
    else if (bucket === 'care') care.push(...records)
    else if (bucket === 'livestock') livestock.push(...records)
    else if (bucket === 'tuning') {
      for (const rec of records) {
        if (tuning.has(rec.category)) errors.push(err(raw.name, `tuning category が重複: ${rec.category}`, rec.id))
        else tuning.set(rec.category, rec)
      }
    } else if (bucket === 'world') {
      const meta = env.meta as { size?: number; grid?: number }
      worldMeta = { size: Number(meta?.size ?? 40), grid: Number(meta?.grid ?? 2) }
      places.push(...records)
    } else if (raw.name === 'sizeClasses.json') {
      const meta = env.meta as { referenceWidth?: number; referenceHeight?: number }
      sizeMeta = {
        referenceWidth: Number(meta?.referenceWidth ?? 1280),
        referenceHeight: Number(meta?.referenceHeight ?? 720),
      }
      indexMap(raw.name, records, buckets.sizeClasses, errors)
    } else if (bucket instanceof Map) indexMap(raw.name, records, bucket, errors)
  }

  for (const name of Object.keys(fileToBucket)) {
    if (!rawByName.has(name)) errors.push(err(name, 'ファイルがありません'))
  }

  const content: Content = {
    ok: false,
    errors,
    files,
    ...buckets,
    dungeons,
    places,
    worldMeta,
    sizeMeta,
    tuning,
    care,
    livestock,
    camps,
    crops,
    zones,
    people,
    imageWarnings: [],
  }

  if (!schemaFailed) crossCheck(content, errors)
  content.ok = errors.length === 0
  for (const e of errors) {
    console.error(`[DATA] ${e.file}${e.recordId ? ' ' + e.recordId : ''} ${e.path}: ${e.message}`)
  }
  if (content.ok) {
    for (const f of files) console.log(`[DATA] ${f.name} 読み込み OK (${f.count}件, format ${f.format} v${f.version})`)
  }
  return content
}

function expectedSchema(file: string): string {
  if (file === 'landscapes.json') return 'landscape.schema.json'
  if (file === 'races.json') return 'race.schema.json'
  if (file === 'sizeClasses.json') return 'sizeClass.schema.json'
  if (file === 'skills.json') return 'skill.schema.json'
  if (file === 'magic.json') return 'magic.schema.json'
  if (file === 'stats.json') return 'stat.schema.json'
  if (file === 'traits.json') return 'trait.schema.json'
  if (file === 'npcs.json' || file === 'player.json') return 'chara.schema.json'
  if (file === 'balance.json') return 'tuning.schema.json'
  if (file === 'consumables.json') return 'consumable.schema.json'
  const base = file.replace(/s\.json$/, '').replace(/\.json$/, '')
  const map: Record<string, string> = {
    weapon: 'weapon.schema.json',
    armor: 'armor.schema.json',
    tool: 'tool.schema.json',
    building: 'building.schema.json',
    object: 'object.schema.json',
    recipe: 'recipe.schema.json',
    need: 'need.schema.json',
    debuff: 'debuff.schema.json',
    dungeon: 'dungeon.schema.json',
    world: 'world.schema.json',
    care: 'care.schema.json',
    livestock: 'livestock.schema.json',
  }
  return map[base] ?? `${base}.schema.json`
}

function crossCheck(c: Content, errors: DataError[]) {
  const hasItem = (id: string) => c.consumables.has(id) || c.tools.has(id)
  const refItem = (file: string, rec: Rec, id: string, path: string) => {
    if (!c.consumables.has(id)) errors.push(err(file, `未知の消耗品 id: ${id}`, rec.id, path))
  }

  for (const [id, rec] of c.consumables) {
    if (rec.category === 'liquid') {
      if (rec.params.drinkable === true) {
        if (typeof rec.params.sipMl !== 'number') errors.push(err('consumables.json', '飲める液体には sipMl が必要です', id))
        if (!rec.params.use || typeof rec.params.use !== 'object') errors.push(err('consumables.json', '飲める液体には use が必要です', id))
      } else if (typeof rec.params.boilTo !== 'string') {
        errors.push(err('consumables.json', '飲めない液体には boilTo が必要です', id))
      } else if (!c.consumables.has(rec.params.boilTo)) {
        errors.push(err('consumables.json', `boilTo が未知です: ${String(rec.params.boilTo)}`, id))
      }
    }
    const use = rec.params.use
    if (use && typeof use === 'object') {
      for (const [k, v] of Object.entries(use as Record<string, unknown>)) {
        if (k === 'effect') continue
        if (typeof v !== 'number') errors.push(err('consumables.json', `use.${k} は数値です`, id))
        else if (!c.needs.has(k) || c.needs.get(k)?.category !== 'need') {
          errors.push(err('consumables.json', `use.${k} はニーズ id ではありません`, id))
        }
      }
    }
  }

  for (const [id, rec] of c.consumables) {
    if (rec.params.monsterDerived === true && typeof rec.params.guildPrice !== 'number') {
      errors.push(err('consumables.json', 'monsterDerived には guildPrice が必要です', id))
    }
  }

  for (const rec of c.people.values()) {
    if (rec.category !== 'archetype') continue
    for (const id of strArray(rec.params.skills)) {
      if (!c.skills.has(id)) errors.push(err('people.json', `未知の技能 ${id}`, rec.id))
    }
    for (const id of strArray(rec.params.traits)) {
      if (!c.traits.has(id)) errors.push(err('people.json', `未知の特性 ${id}`, rec.id))
    }
    const gear = rec.params.equipment
    if (gear && typeof gear === 'object') {
      for (const id of Object.values(gear as Record<string, unknown>)) {
        if (typeof id === 'string' && id && !c.weapons.has(id) && !c.armor.has(id)) {
          errors.push(err('people.json', `未知の装備 ${id}`, rec.id))
        }
      }
    }
  }
  if (!c.people.get('rules')) errors.push(err('people.json', 'rules がありません'))
  if (!c.people.get('blurb')) errors.push(err('people.json', 'template がありません'))

  for (const rec of c.tools.values()) {
    const accepts = rec.params.accepts
    if (Array.isArray(accepts)) {
      for (const id of accepts) {
        const liq = c.consumables.get(String(id))
        if (!liq || liq.category !== 'liquid') errors.push(err('tools.json', `accepts が液体ではありません: ${String(id)}`, rec.id))
      }
    }
  }

  for (const rec of c.charas.values()) {
    const inv = stacksOf(rec.params.inventory)
    for (const s of inv) {
      if (!hasItem(s.id)) errors.push(err(rec.category === 'avatar' ? 'player.json' : 'npcs.json', `所持品が未知です: ${s.id}`, rec.id))
    }
    const water = rec.params.water as { tool?: string; contentsMl?: Record<string, number> } | undefined
    if (water?.tool) {
      const tool = c.tools.get(water.tool)
      if (!tool || tool.category !== 'container') errors.push(err('npcs.json', `水容器が未知です: ${water.tool}`, rec.id))
      const accepts = new Set(Array.isArray(tool?.params.accepts) ? (tool.params.accepts as string[]) : [])
      for (const key of Object.keys(water.contentsMl ?? {})) {
        if (!accepts.has(key)) errors.push(err('npcs.json', `contentsMl が容器の accepts にありません: ${key}`, rec.id))
      }
    }
    const eq = rec.params.equipment as Record<string, unknown> | undefined
    if (eq && typeof eq === 'object') {
      for (const [slot, itemId] of Object.entries(eq)) {
        if (typeof itemId !== 'string' || !itemId) continue
        if (slot === 'weapon') {
          const weapon = c.weapons.get(itemId)
          if (!weapon) errors.push(err('player.json', `武器が未知です: ${itemId}`, rec.id))
          else if (weapon.params.slot !== 'weapon') errors.push(err('player.json', `武器スロットではない: ${itemId}`, rec.id))
        } else {
          const armor = c.armor.get(itemId)
          if (!armor) errors.push(err('player.json', `防具が未知です: ${itemId}`, rec.id))
          else if (armor.params.slot !== slot && !(armor.params.slot === 'accessory' && (slot === 'accessory1' || slot === 'accessory2'))) {
            errors.push(err('player.json', `${slot} に入らない: ${itemId}`, rec.id))
          }
        }
      }
    }
    for (const id of Array.isArray(rec.params.traits) ? rec.params.traits : []) {
      if (!c.traits.has(String(id))) errors.push(err('npcs.json', `特性が未知です: ${String(id)}`, rec.id))
    }
    for (const id of Array.isArray(rec.params.skills) ? rec.params.skills : []) {
      if (!c.skills.has(String(id))) errors.push(err('npcs.json', `技能が未知です: ${String(id)}`, rec.id))
    }
    for (const id of Array.isArray(rec.params.magic) ? rec.params.magic : []) {
      if (!c.magics.has(String(id))) errors.push(err('npcs.json', `魔法が未知です: ${String(id)}`, rec.id))
    }
    for (const d of stacksOf(rec.params.drops)) refItem('npcs.json', rec, d.id, '/params/drops')
    if (rec.category === 'animal' && rec.params.huntable === true && stacksOf(rec.params.drops).length === 0) {
      errors.push(err('npcs.json', 'huntable な動物には drops が必要です', rec.id))
    }
  }

  for (const rec of c.buildings.values()) {
    for (const s of stacksOf(rec.params.cost)) refItem('buildings.json', rec, s.id, '/params/cost')
    const fns = Array.isArray(rec.params.functions) ? (rec.params.functions as string[]) : []
    for (const fn of fns) {
      if (!BUILDING_FUNCTIONS.includes(fn)) errors.push(err('buildings.json', `未知の function: ${fn}`, rec.id))
    }
    if (fns.includes('heat')) {
      for (const key of ['heatBonus', 'heatRange', 'fuelMinutesPerItem']) {
        if (typeof rec.params[key] !== 'number') errors.push(err('buildings.json', `heat には ${key} が必要です`, rec.id))
      }
      if (typeof rec.params.fuelItem !== 'string' || !c.consumables.has(rec.params.fuelItem)) {
        errors.push(err('buildings.json', 'heat の fuelItem が未知です', rec.id))
      }
    }
  }

  for (const rec of c.objects.values()) {
    for (const s of stacksOf(rec.params.yield)) refItem('objects.json', rec, s.id, '/params/yield')
    for (const s of stacksOf(rec.params.startingItems)) {
      if (!hasItem(s.id)) errors.push(err('objects.json', `startingItems が未知です: ${s.id}`, rec.id))
    }
    if (typeof rec.params.liquid === 'string') {
      const liq = c.consumables.get(rec.params.liquid)
      if (!liq || liq.category !== 'liquid') errors.push(err('objects.json', `liquid が液体ではありません: ${rec.params.liquid}`, rec.id))
    }
  }

  const fnSet = new Set<string>()
  for (const b of c.buildings.values()) {
    const fns = Array.isArray(b.params.functions) ? (b.params.functions as string[]) : []
    fns.forEach((f) => fnSet.add(f))
  }
  for (const rec of c.recipes.values()) {
    const fn = String(rec.params.stationFunction)
    if (!fnSet.has(fn)) errors.push(err('recipes.json', `stationFunction を持つ建物がありません: ${fn}`, rec.id))
    for (const s of stacksOf(rec.params.input)) refItem('recipes.json', rec, s.id, '/params/input')
    for (const s of stacksOf(rec.params.output)) {
      if (!hasItem(s.id) && !c.weapons.has(s.id) && !c.armor.has(s.id)) {
        errors.push(err('recipes.json', `出力が未知です: ${s.id}`, rec.id, '/params/output'))
      }
    }
    const liquid = rec.params.liquid as { from?: string; to?: string; id?: string } | undefined
    if (rec.category === 'brew') {
      const id = liquid?.id ?? ''
      const liq = c.consumables.get(id)
      if (!liq || liq.category !== 'liquid') errors.push(err('recipes.json', `液体が未知です: ${id}`, rec.id, '/params/liquid/id'))
    } else {
      if (liquid?.from) refItem('recipes.json', rec, liquid.from, '/params/liquid/from')
      if (liquid?.to) refItem('recipes.json', rec, liquid.to, '/params/liquid/to')
    }
  }
  for (const rec of c.consumables.values()) {
    if (rec.params.traumaHeal != null && (typeof rec.params.traumaHeal !== 'number' || rec.params.traumaHeal < 0)) {
      errors.push(err('consumables.json', 'traumaHeal は0以上の数です', rec.id, '/params/traumaHeal'))
    }
  }

  for (const rec of c.debuffs.values()) {
    const when = rec.params.when as { needBelow?: { need?: string }; needAbove?: { need?: string } } | undefined
    for (const slot of [when?.needBelow, when?.needAbove]) {
      if (slot?.need && c.needs.get(slot.need)?.category !== 'need') {
        errors.push(err('debuffs.json', `条件のニーズが未知です: ${slot.need}`, rec.id))
      }
    }
  }
  for (const rec of c.needs.values()) {
    const overflow = rec.params.overflow as { applyDebuff?: string } | undefined
    if (overflow?.applyDebuff && !c.debuffs.has(overflow.applyDebuff)) {
      errors.push(err('needs.json', `overflow のデバフが未知です: ${overflow.applyDebuff}`, rec.id))
    }
  }
  for (const rec of c.care) {
    const id = rec.params.applyDebuff
    if (typeof id === 'string' && !c.debuffs.has(id)) errors.push(err('care.json', `applyDebuff が未知です: ${id}`, rec.id))
    const fn = rec.params.requiresBuildingFunction
    if (typeof fn === 'string' && !fnSet.has(fn)) errors.push(err('care.json', `requiresBuildingFunction を持つ建物がありません: ${fn}`, rec.id))
    if (typeof rec.params.minutes !== 'number' && typeof rec.params.untilHour !== 'number' && typeof rec.params.fatiguePerHour !== 'number') {
      errors.push(err('care.json', 'minutes か untilHour か fatiguePerHour が必要です', rec.id))
    }
  }
  for (const req of REQUIRED_CARE) {
    const hits = c.care.filter((r) => r.category === req.category && r.params.mode === req.mode)
    if (hits.length !== 1) errors.push(err('care.json', `ケア ${req.category}/${req.mode} は1件必要です（今 ${hits.length}）`))
  }
  for (const cat of REQUIRED_TUNING) {
    if (!c.tuning.has(cat)) errors.push(err('balance.json', `tuning category がありません: ${cat}`))
  }
  const partyTune = c.tuning.get('party')
  const slots = partyTune?.params.slots
  const rosterCap = partyTune?.params.rosterCap
  const starterSlot = partyTune?.params.starterSlot
  if (!Array.isArray(slots) || slots.length !== rosterCap) {
    errors.push(err('balance.json', 'slots の数は rosterCap と一致させます', partyTune?.id))
  }
  if (typeof starterSlot !== 'string' || !Array.isArray(slots) || !slots.includes(starterSlot)) {
    errors.push(err('balance.json', 'starterSlot は slots に必要です', partyTune?.id))
  }
  for (const key of ['facePattern', 'standeePattern']) {
    const pattern = partyTune?.params[key]
    if (typeof pattern !== 'string' || !pattern.includes('{slot}')) {
      errors.push(err('balance.json', `${key} に {slot} が必要です`, partyTune?.id))
    }
  }
  const temps = [...c.needs.values()].filter((n) => n.category === 'temperature')
  if (temps.length !== 1) errors.push(err('needs.json', `temperature は1件必要です（今 ${temps.length}）`))
  if (c.dungeons.length < 1) errors.push(err('dungeon.json', '生成ルールがありません'))
  if (c.landscapes.size < 1) errors.push(err('landscapes.json', '地形がありません'))
  for (const rec of c.landscapes.values()) {
    const races = rec.params.races
    if (!Array.isArray(races)) continue
    for (const id of races) {
      if (!c.races.has(String(id))) errors.push(err('landscapes.json', `種族が未知です: ${String(id)}`, rec.id))
    }
  }
  for (const rec of c.races.values()) {
    const size = rec.params.sizeClass
    if (typeof size !== 'string' || !c.sizeClasses.has(size)) {
      errors.push(err('races.json', `sizeClass が未知です: ${String(size)}`, rec.id, '/params/sizeClass'))
    }
  }
  for (const rec of c.weapons.values()) {
    if (rec.params.slot !== 'weapon') errors.push(err('weapons.json', 'slot は weapon です', rec.id, '/params/slot'))
    if (rec.params.hands !== 1 && rec.params.hands !== 2) errors.push(err('weapons.json', 'hands は 1 か 2 です', rec.id, '/params/hands'))
  }
  const armorSlots = new Set(['shield', 'head', 'body', 'arms', 'legs', 'feet', 'accessory', 'underwear'])
  for (const rec of c.armor.values()) {
    if (!armorSlots.has(String(rec.params.slot))) errors.push(err('armor.json', `slot が不明です: ${String(rec.params.slot)}`, rec.id, '/params/slot'))
  }
  const formulas = c.tuning.get('formulas')
  if (formulas) {
    for (const [key, list] of Object.entries(formulas.params)) {
      if (!Array.isArray(list)) continue
      for (const id of list) {
        if (!c.skills.has(String(id))) errors.push(err('balance.json', `式 ${key} の技能が未知です: ${String(id)}`, formulas.id, `/params/${key}`))
      }
    }
  }
  for (const rec of c.traits.values()) {
    const add = rec.params.statAdd
    if (!add || typeof add !== 'object') continue
    for (const key of Object.keys(add as Record<string, unknown>)) {
      if (!c.stats.has(key)) errors.push(err('traits.json', `能力が未知です: ${key}`, rec.id, '/params/statAdd'))
    }
  }
  for (const rec of c.charas.values()) {
    if (rec.category !== 'monster') continue
    if (rec.params.sizeClass != null && !c.sizeClasses.has(String(rec.params.sizeClass))) {
      errors.push(err('npcs.json', `sizeClass が未知です: ${String(rec.params.sizeClass)}`, rec.id, '/params/sizeClass'))
    }
    const race = c.races.get(String(rec.params.race ?? ''))
    if (!race) {
      errors.push(err('npcs.json', `種族が未知です: ${String(rec.params.race)}`, rec.id))
      continue
    }
    const mult = rec.params.multipliers as Record<string, unknown> | undefined
    for (const key of ['hp', 'attack', 'defense', 'hitBonus']) {
      if (!mult || typeof mult[key] !== 'number') errors.push(err('npcs.json', `倍率 ${key} が必要です`, rec.id))
      if (typeof race.params[key] !== 'number') errors.push(err('races.json', `基礎値 ${key} が必要です`, race.id))
    }
    for (const id of Array.isArray(rec.params.skills) ? rec.params.skills : []) {
      if (!c.skills.has(String(id))) errors.push(err('npcs.json', `技能が未知です: ${String(id)}`, rec.id))
    }
    for (const id of Array.isArray(rec.params.magic) ? rec.params.magic : []) {
      if (!c.magics.has(String(id))) errors.push(err('npcs.json', `魔法が未知です: ${String(id)}`, rec.id))
    }
  }

  let avatars = 0
  let companions = 0
  let caves = 0
  let waters = 0
  for (const place of c.places) {
    const ref = String(place.params.ref ?? '')
    if (place.category === 'place_chara') {
      const ch = c.charas.get(ref)
      if (!ch) errors.push(err('world.json', `chara が未知です: ${ref}`, place.id))
      else if (ch.category === 'monster') errors.push(err('world.json', '怪物はフィールドに置きません。地形の races から出します', place.id))
      else if (ch.category === 'avatar') avatars += 1
      else if (ch.category === 'companion') companions += 1
    } else {
      const obj = c.objects.get(ref)
      if (!obj) errors.push(err('world.json', `object が未知です: ${ref}`, place.id))
      else if (obj.category === 'cave') caves += 1
      else if (obj.category === 'water') waters += 1
    }
  }
  if (avatars !== 1) errors.push(err('world.json', `avatar の配置は1件必要です（今 ${avatars}）`))
  if (companions < 1) errors.push(err('world.json', 'companion の配置がありません'))
  if (caves < 1) errors.push(err('world.json', '洞窟オブジェクトの配置がありません'))
  if (waters < 1) errors.push(err('world.json', '水辺の配置がありません'))
  if (!(num({ id: 'meta', name: '', category: '', flavor: '', params: c.worldMeta as unknown as Record<string, unknown> }, 'grid')! > 0)) {
    errors.push(err('world.json', 'meta.grid が不正です'))
  }
}
