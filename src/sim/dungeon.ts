import { Rng } from './rng'
import type { Cell, DirName } from './types'

export const DIRS: DirName[] = ['n', 'e', 's', 'w']
export const DIR_JA = ['北', '東', '南', '西']
export const DX: Record<DirName, number> = { n: 0, e: 1, s: 0, w: -1 }
export const DY: Record<DirName, number> = { n: -1, e: 0, s: 1, w: 0 }
export const OPP: Record<DirName, DirName> = { n: 's', e: 'w', s: 'n', w: 'e' }

export function generateMaze(seed: number, w: number, h: number): Cell[][] {
  const rng = new Rng(seed)
  const cells: Cell[][] = []
  for (let y = 0; y < h; y++) {
    cells[y] = []
    for (let x = 0; x < w; x++) {
      cells[y][x] = {
        open: { n: false, e: false, s: false, w: false },
        checked: x === 0 && y === 0,
        stairs: false,
        start: x === 0 && y === 0,
        rescue: false,
      }
    }
  }
  const seen = Array.from({ length: h }, () => Array(w).fill(false))
  const stack: [number, number][] = [[0, 0]]
  seen[0][0] = true
  while (stack.length) {
    const [x, y] = stack[stack.length - 1]
    const options: { dir: DirName; x: number; y: number }[] = []
    for (const dir of DIRS) {
      const nx = x + DX[dir]
      const ny = y + DY[dir]
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[ny][nx]) continue
      options.push({ dir, x: nx, y: ny })
    }
    if (!options.length) {
      stack.pop()
      continue
    }
    const pick = options[Math.floor(rng.next() * options.length)]
    cells[y][x].open[pick.dir] = true
    cells[pick.y][pick.x].open[OPP[pick.dir]] = true
    seen[pick.y][pick.x] = true
    stack.push([pick.x, pick.y])
  }
  let best = { x: 0, y: 0, d: -1 }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = x + y
      if (d > best.d) best = { x, y, d }
    }
  }
  cells[best.y][best.x].stairs = true
  cells[best.y][best.x].checked = true
  return cells
}
