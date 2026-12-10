import { pNum, stacks } from '../data/params'
import type { Rec } from '../data/types'
import { addItems, removeItems, stackMaxOf } from './items'
import { tuningRec } from './needs'
import type { Game } from './game'
import type { Actor, Entity } from './types'

export interface BrewNeed {
  id: string
  n: number
}

export interface BrewView {
  recipe: string
  name: string
  barrels: number
  brewing: number
  queued: number
  progress: number
  line: string
}

/** Integer batches from a pooled input. Remainder stays; nothing is deleted. */
export function brewYield(pool: Record<string, number>, needs: BrewNeed[]): { batches: number; remain: Record<string, number> } {
  const used = needs.filter((need) => need.n > 0)
  if (!used.length) return { batches: 0, remain: { ...pool } }
  let batches = Infinity
  for (const need of used) batches = Math.min(batches, Math.floor(((pool[need.id] ?? 0) + 1e-9) / need.n))
  if (!Number.isFinite(batches) || batches < 0) batches = 0
  const remain: Record<string, number> = {}
  const keys = new Set([...Object.keys(pool), ...used.map((need) => need.id)])
  for (const id of keys) {
    const have = pool[id] ?? 0
    const take = (used.find((need) => need.id === id)?.n ?? 0) * batches
    const left = have - take
    if (left > 1e-6) remain[id] = left
  }
  return { batches, remain }
}

export function brewNeeds(recipe: Rec): BrewNeed[] {
  const needs = stacks(recipe, 'input').map((s) => ({ id: s.id, n: s.n }))
  if (recipe.category !== 'brew') return needs
  const liquid = recipe.params.liquid as { id?: string; ml?: number } | undefined
  if (liquid && typeof liquid.id === 'string' && typeof liquid.ml === 'number') needs.push({ id: liquid.id, n: liquid.ml })
  return needs
}

export function brewViews(game: Game): BrewView[] {
  const out: BrewView[] = []
  for (const recipe of game.content.recipes.values()) {
    if (recipe.category !== 'brew') continue
    const brew = game.state.brews.find((row) => row.recipeId === recipe.id)
    const barrels = game.state.entities.filter((e) => e.brewRecipe === recipe.id).length
    const brewing = brew?.brewingUids.length ?? 0
    const queued = brew?.queuedUids.length ?? 0
    const cycle = Math.max(1, pNum(recipe, 'minutes'))
    const progress = brew?.running ? Math.min(1, brew.elapsedMin / cycle) : 0
    if (!barrels && !brew?.running && !Object.keys(brew?.held ?? {}).length) continue
    const panel = typeof recipe.params.panelName === 'string' ? recipe.params.panelName : recipe.name
    const shown = Math.round(progress * 100) / 100
    const pct = Math.round(shown * 100)
    out.push({
      recipe: recipe.id,
      name: recipe.name,
      barrels,
      brewing,
      queued,
      progress: shown,
      line: `${panel}樽 ${barrels}　醇造中${brewing}・次回待ち${queued}　${pct}%`,
    })
  }
  return out
}

export function brewRunning(game: Game): boolean {
  return game.state.brews.some((row) => row.running)
}

export function tryFill(game: Game, actor: Actor, ent: Entity, recipeId: string): string | null {
  const recipe = game.content.recipes.get(recipeId)
  if (!recipe || recipe.category !== 'brew') return '醇造のレシピではない'
  const def = game.content.buildings.get(ent.defId)
  const fns = Array.isArray(def?.params.functions) ? (def.params.functions as string[]) : []
  if (!fns.includes('brew')) return '樽ではない'
  if (ent.brewRecipe && ent.brewRecipe !== recipeId) return '別の酒の樽だ'
  let brew = game.state.brews.find((row) => row.recipeId === recipeId)
  if (brew && (brew.brewingUids.includes(ent.uid) || brew.queuedUids.includes(ent.uid))) return 'この樽は仕込み済み'
  const needs = brewNeeds(recipe)
  if (!hasNeeds(game, actor, needs)) return '材料が足りない'
  takeNeeds(game, actor, needs)
  if (!brew) {
    brew = {
      recipeId,
      elapsedMin: 0,
      running: false,
      current: {},
      next: {},
      held: {},
      brewingUids: [],
      queuedUids: [],
    }
    game.state.brews.push(brew)
  }
  ent.brewRecipe = recipeId
  const cycle = Math.max(1, pNum(recipe, 'minutes'))
  const join = pNum(tuningRec(game.content, 'brew'), 'joinProgress')
  const progress = brew.running ? brew.elapsedMin / cycle : 0
  const name = typeof recipe.params.panelName === 'string' ? recipe.params.panelName : recipe.name
  if (!brew.running || progress <= join + 1e-9) {
    addPool(brew.current, needs)
    brew.brewingUids.push(ent.uid)
    if (!brew.running) {
      brew.running = true
      brew.elapsedMin = 0
      game.log('action', `醇造開始 ${recipe.name}`)
    }
    game.log('action', `${name}樽が今の回に参加`)
  } else {
    addPool(brew.next, needs)
    brew.queuedUids.push(ent.uid)
    game.log('action', `${name}樽は次回待ち`)
  }
  return null
}

