export const FALLBACK_PORTRAIT = '/data/img/monsters/_fallback.png'

export function monsterPortrait(id: string): string {
  return `/data/img/monsters/${id}.png`
}

export function racePortrait(id: string): string {
  return `/data/img/race/${id}.png`
}

export function missingImageWarning(kind: 'monsters' | 'race', id: string): string {
  return `[DATA] 画像がない ${kind}/${id}.png。代替を使います`
}
