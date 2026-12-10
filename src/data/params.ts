import type { Rec } from './types'

export function pNum(rec: Rec, key: string): number {
  const v = rec.params[key]
  if (typeof v !== 'number' || Number.isNaN(v)) {
    throw new Error(`[DATA] ${rec.id}.params.${key} は数値が必要です`)
  }
  return v
}

export function pStr(rec: Rec, key: string): string {
  const v = rec.params[key]
  if (typeof v !== 'string') throw new Error(`[DATA] ${rec.id}.params.${key} は文字列が必要です`)
  return v
}

export function pBool(rec: Rec, key: string): boolean {
  const v = rec.params[key]
  if (typeof v !== 'boolean') throw new Error(`[DATA] ${rec.id}.params.${key} は真偽値が必要です`)
  return v
}

export function pObj(rec: Rec, key: string): Record<string, unknown> {
  const v = rec.params[key]
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new Error(`[DATA] ${rec.id}.params.${key} はオブジェクトが必要です`)
  }
  return v as Record<string, unknown>
}

export function strList(rec: Rec, key: string): string[] {
  const v = rec.params[key]
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    throw new Error(`[DATA] ${rec.id}.params.${key} は文字列配列が必要です`)
  }
  return v as string[]
}

export interface Stack {
  id: string
  n: number
}

export function stacksOf(value: unknown): Stack[] {
  if (!Array.isArray(value)) return []
  const out: Stack[] = []
  for (const row of value) {
    if (!row || typeof row !== 'object') continue
    const id = (row as { id?: unknown }).id
    const n = (row as { n?: unknown }).n
    if (typeof id === 'string' && typeof n === 'number') out.push({ id, n })
  }
  return out
}

export function stacks(rec: Rec, key: string): Stack[] {
  return stacksOf(rec.params[key])
}
