import { DATA_FILES } from './files'
import { missingImageWarning, monsterPortrait, racePortrait } from '../sim/images'
import type { Content, RawFile } from './types'
import { buildContent } from './validate'

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} を読めません (${res.status})`)
  return res.json() as Promise<unknown>
}

export async function loadGameData(): Promise<Content> {
  const base = `${import.meta.env.BASE_URL}data/`
  const raws: RawFile[] = await Promise.all(
    DATA_FILES.map(async (spec) => ({ name: spec.file, json: await fetchJson(base + spec.file) })),
  )
  const seen = new Set<string>()
  const schemas: RawFile[] = []
  for (const spec of DATA_FILES) {
    if (seen.has(spec.schema)) continue
    seen.add(spec.schema)
    schemas.push({ name: spec.schema, json: await fetchJson(base + 'schema/' + spec.schema) })
  }
  const content = buildContent(raws, schemas)
  const checks: { url: string; warning: string }[] = []
  for (const rec of content.charas.values()) {
    if (rec.category === 'monster' || rec.category === 'companion' || rec.category === 'animal') {
      checks.push({ url: monsterPortrait(rec.id), warning: missingImageWarning('monsters', rec.id) })
    }
  }
  for (const rec of content.races.values()) {
    checks.push({ url: racePortrait(rec.id), warning: missingImageWarning('race', rec.id) })
  }
  await Promise.all(checks.map(async (item) => {
    const res = await fetch(item.url)
    if (!res.ok) content.imageWarnings.push(item.warning)
  }))
  return content
}
