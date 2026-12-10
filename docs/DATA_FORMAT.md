# Data formats (v1)

These files are the master tables. The core loads them at startup, checks each one against the JSON Schema in `data/schema/`, then checks references between files. A bad or missing field is a `[DATA]` error on the console and, in the browser, a screen that refuses to boot.

Elin / Elona keep one row per thing in sheets such as SourceChara and SourceThing: an id, a name, a category, and columns that say what it does. This project uses the same idea as separate JSON files. It is not a copy of Elin's columns. The field names here are ours, and they are meant to be revised.

## Shared record

Every file is:

```json
{ "format": "<name>", "formatVersion": 1, "records": [ { } ] }
```

`world.json` also has `meta`.

Every record has:

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Stable key. Pattern `^[a-z][a-z0-9_]*$`. Unique inside the file. Chara ids are unique across `player.json` and `npcs.json`. |
| `name` | string | yes | Text the game shows. |
| `category` | string | yes | Which behaviour branch the core uses. Allowed values are listed per file. |
| `flavor` | string | yes | Description. Shown when you stand near the thing, and written into some logs. Not a stat. |
| `params` | object | yes | The functional numbers and links. Shape depends on `category`. |
| `tags` | string[] | no | Unused by the core. Free labels for later. |

Unknown keys inside `params` are allowed (the schema does not reject them). The core ignores a key until a branch reads it. Unknown keys on the record itself (`flaver` instead of `flavor`) are rejected. A wrong `category` is rejected.

`formatVersion` is `1`. Bump it when a change breaks existing files.

## How the core stays loose

- It looks up records by **id** and switches on **category** (and, for care, on `params.mode`). It does not switch on the id string `stone_knife` or `wash_quick`.
- Stats such as weapon attack are read from the loaded record when the action happens. Equipment stores ids only.
- Needs, inventories, positions, and hit points are runtime state. Their starting values are copied out of the records when a session starts.
- Adding another weapon, food, or monster is a new record. Adding a **new category** also needs a schema `enum` / `if-then`, and a core branch that understands it. Both steps are listed under each file.

## weapons.json — format `weapon`

Schema: `data/schema/weapon.schema.json`

| params (category `melee`) | Type | Meaning |
| --- | --- | --- |
| `attack` | number | Damage on a hit. |
| `hitBonus` | number | Added to the d20. |
| `range` | number | Field attack reach in metres. |
| `cooldownSec` | number | Real seconds between field swings. Not scaled by time. |
| `damageType` | string | Label only in v1 (`slash`). |
| `equipSlot` | string | Slot name (`hand`). |

Sample: `stone_knife` / 石のナイフ.

## armor.json — format `armor`

| params (category `body`) | Type | Meaning |
| --- | --- | --- |
| `defense` | number | Added to the defender's side of the hit check. |
| `equipSlot` | string | `body`. |
| `coldResist` | number | Added to the perceived temperature of the wearer. |

Sample: `traveler_clothes` / 旅人の服.

## consumables.json — format `consumable`

Categories: `material`, `food`, `liquid`, `scroll`.

| params | Categories | Meaning |
| --- | --- | --- |
| `stackMax` | material, food, scroll | Max carried in one stack. |
| `use` | food, scroll, drinkable liquid | Need deltas and/or an effect. |
| `use.hunger` `thirst` `fatigue` `cleanliness` `bladder` `bowels` | food / liquid | Added to that need when used. |
| `traumaHeal` | food | Fixed trauma points removed when the item is eaten. `0` means none. Missing means none. |
| `use.effect` | scroll | Only `escape_dungeon` in v1. The core finds the escape item by this effect, not by id. |
| `drinkable` | liquid | If true, it can be drunk. |
| `sipMl` | drinkable liquid | Millilitres per drink. |
| `boilTo` | undrinkable liquid | Liquid id it becomes when boiled. |

A new need id has to be added to `use.properties` in the schema before a food can restore it.

Samples: `wood`, `stone`, `berry` (traumaHeal 0), `raw_meat` (0), `cooked_meat` (12), `berry_wine` / ベリー酒 (30, plus `use.bladder` 15), `dirty_water`, `clean_water`, `escape_scroll`.

