import type { Content } from '../data/types'
import type { DirName, Entity, Vec3 } from './types'

export function canonicalEdge(gx: number, gz: number, edge: DirName): string {
  if (edge === 'n') return `v:${gx}:${gz - 1}:${gz}`
  if (edge === 's') return `v:${gx}:${gz}:${gz + 1}`
  if (edge === 'w') return `h:${gz}:${gx - 1}:${gx}`
  return `h:${gz}:${gx}:${gx + 1}`
}

export function cellOf(pos: Vec3, grid: number): { gx: number; gz: number } {
  return { gx: Math.round(pos.x / grid), gz: Math.round(pos.z / grid) }
}

function encloses(content: Content, ent: Entity): boolean {
  if (ent.source !== 'building' || ent.gx == null || ent.gz == null || !ent.edge) return false
  const def = content.buildings.get(ent.defId)
  return def?.params.encloses === true
}

export function shelterSets(content: Content, entities: Entity[]): { solid: Set<string>; indoor: Set<string> } {
  const solid = new Set<string>()
  const enclose = new Set<string>()
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const ent of entities) {
    if (!encloses(content, ent) || ent.gx == null || ent.gz == null || !ent.edge) continue
    const def = content.buildings.get(ent.defId)
    const key = canonicalEdge(ent.gx, ent.gz, ent.edge)
    enclose.add(key)
    if (def?.params.passable !== true) solid.add(key)
    minX = Math.min(minX, ent.gx)
    maxX = Math.max(maxX, ent.gx)
    minZ = Math.min(minZ, ent.gz)
    maxZ = Math.max(maxZ, ent.gz)
  }
  const indoor = new Set<string>()
  if (!enclose.size) return { solid, indoor }
  minX -= 1
  maxX += 1
  minZ -= 1
  maxZ += 1
  const outdoor = new Set<string>()
  const queue: [number, number][] = []
  const push = (x: number, z: number) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return
    const key = `${x},${z}`
    if (outdoor.has(key)) return
    outdoor.add(key)
    queue.push([x, z])
  }
  for (let x = minX; x <= maxX; x++) {
    push(x, minZ)
    push(x, maxZ)
  }
  for (let z = minZ; z <= maxZ; z++) {
    push(minX, z)
    push(maxX, z)
  }
  const dirs: [number, number, DirName][] = [[0, -1, 'n'], [0, 1, 's'], [1, 0, 'e'], [-1, 0, 'w']]
  while (queue.length) {
    const [x, z] = queue.pop()!
    for (const [dx, dz, edge] of dirs) {
      if (enclose.has(canonicalEdge(x, z, edge))) continue
      push(x + dx, z + dz)
    }
  }
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      const key = `${x},${z}`
      if (!outdoor.has(key)) indoor.add(key)
    }
  }
  return { solid, indoor }
}