export function tickBrew(game: Game, dmins: number) {
  flushHeld(game)
  for (const brew of game.state.brews) {
    const alive = new Set(game.state.entities.map((e) => e.uid))
    brew.brewingUids = brew.brewingUids.filter((id) => alive.has(id))
    brew.queuedUids = brew.queuedUids.filter((id) => alive.has(id))
    if (!brew.running) continue
    const recipe = game.content.recipes.get(brew.recipeId)
    if (!recipe) continue
    brew.elapsedMin += dmins
    const cycle = Math.max(1, pNum(recipe, 'minutes'))
    if (brew.elapsedMin + 1e-6 < cycle) continue
    finishCycle(game, brew, recipe)
  }
  if (game.state.brewLoiterMin > 0) game.state.brewLoiterMin = Math.max(0, game.state.brewLoiterMin - dmins)
}

function finishCycle(game: Game, brew: { recipeId: string; elapsedMin: number; running: boolean; current: Record<string, number>; next: Record<string, number>; held: Record<string, number>; brewingUids: string[]; queuedUids: string[] }, recipe: Rec) {
  const needs = brewNeeds(recipe)
  const { batches, remain } = brewYield(brew.current, needs)
  brew.current = remain
  brew.elapsedMin = 0
  brew.brewingUids = []
  if (batches > 0) {
    const made: { id: string; n: number }[] = []
    for (const out of stacks(recipe, 'output')) made.push({ id: out.id, n: out.n * batches })
    game.log('action', `醇造完了 ${recipe.name} x${made.reduce((sum, row) => sum + row.n, 0)}`)
    for (const row of made) {
      const put = deliver(game, row.id, row.n)
      const left = row.n - put
      if (put > 0) game.log('action', `収納 ${game.itemName(row.id)} x${put}`)
      if (left > 0) {
        brew.held[row.id] = (brew.held[row.id] ?? 0) + left
        game.log('action', `樽に残った ${game.itemName(row.id)} x${left}`)
      }
    }
  } else game.log('action', `醇造の余りが残った ${recipe.name}`)
  mergeQueued(brew)
  const more = brew.brewingUids.length > 0 || brewYield(brew.current, needs).batches > 0
  brew.running = more
  if (more) game.log('action', `次の回を開始 ${recipe.name}`)
}

function mergeQueued(brew: { current: Record<string, number>; next: Record<string, number>; brewingUids: string[]; queuedUids: string[] }) {
  for (const [id, n] of Object.entries(brew.next)) brew.current[id] = (brew.current[id] ?? 0) + n
  brew.next = {}
  brew.brewingUids = brew.queuedUids
  brew.queuedUids = []
}

function flushHeld(game: Game) {
  if (!game.objectsByCategory('stash').length) return
  for (const brew of game.state.brews) {
    for (const [id, n] of Object.entries(brew.held)) {
      if (n <= 0) continue
      const put = deliver(game, id, n)
      if (put <= 0) continue
      const left = n - put
      if (left > 1e-9) brew.held[id] = left
      else delete brew.held[id]
      game.log('action', `収納 ${game.itemName(id)} x${put}`)
    }
  }
}

function deliver(game: Game, id: string, n: number): number {
  if (!game.objectsByCategory('stash').length || n <= 0) return 0
  return addItems(game.state.stash, id, n, stackMaxOf(game.content, id))
}

function hasNeeds(game: Game, actor: Actor, needs: BrewNeed[]): boolean {
  return needs.every((need) => {
    const rec = game.content.consumables.get(need.id)
    if (rec?.category === 'liquid') return (actor.water.contentsMl[need.id] ?? 0) + 1e-6 >= need.n
    return countAtLeast(actor, need.id, need.n)
  })
}

function countAtLeast(actor: Actor, id: string, n: number): boolean {
  const liquid = actor.water.contentsMl[id]
  if (typeof liquid === 'number') return liquid + 1e-6 >= n
  const stack = actor.inventory.find((s) => s.id === id)
  return (stack?.n ?? 0) >= n
}

function takeNeeds(game: Game, actor: Actor, needs: BrewNeed[]) {
  for (const need of needs) {
    const rec = game.content.consumables.get(need.id)
    if (rec?.category === 'liquid') actor.water.contentsMl[need.id] = (actor.water.contentsMl[need.id] ?? 0) - need.n
    else removeItems(actor.inventory, need.id, need.n)
  }
}

function addPool(pool: Record<string, number>, needs: BrewNeed[]) {
  for (const need of needs) pool[need.id] = (pool[need.id] ?? 0) + need.n
}