## tools.json — format `tool`

| params (category `container`) | Type | Meaning |
| --- | --- | --- |
| `capacityMl` | number | Total millilitres of all liquids in the container. |
| `collectMl` | number | Millilitres gained per scoop, capped by free space. |
| `stackMax` | number | How many of this tool stack. |
| `accepts` | string[] | Liquid ids the container may hold. |

Liquids are not item stacks. They live on the actor as `contentsMl`, keyed by consumable id. The actor's `water.tool` points at this record.

Sample: `waterskin` / 水袋.

## npcs.json and player.json — format `chara`

Same schema: `data/schema/chara.schema.json`.

`player.json` holds the avatar. `npcs.json` holds companions, animals, and monsters. One format for all of them.

| category | Who | Required params beyond the shared block |
| --- | --- | --- |
| `avatar` | the player | `equipment.weapon`, `equipment.armor`, `inventory`, `water` |
| `companion` | the follower | `defense`, `unarmedAttack`, `unarmedHitBonus`, `joinExpedition`, `aiParams`, `inventory`, `water` |
| `animal` | field creature | `defense`, `fleeSpeed`, `fleeMinutes`, `wanderRadius`, `wanderMin`, `wanderMax`, `drops` |
| `monster` | dungeon enemy | `attack`, `defense`, `hitBonus` |

Avatar, companion, and animal share `hp`, `speed`, `shape`, `color`, `ai`, `hostile`, `huntable`. Avatar and companion also have `bodyTemp`. Monsters do not store `hp` or attack numbers; see the monster table.

`ai` is fixed per category: `player`, `companion`, `wander_flee`, `dungeon_enemy`.

`aiParams` (companion only): `eatBelowHunger`, `drinkBelowThirst`, `sleepAboveFatigue`, `sleepEmergency`, `toiletBladder`, `toiletBowels`, `warmBelowTemp`, `followDistance`, `washBelowCleanliness`, `washFullBelowCleanliness`, `idleSleepFatigue`. At or below `washBelowCleanliness` the companion walks to water. At or below `washFullBelowCleanliness` they use the full wash; otherwise the quick wash.

`shape` is a presentation hint. The renderer knows: `capsule`, `deer`, `tree`, `bush`, `sphere`, `rock`, `water`, `cave`, `campfire`, `bed`, `toilet`, `wall`, `floor`, `farm`, `stash` (anything else is a box).

Only `avatar` and `companion` run the need system. `animal` is hunted. A monster placed in `world.json` is a validation error. Monsters appear only from a landscape's race list.

Optional `needs` object overrides starting need values for avatar and companion.

Monster params:

| Field | Type | Meaning |
| --- | --- | --- |
| `race` | string | Race id. |
| `variant` | string | The job/type half of "Goblin XX". `plain` is the unmarked one. |
| `tierMin` | integer | Smallest tier at which this variant may appear. |
| `multipliers` | object | One number per race base stat (`hp`, `attack`, `defense`, `hitBonus`). Plain goblin is all `1`. |
| `skills` | string[] | Skill ids. The first one, if any, multiplies this monster's attack. |
| `magic` | string[] | Magic ids. The first one, if any, adds its `power` to this monster's attack. |
| `image` | string | Picture used in the dungeon. No 3D mesh. |

Field samples: `player`, `companion` / 仲間, `deer` / 鹿. Monster samples: `goblin` / ゴブリン, `goblin_archer` / ゴブリンの射手, `goblin_shaman` / ゴブリンの祈祷師.

## landscapes.json — format `landscape`

Schema: `data/schema/landscape.schema.json`

`category` is the landscape kind: `cave`, `ruins`, `civilized`, `outdoors`, `eldritch`.

| params | Type | Meaning |
| --- | --- | --- |
| `races` | string[] | Race ids that can appear here. This is the encounter table. An empty list means no monsters. |

A new monster is a race record, an NPC record that points at it, and that race id added to a landscape. No code change.

Samples: `cave` / 洞窟, `ruins` / 遺跡, `civilized` / 街の建築, `outdoors` / 屋外, `eldritch` / 異界. This prototype lists `goblin` on every landscape because that is the only race.

## races.json — format `race`

