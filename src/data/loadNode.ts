import fs from 'node:fs'
import path from 'node:path'
import { DATA_FILES } from './files'
import type { Content, RawFile } from './types'
import { buildContent } from './validate'

export function dataDir(): string {
  return path.resolve(process.cwd(), 'data')
}

export function loadGameDataFromDisk(dir = dataDir()): Content {
  const raws: RawFile[] = DATA_FILES.map((spec) => ({
    name: spec.file,
    json: JSON.parse(fs.readFileSync(path.join(dir, spec.file), 'utf8')) as unknown,
  }))
  const schemas: RawFile[] = []
  const seen = new Set<string>()
  for (const spec of DATA_FILES) {
    if (seen.has(spec.schema)) continue
    seen.add(spec.schema)
    schemas.push({
      name: spec.schema,
      json: JSON.parse(fs.readFileSync(path.join(dir, 'schema', spec.schema), 'utf8')) as unknown,
    })
  }
  return buildContent(raws, schemas)
}
