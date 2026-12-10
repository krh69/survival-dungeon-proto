import type { Content, Rec } from '../data/types'
import type { Stack } from './types'

export function countOf(inv: Stack[], id: string): number {
  return inv.find((s) => s.id === id)?.n ?? 0
}

export function stackMaxOf(content: Content, id: string): number {
  const c = content.consumables.get(id)
  if (c && typeof c.params.stackMax === 'number') return c.params.stackMax
  const t = content.tools.get(id)
  if (t && typeof t.params.stackMax === 'number') return t.params.stackMax
  const w = content.weapons.get(id)
  if (w && typeof w.params.stackMax === 'number') return w.params.stackMax
  const a = content.armor.get(id)
  if (a && typeof a.params.stackMax === 'number') return a.params.stackMax
  return 1
}

export function addItems(inv: Stack[], id: string, n: number, max: number): number {
  let stack = inv.find((s) => s.id === id)
  if (!stack) {
    stack = { id, n: 0 }
    inv.push(stack)
  }
  const add = Math.min(Math.max(0, max - stack.n), n)
  stack.n += add
  if (stack.n <= 0) inv.splice(inv.indexOf(stack), 1)
  return add
}

export function removeItems(inv: Stack[], id: string, n: number): boolean {
  const stack = inv.find((s) => s.id === id)
  if (!stack || stack.n < n) return false
  stack.n -= n
  if (stack.n <= 0) inv.splice(inv.indexOf(stack), 1)
  return true
}

export function foodScore(content: Content, id: string): number {
  const rec = content.consumables.get(id)
  if (!rec || rec.category !== 'food') return -1
  const use = rec.params.use as { hunger?: unknown } | undefined
  return typeof use?.hunger === 'number' ? use.hunger : 0
}

export function bestFood(content: Content, inv: Stack[]): Rec | null {
  let best: Rec | null = null
  let score = -1
  for (const s of inv) {
    if (s.n <= 0) continue
    const sc = foodScore(content, s.id)
    if (sc < 0) continue
    if (sc > score) {
      score = sc
      best = content.consumables.get(s.id) ?? null
    }
  }
  return best
}

export function waterTotal(contents: Record<string, number>): number {
  return Object.values(contents).reduce((a, b) => a + b, 0)
}