This file sits above the NPC file. A race is base stats, not someone you meet.

| params (category `base`) | Type | Meaning |
| --- | --- | --- |
| `hp` | number | Base hit points. |
| `attack` | number | Base attack. |
| `defense` | number | Base defense. |
| `hitBonus` | number | Base hit bonus. |
| `sizeClass` | string | Id in `sizeClasses.json`. The portrait box. An NPC `params.sizeClass` overrides it. |

Sample: `goblin` / ゴブリン (hp 8, attack 3, defense 1, hitBonus 1, sizeClass `small`). `porx` is `medium`. `ant` is `medium` and that default is provisional.

## sizeClasses.json — format `sizeClass`

`meta.referenceWidth` and `meta.referenceHeight` are the viewport the pixel boxes were chosen for (1280×720).

| params (category `box`) | Type | Meaning |
| --- | --- | --- |
| `width` | number | Portrait box width in reference pixels. |
| `height` | number | Portrait box height in reference pixels. |

Shipped ids: `tiny` 特小型 128×128, `small` 小型 256×256, `medium` 中型 384×384, `large` 大型 512×512, `huge` 特大型 712×640. An unknown `sizeClass` on a race or NPC is a `[DATA]` error. The picture is contained in the box and is not scaled up. If the battle area is smaller than the boxes, every box uses the same scale below 1, and that scale is logged.

## skills.json — format `skill`

| params (category `attack`) | Type | Meaning |
| --- | --- | --- |
| `attackMul` | number | Multiplies the monster's scaled attack when it strikes. |

Sample: `power_shot` / 強射, `attackMul` 1.5.

## magic.json — format `magic`

| params (category `attack`) | Type | Meaning |
| --- | --- | --- |
| `power` | number | Added to the monster's scaled attack when it strikes. |

Sample: `ember` / 火種, `power` 4.

A new effect kind needs a schema change and a core branch. Pointing a new monster at these existing ids does not.

## buildings.json — format `building`

| params | Type | Meaning |
| --- | --- | --- |
| `cost` | `{id,n}[]` | Consumables removed when placed. |
| `occupies` | `floor` \| `edge` \| `cell` | Grid layer. Floors stack under furniture. Walls use an edge. |
| `shape`, `color` | string | Presentation. |
| `functions` | string[] | What the piece can do. Vocabulary: `sleep`, `cook`, `boil`, `heat`, `relief_bladder`, `relief_bowels`, `brew`, `craft`. |
| `heatBonus`, `heatRange` | number | Required if `functions` contains `heat`. Added to perceived temperature inside `heatRange` metres. The strongest fire wins; they do not add. |
| `fuelItem` | string | Consumable burned to light a heat piece. |
| `fuelMinutesPerItem` | number | Game minutes one fuel item burns. |

Samples: `floor`, `wall`, `bed`, `campfire` / 焚火, `toilet_small` / 小便器, `toilet_large` / 大便器, `barrel` / 樽 (`functions: ["brew"]`, cost 4 wood).

## objects.json — format `object`

World kinds that are not characters and not player-built.

| category | Required params | Meaning |
| --- | --- | --- |
| `resource` | `interact: "gather"`, `yield`, `charges`, `regrowMinutes`, `gatherMinutes`, `shape`, `color` | Chop / pick / mine. |
| `water` | `interact: "water"`, `liquid`, `shape`, `color` | `liquid` is the consumable id a scoop creates. |
| `cave` | `interact: "cave"`, `shape`, `color` | Entrance to the dungeon. |
| `stash` | `interact: "stash"`, `shape`, `color`, optional `startingItems` | Shared pile. Every stash object uses the one camp inventory. |
| `farm_placeholder` | `interact: "none"`, `note`, `shape`, `color` | The one field plot. Sowing and the core clock grow whatever crop is assigned. |

Samples: `berry_bush` / 茂み, `tree` / 木, `rock` / 岩, `pond` / 水辺, `cave_mouth` / 洞窟, `supply_stash` / 荷物, `farm_plot` / 畑.

## recipes.json — format `recipe`

