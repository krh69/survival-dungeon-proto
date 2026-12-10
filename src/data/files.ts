/** Repo-root data files. `player.json` uses the same chara schema as `npcs.json`. */
export const DATA_FILES: { file: string; schema: string }[] = [
  { file: 'weapons.json', schema: 'weapon.schema.json' },
  { file: 'armor.json', schema: 'armor.schema.json' },
  { file: 'consumables.json', schema: 'consumable.schema.json' },
  { file: 'tools.json', schema: 'tool.schema.json' },
  { file: 'landscapes.json', schema: 'landscape.schema.json' },
  { file: 'races.json', schema: 'race.schema.json' },
  { file: 'sizeClasses.json', schema: 'sizeClass.schema.json' },
  { file: 'skills.json', schema: 'skill.schema.json' },
  { file: 'stats.json', schema: 'stat.schema.json' },
  { file: 'traits.json', schema: 'trait.schema.json' },
  { file: 'magic.json', schema: 'magic.schema.json' },
  { file: 'npcs.json', schema: 'chara.schema.json' },
  { file: 'player.json', schema: 'chara.schema.json' },
  { file: 'buildings.json', schema: 'building.schema.json' },
  { file: 'objects.json', schema: 'object.schema.json' },
  { file: 'recipes.json', schema: 'recipe.schema.json' },
  { file: 'needs.json', schema: 'need.schema.json' },
  { file: 'debuffs.json', schema: 'debuff.schema.json' },
  { file: 'dungeon.json', schema: 'dungeon.schema.json' },
  { file: 'world.json', schema: 'world.schema.json' },
  { file: 'balance.json', schema: 'tuning.schema.json' },
  { file: 'care.json', schema: 'care.schema.json' },
  { file: 'livestock.json', schema: 'livestock.schema.json' },
  { file: 'camp.json', schema: 'camp.schema.json' },
  { file: 'crops.json', schema: 'crop.schema.json' },
  { file: 'worldmap.json', schema: 'worldmap.schema.json' },
  { file: 'people.json', schema: 'people.schema.json' },
]

export const REQUIRED_CARE: { category: string; mode: string }[] = [
  { category: 'wash', mode: 'quick' },
  { category: 'wash', mode: 'full' },
  { category: 'relief', mode: 'open' },
  { category: 'relief', mode: 'bladder' },
  { category: 'relief', mode: 'bowels' },
  { category: 'sleep', mode: 'nap' },
  { category: 'sleep', mode: 'bed' },
  { category: 'sleep', mode: 'idle' },
  { category: 'sleep', mode: 'rest' },
  { category: 'sleep', mode: 'ground' },
]

export const REQUIRED_TUNING = ['time', 'field', 'combat', 'penalty', 'regen', 'weather', 'abduction', 'trauma', 'brew', 'growth', 'formulas', 'facility', 'floor', 'encounter', 'party', 'interact']

export const BUILDING_FUNCTIONS = ['sleep', 'cook', 'boil', 'heat', 'relief_bladder', 'relief_bowels', 'brew', 'craft', 'wash']
