export interface Rec {
  id: string
  name: string
  category: string
  flavor: string
  tags?: string[]
  params: Record<string, unknown>
}

export interface DataError {
  file: string
  recordId?: string
  path: string
  message: string
}

export interface FileInfo {
  name: string
  format: string
  version: number
  count: number
}

export interface Content {
  ok: boolean
  errors: DataError[]
  files: FileInfo[]
  weapons: Map<string, Rec>
  armor: Map<string, Rec>
  consumables: Map<string, Rec>
  tools: Map<string, Rec>
  charas: Map<string, Rec>
  races: Map<string, Rec>
  sizeClasses: Map<string, Rec>
  sizeMeta: { referenceWidth: number; referenceHeight: number }
  landscapes: Map<string, Rec>
  skills: Map<string, Rec>
  magics: Map<string, Rec>
  stats: Map<string, Rec>
  traits: Map<string, Rec>
  buildings: Map<string, Rec>
  objects: Map<string, Rec>
  recipes: Map<string, Rec>
  needs: Map<string, Rec>
  debuffs: Map<string, Rec>
  dungeons: Rec[]
  places: Rec[]
  worldMeta: { size: number; grid: number }
  tuning: Map<string, Rec>
  care: Rec[]
  livestock: Rec[]
  camps: Map<string, Rec>
  crops: Map<string, Rec>
  zones: Map<string, Rec>
  people: Map<string, Rec>
  imageWarnings: string[]
}

export interface RawFile {
  name: string
  json: unknown
}