| category | Required params | Meaning |
| --- | --- | --- |
| `cook` | `stationFunction`, `minutes`, `requireLit`, `input`, `output` | Turns item stacks into item stacks at a building whose `functions` include `stationFunction`. |
| `craft` | `stationFunction` (`craft`), `minutes`, `input`, `output` | Same input/output shape as cooking, at a workbench. Output may be a weapon or armor id. |
| `process_liquid` | `stationFunction`, `minutes`, `requireLit`, `liquid.from`, `liquid.to`, `liquid.all` | Moves millilitres in the actor's container. `all: true` moves the whole amount. |
| `brew` | `stationFunction` (`brew`), `minutes`, `liquid.id`, `liquid.ml`, `input`, `output`, optional `panelName` | One shared cycle per recipe for every barrel of that recipe. See below. |

Samples: `cook_meat` / 肉を焼く, `boil_water` / 水を沸かす, `brew_berry_wine` / ベリー酒 (400 ml clean water + 4 berries, 240 minutes, panel `ベリー`).

### Brewing

Barrels are buildings. Filling one barrel, from the actor's inventory and waterskin, adds exactly one recipe's inputs to a pool. All barrels of that recipe share one timer on the core, not a timer per barrel.

`balance.json` category `brew` `joinProgress` (0.3) is the acceptance window. A fill at progress `<= joinProgress` joins the current cycle. A later fill is queued for the next cycle. Output count is `floor` of each pooled input divided by the recipe amount. Remainder stays in the pool and is never deleted. On completion the whole output is added to the shared stash in one step. If the stash is missing or the stack is full, the overflow stays on the recipe (`held`) until space exists. The companion may walk to a barrel and loiter `loiterMinutes` (0.15 game minutes) when `loiterIntervalMin` (40) has passed. That loiter does not move items.

`getState().brews[]` is `{ recipe, name, barrels, brewing, queued, progress, line }`. `progress` is 0..1. The line looks like `ベリー樽 3　醸造中2・次回待ち1　33%`.

## needs.json — format `need`

| category | Required params | Meaning |
| --- | --- | --- |
| `need` | `initial`, `min`, `max`, `higherIsBetter`, `perGameHour` | Drift per game hour. Optional `collapseAt`: at or past it, that actor collapses. Optional `wakeAt`: while sleeping, reaching it wakes the actor. Optional `overflow`: `{ set, log, cleanlinessAdd?, applyDebuff? }` when the value hits `max`. |
| `temperature` | `initial`, `comfortBody`, `comfortAmbient`, `coldSlope`, `lerpPerHour`, `ambientDay`, `ambientNight`, `dayStartHour`, `nightStartHour`, `criticalLow`, `criticalHigh` | One record. Drives the clock's ambient temperature and body temperature. See Assumptions for the formula. |

Need ids in this prototype: `hunger` (満腹, higher is better), `thirst` (水分), `fatigue` (疲労, higher is worse), `cleanliness` (清潔), `bladder` (尿意), `bowels` (便意), plus `body_temperature`.

## debuffs.json — format `debuff`

| category | Required params | Meaning |
| --- | --- | --- |
| `condition` | `when`, `effects` | Applied and removed when `when` matches. |
| `timed` | `defaultMinutes`, `effects` | Applied by care or by a need overflow. Counts down. |

`when` may contain `needBelow`, `needAbove` (`{ need, value }`), `bodyTempBelow`, `bodyTempAbove`. Multiple keys are AND. Comparisons are strict (`<` / `>`).

`effects`: `hpPerHour`, `moveMul`, `detectionMul`. Detection multipliers from several debuffs multiply together.

Samples: `starving`, `dehydrated`, `exhausted`, `smelly` / 体臭, `hypothermia`, `soiled`.

## care.json — format `care`

The core finds a care record by **category + `params.mode`**, not by id. These pairs must exist exactly once:

| category | mode | Role |
| --- | --- | --- |
| `wash` | `quick` | Short wash. |
| `wash` | `full` | Full wash. |
| `relief` | `open` | No fixture. Partial, dirty. |
| `relief` | `bladder` | Urine fixture. |
| `relief` | `bowels` | Bowel fixture. |
| `sleep` | `nap` | Short rest. |
| `sleep` | `bed` | Sleep until `untilHour`. |
| `sleep` | `rest` | Bedridden trauma sleep. Length is the remaining points at the bed rate. |
| `sleep` | `ground` | Bedridden sleep with no bed. Uses the ground rate. |

