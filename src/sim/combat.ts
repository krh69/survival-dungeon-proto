import { pNum } from '../data/params'
import { tuningRec } from './needs'
import type { Game } from './game'

export interface StrikeSide {
  name: string
  attack: number
  hitBonus: number
  via: string
}

export function strike(
  game: Game,
  atk: StrikeSide,
  def: { name: string; defense: number },
  defenseBonus = 0,
): { hit: boolean; damage: number; roll: number } {
  const tune = tuningRec(game.content, 'combat')
  const die = pNum(tune, 'hitDie')
  const threshold = pNum(tune, 'hitThreshold')
  const minDamage = pNum(tune, 'minDamage')
  const roll = 1 + Math.floor(game.rng.nextRoll() * die)
  const defense = def.defense + defenseBonus
  const hit = roll + atk.hitBonus >= threshold + defense
  const damage = hit ? Math.max(minDamage, atk.attack) : 0
  const bonus = defenseBonus ? ` 防御態勢+${defenseBonus}` : ''
  game.log(
    'combat',
    `戦闘ロール d${die}=${roll} ${atk.name}（${atk.via}）命中+${atk.hitBonus} 攻撃${atk.attack} 対 ${def.name} 防御${defense}${bonus} → ${hit ? `命中 ダメージ${damage}` : '外れ'}`,
  )
  return { hit, damage, roll }
}