Params that the core reads:

| Param | Meaning |
| --- | --- |
| `minutes` | Game minutes the action takes. Required unless `untilHour` is set. |
| `untilHour` | Sleep until that hour (next day if already past it). |
| `requires` | `water` means a water object must be in `waterRange`. |
| `requiresBuildingFunction` | Must be used at a building with that function. |
| `${needId}Add` / `${needId}Set` | Applied when the action finishes. |
| `applyDebuff` | Debuff id applied on finish. |
| `clearsAbducted` | If the sleeper is the avatar, clears the abducted flag. |
| `traumaHeal` | Fixed trauma points removed when the care action finishes. The full wash uses this. There is no separate warm-bath building. |
| `clearsTrauma` | Obsolete. Ignored. Trauma is points and is not cleared by finishing a sleep. |

## balance.json — format `tuning`

One record per category. The core selects by category.

| category | params |
| --- | --- |
| `time` | `gameMinutesPerRealSecondAt1x`, `defaultTimeScale`, `startHour`, `startDay` |
| `field` | `interactRange`, `waterRange`, `worldClamp`, `arriveDistance`, `logNeedBucket`, `inventoryDetectCells` |
| `weather` | `windCold`, `rainCold`, `rainStartHour`, `rainEndHour`, `rainCleanlinessPerHour`, `indoorRemain` |
| `combat` | `hitDie`, `hitThreshold`, `defendBonus`, `minDamage` |
| `penalty` | `abductedMoveMul`, `reviveHpRatio`, `reviveNeedFloor`, `reviveFatigueMax`, `reviveUrgeMax`, `reviveBodyTemp` |
| `trauma` | `pointsOnAcquire` (100), `maxPoints` (100), `bedPerHour` (8), `groundPerHour` (3) |
| `brew` | `joinProgress` (0.3), `loiterMinutes` (0.15), `loiterIntervalMin` (40) |
| `growth` | Attribute rates and skill XP. See below. |
| `formulas` | Skill ids read by `meleeHit`, `meleeDamage`, `defense`, `evasion`, `spellHit`, `spellPower`. |

## Equipment slots

Weapons require `params.slot = "weapon"` and `params.hands` 1 or 2. Armor `params.slot` is `shield`, `head`, `body`, `arms`, `legs`, `feet`, `accessory`, or `underwear`. The actor's equipment object uses those keys, except accessory items occupy `accessory1` and `accessory2`. Labels: 武器, 盾, 頭, 胴, 腕, 脚, 足, 装飾品1, 装飾品2, 下着.

`stats.json` holds STR, INT, PIE, VIT, AGI, LUK. A chara `params.stats` map overrides the default 10. `traits.json` `params.statAdd` adds to those stats. `params.skills` and `params.magic` are id lists that start at level 1 with 0 XP.

## Combat formulas and skill XP

`balance.json` category `formulas` lists the skill ids each formula reads. There is no per-weapon `trains` list. While resolving an action the core reads exactly those skills. `one_handed` in a list means the weapon style: `hands: 2` reads `two_handed` instead. A skill is counted once per actor per action even if two formulas in that action both name it. Defense and evasion are read when that actor is struck.

At battle end the core turns each skill's use count into XP: `min(xpCapPerBattle, uses * xpPerUse * scale)`, with `scale` clamped from the gap between that skill's level and the enemy tier. The log is one line per skill (`経験`, use count, XP, scale) and a separate line on level-up. Cooking and crafting grant `craftXp` to the `craft` skill when the recipe finishes. `combat_cast` reads `spellHit` and `spellPower`. Ember costs `mpCost` 5. Companion `mp` starts at 20.

`attackMul` is only for category `attack`, the monster's first skill. Category `trained` and `craft` have no `attackMul`. A trained skill changes a number only when a formula list names it: the contribution is `(level - 1)` times the coefficient on that formula (`hitPerSkillLevel`, `skillPerLevel`, `defensePerSkillLevel`, `evasionPerSkillLevel`, or `magicPerLevel`).

Facility buildings may set `tier` (1) and toilets may set `cleanlinessLoss`. `balance.json` category `facility` scales heat, bed trauma, bed HP, and bath trauma by `1 + (tier - 1) * step`, and applies the toilet loss only below `cleanTier`.

`camp.json` is the dungeon camp menu (B). 排泄場所 has `cleanlinessLoss`. 鳴子 `scope` is `tile`: the ambush multiplier applies only while resting on the cell where it was set. `crops.json` is the single-plot farm. `worldmap.json` is one settlement, 崩壊後の共同体. Its placeholders open visual-novel panels (`background`, `receptionist`). `people.json` generates adult recruits (names, frames, archetypes, blurb template). Companion pictures are `/data/img/companion/<slot>/face.png` and `standees.png`, with the pattern in `balance.json` category `party`. Player and monster pictures stay under `/data/img/faces/` and `/data/img/standees/`. A consumable with `monsterDerived` and `guildPrice` is bought by the guild. Walking off the base enters that map; walking onto the settlement marker loads its zone. Landscapes add `groundTexture`, `wallTexture`, `groundColor`, `wallColor`. `dungeon.json` `portraitAnchorY` is the world height of the bottom of the monster sprite. The picture is centered horizontally in its size box. `balance.json` category `floor` replaces dungeon `statGrowth` for enemy scaling. Category `encounter` is the front/back group formula; the fight itself is still one creature. A craft recipe may set `requiresSkill` and `requiresFacilityTier`.

## dungeon.json — format `dungeon`

One generator record, category `generator`. Floors are not listed. Entering the cave starts floor 1, and the down stairs keep going.

| params | Meaning |
| --- | --- |
| `width`, `height` | Maze size of every floor. Minimum 3. |
| `encounterChance` | Base chance on entering an unchecked cell. Multiplied by the party's detection. |
| `ambushChance` | Chance after a dungeon rest. |
| `fleeChance` | Flee succeeds when the roll is below this. |
| `campMinutes` | Game minutes a rest advances. |
| `campFatigueDelta` | Added to fatigue afterwards (negative recovers). |
| `tierJitter` | Each floor's tier is `max(1, floor + jitter)` where jitter is a random integer from `-tierJitter` to `+tierJitter`. |
| `statGrowth` | `final = round(raceBase * npcMultiplier * (1 + (tier - 1) * statGrowth))`. HP and attack are at least 1. Defense and hit bonus are at least 0. |

Which monster appears is not stored on this record. The floor rolls a landscape, then keeps NPC monsters whose `race` is in that landscape and whose `tierMin` is less than or equal to the tier. One of those is picked when a fight starts. The scaled numbers are what combat uses.

Hit rolls still come from `balance.json` category `combat`, so the field and the dungeon share one formula. A skill's `attackMul` and a magic's `power` are applied only to the monster's own strike: `scaledAttack * attackMul + power`.

Sample: `infinite` / 無限ダンジョン.

## world.json — format `world`

`meta.size` is the ground size in metres. `meta.grid` is the building cell size in metres.

| category | params | Meaning |
| --- | --- | --- |
| `place_chara` | `ref`, `pos` `[x,y,z]`, optional `yaw` | Places an avatar, companion, or animal. |
| `place_object` | `ref`, `pos`, optional `yaw` | Places an object. |

The prototype expects one avatar, at least one companion, one cave, and one water placement.

## livestock.json — format `livestock`

| params (category `placeholder`) | Meaning |
| --- | --- |
| `enabled` | Read and logged. `true` still does not simulate livestock. |
| `note` | Shown in the log. |

## Cross-file checks

After the schemas pass, the loader also checks that:

- equipment, inventories, drops, recipe inputs, building costs, fuels, and stash items point at real records
- liquid ids are liquids, and a container's `accepts` are liquids
- a recipe's `stationFunction` exists on some building
- debuff conditions name real needs
- care modes and tuning categories listed above exist

## Adding a record vs adding a category

New record of an existing category: add the object, point other files at its id, reload.

New category: add it to the schema `enum` and `if/then`, add one sample, then add a branch in the core that reads the new params. Until that branch exists, the schema should reject the category so it cannot fail silently.
