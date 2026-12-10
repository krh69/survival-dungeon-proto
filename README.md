# サバイバル・ダンジョン プロトタイプ

A browser prototype: a small survival field, then a one-floor grid dungeon. Graphics are coloured primitives with floating names. The rules live in `/data` and are checked against JSON Schema on boot.

## Run

```bash
npm install
npm run dev
```

On Windows PowerShell, if script execution is restricted, call the cmd shims instead:

```powershell
npm.cmd install
npm.cmd run dev
```

Open the URL Vite prints (default `http://localhost:5173`).

```bash
npm run smoke    # headless playthrough of the whole loop
npm run build    # typecheck + production bundle
npm run preview  # serve the bundle
```

`npm run dev` and `npm run preview` serve `/data/*.json` from the `data/` directory. Edit a file and reload. A missing required field refuses to boot and lists the error. The console prints one `[DATA]` line per file on success, and `[DATA]` errors otherwise.

## Controls

Field (third person):

| Input | Action |
| --- | --- |
| W A S D | Move relative to the camera. A is screen-left, D is screen-right |
| Drag on the view, or Left / Right arrows | Orbit the camera. Right arrow and dragging right turn the view right |
| E or the highlighted button | Nearest contextual action |
| F or click | Attack the deer if it is in weapon range |
| R | Drink clean water |
| G | Eat the best food you carry |
| B | Toggle build mode |
| Buttons along the bottom | Every current action, labelled in Japanese |

Build mode: move the mouse to a ground cell. A yellow preview marks that grid cell (walls preview on the selected edge). Press **E** to place the selected piece. The piece buttons choose what E places; they do not place by themselves. Snaps to `world.json` `meta.grid` (2 m). Floors can sit under furniture. Two walls can share a cell if they use different edges. Floor and furniture labels are offset so they do not draw on top of each other.

Dungeon (first person, one cell at a time):

| Input | Action |
| --- | --- |
| W / S | Step forward / back |
| A / D | Turn left / right |
| C | Rest. Time passes. An ambush may start |
| F / X / V | Fight / defend / flee, while in combat |
| 上の階段 | Previous floor. On floor 1, back to the field. Does not spend the scroll |
| 下の階段 | Next floor. There is no last floor |
| 脱出の巻物 | Leave immediately from any floor and spend one scroll |

## Data files

Master tables, one category per file. Full field lists, samples, and the rules for adding a category are in [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md). Schemas are in `data/schema/`.

| File | format | What it is |
| --- | --- | --- |
| `data/weapons.json` | weapon | Weapons |
| `data/armor.json` | armor | Armor |
| `data/consumables.json` | consumable | Materials, food, liquids, scrolls |
| `data/tools.json` | tool | Containers (the waterskin) |
| `data/landscapes.json` | landscape | Cave, ruins, civilized, outdoors, eldritch, and which races appear |
| `data/races.json` | race | Base stats for a monster race. Read before the NPC file |
| `data/skills.json` | skill | Skills an NPC can own |
| `data/magic.json` | magic | Spells an NPC can own |
| `data/npcs.json` | chara | Companion, animal, and monster variants (race × multipliers) |
| `data/player.json` | chara | Same chara format, category `avatar` |
| `data/buildings.json` | building | Floor, wall, bed, campfire, two toilets |
| `data/objects.json` | object | Tree, rock, bush, water, cave, stash, farm marker |
| `data/recipes.json` | recipe | Cook meat, boil water |
| `data/needs.json` | need | Needs plus the temperature record |
| `data/debuffs.json` | debuff | Conditional and timed debuffs |
| `data/care.json` | care | Quick vs full wash, open vs toilet, nap vs bed |
| `data/balance.json` | tuning | Time, distances, combat formula, defeat numbers |
| `data/dungeon.json` | dungeon | Infinite-floor generator: tier jitter and stat growth |
| `data/world.json` | world | Placements and grid size |
| `data/livestock.json` | livestock | Placeholder. Not simulated |

## Observe state and logs

The speed badge and, directly under it, the clock line and the pause / 2x / 3x / 4x / 朝 / 昼 / 夜 buttons sit on the view. The right-hand **モニター** leads with flags, both actors' needs (sliders write into the live sim), body temperature, debuffs, inventories, water, the debug actions, and the log. The file list, every entity, and the dungeon map are collapsed at the bottom of that panel.

Log lines are also `console.log`ged as `[GAME] <clock> <kind>: <message>`. Kinds include `action`, `need`, `debuff`, `ai`, `combat`, `transition`, `system`, `debug`.

From the page console, or any script on the page:

```js
window.__GAME__.getState()          // plain JSON-able snapshot
window.__GAME__.getLog()
window.__GAME__.downloadState()     // saves game-state.json
window.__GAME__.setTimeScale(30)
window.__GAME__.setNeed('player', 'hunger', 10)
window.__GAME__.setNeed('companion', 'bladder', 95)
window.__GAME__.setBodyTemp('player', 34)
window.__GAME__.setHour(22)
window.__GAME__.forceAmbush()       // next dungeon rest is an ambush
window.__GAME__.forceDefeat()
window.__GAME__.reviveDeer()
window.__GAME__.reset()
window.__GAME__.give('player', 'wood', 5)
window.__GAME__.teleport('player', 0, 0)
window.__GAME__.perform('enter_cave')
window.__GAME__.debugSetFloor(120)  // reroll that floor's tier and landscape
window.__GAME__.debugForceCombat()
window.__GAME__.queueRolls([0.99])  // next hit / encounter / flee / ambush rolls, 0..1
```

The 状態JSON button downloads the same object as `getState()`. The snapshot includes equipped weapon attack and armor defense read from the data files, so an outside observer can see that the tables are live. トラウマ中のアクターには `trauma` が付く（`points` / `max`、表示 `トラウマ 62/100`）。醸造は `brews[]`（`recipe`, `barrels`, `brewing`, `queued`, `progress`）。

`npm run smoke` drives the sim without a browser: gather, cook, drink, build, wash, toilets, sleep, companion AI, dungeon explore, fight, camp ambush, defeat flags, stairs, and the escape scroll. It also asserts that a weapon's `attack` value is what the hit uses, and that an empty `flavor` fails validation.

## トラウマと拉致

**トラウマは点数。** 負うと 100（`pointsOnAcquire`）。表示は `トラウマ 62/100`。0で消える。起きたからといって点数は戻らない。朝6時まで眠りきるルールは廃止した。`clearsTrauma` は無視する。

減り方はデータどおり。ベッドの睡眠（`bed` / `idle` / `rest`）は1時間に8。地面の睡眠（`nap` / `ground`）は1時間に3。焼肉は12、生のベリーと生肉は0、ベリー酒は30。水浴び（`wash/full`）は20。温浴の設備はないので、既存の水浴びを温浴の代わりにしている。簡易すすぎは0。減るたびにログへ出所を書く（`ベッドで眠る`、`焼肉`、`水浴び`）。

仲間はトラウマのあいだ寝込む。ベッドがあればそこで `rest`、なければ拠点で地面に横になる。空腹・水分・用足し（いつもの閾値と、睡眠中の `wakeAt` 15）で起きてからベッドに戻る。プレイヤーは強制されない。自分で寝るか、食べるか、水浴びをすると減る。0になると次に洞窟へ入るとき仲間は同行できる。プレイヤーのトラウマは洞窟入りを止めない。仲間のトラウマは同行を止める。

**仲間の拉致。** プレイヤーは拉致されない。敗北はプレイヤーのトラウマと帰宅だけ。仲間は、プレイヤー敗北時の性別確率（女1、男0.5）、または戦闘中に倒れたあとの再ターゲットで拉致される。パーティとフィールドから外れ、HPは最大の20%で保持される。救出はダンジョンのマス R。そこで勝つと拉致が解け、パーティに戻る。

## 醸造

樽は木材4。ベリー酒は清水400mlとベリー4つ、240分で1本。同じレシピの樽は一つの時間を共有する。進み30%以下の仕込みは今の回、それを過ぎたら次回。出力は材料の整数除算で、余りは消さない。完成品は荷物へ一度に入る。荷物が一杯か無いときは樽側に残り、空きができたら移る。仲間は樽のそばで0.15分（1倍速で約9秒）見回るだけです。運び仕事はしない。表示例: `ベリー樽 3　醸造中2・次回待ち1　33%`。

## Assumptions

Numbers live in the data files. These are the rules the code applies on top of them.

1. One game minute equals one real second at time scale 1 (`balance.json` category `time`). The scale speeds needs, fires, regrowth, deer, and companion movement. It does not speed the player's walking or the weapon cooldown. A new session starts at `defaultTimeScale` 2. The buttons under the badge are 再生/停止, 2x, 3x, and 4x, plus 朝, 昼, and 夜. 停止 pauses. 再生 resumes at 1x, and the badge then reads `1倍速`. 2x, 3x, and 4x unpause at that speed. While paused the badge is `停止中` with no speed.
2. `hunger` is displayed as 満腹 and is better when high. `thirst` is 水分, also better when high. `fatigue`, `bladder`, and `bowels` are worse when high.
3. Ambient temperature follows a half-sine between `dayStartHour` and `nightStartHour`, from `ambientNight` to `ambientDay`, and stays at `ambientNight` outside that. On the field, perceived temperature starts from ambient minus `windCold`, and minus `rainCold` between `rainStartHour` and `rainEndHour`. Rain also adds `rainCleanlinessPerHour` to cleanliness. A cell is indoors when walls, doors, and windows fully enclose it; doors and windows count as enclosure, and only doors are passable. Indoors, the gap below `comfortAmbient` is multiplied by `indoorRemain` (0.6), so cold, wind, and rain are reduced and not removed. Perceived temperature then adds the best `heatBonus` in range and armor `coldResist`. Body target is `comfortBody` when perceived temperature is at least `comfortAmbient`; otherwise `comfortBody - (comfortAmbient - perceived) * coldSlope`. Each game hour closes `lerpPerHour` of the gap, and a single sim step never closes more than the whole gap. Entering or leaving an enclosure is logged. The monitor shows 屋内 or 屋外, and 風 or 雨.
4. Passive need changes are logged when they cross a multiple of `logNeedBucket`. Direct changes (eating, sliders, care) are logged immediately. Debuff gain and loss, AI goal changes, combat rolls, and mode changes are always logged.
5. Combat, including hunting the deer, is one formula from `balance.json` category `combat`: roll `1..hitDie`, hit when `roll + hitBonus >= hitThreshold + defense`, damage is `max(minDamage, attack)` on a hit and 0 on a miss. Defending adds `defendBonus` to defense for the enemy's next swing, whoever it targets. The companion then swings once with `unarmedAttack` / `unarmedHitBonus`.
6. Liquids are millilitres inside the tool named by the actor's `water.tool`, not inventory stacks. Dirty and clean water share `capacityMl` and do not merge into one liquid. Drinking searches for a `drinkable` liquid with at least `sipMl`. A water object's `liquid` field says what a scoop creates. Boiling moves millilitres according to the recipe.
7. Urination requires bladder at or above `reliefMin` (30). Defecation requires bowels at or above `reliefMin` (40). A defecation that starts while bladder is also at least 30 clears both. Open relief applies only the parts that meet those lines. Care is selected by category and `params.mode`. Record ids can be renamed if nothing else points at them. The pairs `wash/quick`, `wash/full`, `relief/open`, `relief/bladder`, `relief/bowels`, `sleep/nap`, `sleep/bed` are required. Open relief is partial and applies the `soiled` debuff. The urine toilet clears bladder. The bowel toilet clears bowels, and also bladder when bladder is already at `reliefMin`. While a sleep action is in progress, fatigue moves at that care record's `fatiguePerHour` (nap −20, bed −40) instead of the need's own drift. The action does not have to finish for that recovery to count. A nap still lasts `minutes`. A bed still lasts until `untilHour`. Other needs keep drifting during sleep. If hunger or thirst reaches that need's `wakeAt` (both shipped at 15, the same line as 飢餓 and 脱水), the sleeper wakes immediately and the completion effects do not apply. The log names the need. This applies to the player and the companion. Flag clearing and the other care deltas still apply only when the action completes.
8. Need `overflow` handles an accident at 100 bladder or bowels. Condition debuffs re-check continuously. `smelly` (low cleanliness) multiplies dungeon encounter chance. Several detection multipliers multiply. The only hostile creature is the dungeon monster, so detection has no field-enemy effect.
9. Collapse (0 hunger, 0 thirst, body temperature outside `criticalLow`/`criticalHigh`, or 0 HP) does not end the session. The player is never abducted. A player defeat returns them home, lifts HP and needs to the `penalty` floors, and sets the player's trauma. A companion in that party then rolls abduction from `balance.json` category `abduction`: `femaleOnPlayerLoss` (1) or `maleOnPlayerLoss` (0.5) according to the companion `sex` field. Success removes them from the party and the field, and holds HP at `captiveHpRatio` (0.2) of max until rescue. Failure leaves them. A companion whose HP reaches 0 in a dungeon fight is downed and stays in the fight. If the enemy targets them again (`downedTargetChance` 0.5) and `abductDownedRetarget` (0.4) succeeds, they are abducted and the fight ends while the player is still alive. If the player wins and the companion is still downed, `traumaIfDowned` (0.55) may traumatize them; otherwise they get back up at 1 HP. A companion who was in that party and is abducted: they leave the party and drop out of the field simulation until rescued. A companion who collapses on the field, not in the dungeon party, is traumatized and sent home instead. Trauma is points (`balance.json` category `trauma`): acquiring it sets `pointsOnAcquire` (100). It falls while sleeping at `bedPerHour` (8) on a bed and `groundPerHour` (3) on the ground or a nap, and waking does not put points back. Food uses `params.traumaHeal` (cooked meat 12, raw foods 0, berry wine 30). The full wash heals 20; there is no warm-bath building, so that wash stands in for one. At 0 the flag clears. A traumatized companion stays in bed, or on the ground at home if there is no bed, and gets up only to eat, drink, or relieve, then lies down again. The player is not forced to. Bed sleep no longer clears trauma in one completion, and it does not clear abduction. While any companion is abducted, each generated floor places one rescue cell from `dungeon.json` `rescue` (not the start, not the stairs). Entering it starts a fight with `enemyId`, scaled to the floor tier. Winning clears abduction and puts the companion back in the party. The cell is logged and marked on the minimap. After a bed sleep, lethal needs are lifted to those same floors so waking does not immediately collapse again.
10. The dungeon has no last floor. Each floor rolls a landscape from `landscapes.json` and a tier of `max(1, floor + jitter)` with jitter in `-tierJitter..+tierJitter` (`dungeon.json`). The same session seed and floor number always roll the same maze, tier, and landscape. Down stairs go deeper. Up stairs go back one floor, and on floor 1 they return to the field. The escape scroll still leaves from any floor. Each non-start, non-stair cell rolls encounter once. Camping calls `advance` for `campMinutes` (needs keep moving), then rolls ambush. `forceAmbush` makes the next camp a fight and then clears. Flee steps back to the previous cell. The companion does not pathfind in the maze; their needs still advance, and they attack on the party's combat turn. Monster pictures are `data/img/monsters/<npc id>.png`, served at `/data/img/...`. A missing file is logged as `[DATA] 画像がない` and the view uses `data/img/monsters/_fallback.png`. On each fight, `unidentifiedChance` (0.35 in `dungeon.json`) shows `<race name>？` and `data/img/race/<race id>.png` until the first damaging hit, or until the fight ends if no hit lands. Then the log names them and the portrait switches to the npc file. Monsters are pictures, not meshes.
11. The escape item is whichever consumable has `use.effect = "escape_dungeon"`. Stairs do not consume it. Inventory, needs, and debuffs are the same objects in both modes.
12. Build mode is the B key only. The on-screen line always reads `B: 建築モードON/OFF`. While build mode is on it also reads `Q: 回転　E: 設置　X: 撤去`. There is no build on/off button. The ghost follows the grid cell under the cursor. Q cycles the wall edge north, east, south, west, and the ghost uses that edge. E places the selected piece on the hovered cell. X removes the building or stash box under the cursor and highlights that piece in red. The refund is `floor(cost * demolishRefund)` with `demolishRefund` 1, back into the player inventory, or a ground drop if the stack is full. Removing the last stash moves its contents the same way and clears the stash. Another stash left standing keeps the shared stash. Walls, doors, and windows recompute indoors. Dungeon X is still defend. `occupies: floor` conflicts only with another floor, `edge` only with the same edge, `cell` only with another cell occupant.
13. Companion decisions, once a game minute, are logged as `仲間: …`. While walking, the line names the destination. Order: a urine toilet when bladder is at least `toiletBladder` (70), a bowel toilet when bowels are at least `toiletBowels` (65), then — if the waterskin holds a non-drinkable liquid (汚水), whether or not they are cold — light the nearest unlit boil station when fuel exists and, once it is lit, run the `process_liquid` recipe. Fuel is spent on the spot from the companion's own inventory, then another party member's inventory (including the player's bags), then base storage. They do not walk to that container. Other recipes stay unused. After that: drink or boil or scoop when thirst is at or below `drinkBelowThirst`, eat, or take food from the stash when the companion is carrying no food and the stash has some, if body temperature is below `warmBelowTemp`, warm up in the nearer of a lit campfire or an indoor cell, walking through doors because walls block and doors do not. The choice is logged (`屋内で暖を取る`, `屋内へ向かう`, or `焚火で暖を取る`). Sleep if it is night or fatigue is past `sleepEmergency`, otherwise, if cleanliness is at or below `washBelowCleanliness` (40), walk to the water and wash. At or below `washFullBelowCleanliness` (20) that wash is the full bath; otherwise it is the quick rinse. Then, if fatigue is at least `idleSleepFatigue` (20) and a bed is free, sleep there until fatigue reaches 0. Hunger or thirst in the danger zone still wakes them, and any higher-priority need cancels that sleep. Otherwise follow. A thirsty trip to the pond is still scooping, which is separate from washing. A traumatized companion is bedridden: they lie in a free bed (`sleep/rest`) or at home on the ground (`sleep/ground`) until trauma points reach 0, leaving only for a toilet, drink, or meal, then returning. They will not path into the cave. When a brew cycle is running and `loiterIntervalMin` has elapsed, a companion who is not traumatized walks to a barrel and loiters for `loiterMinutes`. That does not haul or fill anything. Defeating a monster with `drops` puts those items in the player's inventory.
14. Livestock (`livestock.json`) and the farm plot are loaded, shown, and logged. Nothing grows and nothing is bred.
15. There is no treasure item. Coming back with whatever you did not eat, plus the abducted / trauma flags, is the return loop.
16. Camera distance, field of view, and sky colours are presentation constants in `src/render/view.ts`. The debug dungeon map shows every cell; the play view does not.
17. `queueRolls` feeds only hit, encounter, flee, and ambush rolls. Deer wandering uses a separate random stream so a queued hit is not eaten by movement.
18. The player starts with a waterskin, one escape scroll, the stone knife, and the clothes. The companion starts with one berry. The stash starts with one more scroll. Those are starting rows in the chara and stash records.
19. Defeat while you are already abducted does not cancel an in-progress recovery unless HP is actually 0. A second collapse after the flag is cleared will abduct you again.
20. A monster's combat stats are not stored on the NPC. `final = round(raceBase * multiplier * (1 + (tier - 1) * statGrowth))`. HP and attack are at least 1. Defense and hit bonus are at least 0. `statGrowth` is `dungeon.json`'s `statGrowth` (0.12). A tier-4 archer and a tier-120 archer therefore do not share numbers. The monitor and the floor log show the scaled values and which variants are still locked behind `tierMin`.
21. On the monster's own attack only, `damage input = scaledAttack * attackMul + power`. `attackMul` is the first owned skill (or 1). `power` is the first owned magic (or 0). Missing lists mean no skill and no magic.
22. A landscape's `races` array is the encounter table. It may list several races. A floor rolls one landscape, then keeps NPC monsters whose `race` is in that list and whose `tierMin` is at most the floor's tier. Adding a monster is a race record, an NPC record, and that race id on a landscape. No code change. Goblin stays on every landscape. Ant and Porx are provisional: cave = goblin+ant, ruins = goblin+porx, civilized = goblin, outdoors = goblin+ant+porx, eldritch = goblin+ant. There is no abomination landscape record yet.
23. Natural HP recovery is `balance.json` category `regen`. While HP is below max and both hunger and thirst are above `minHunger` / `minThirst`, HP rises by `hpPerHour`. Each point of HP spends `hungerPerHp` hunger and `thirstPerHp` thirst. At the shipped numbers that is 4 HP per game hour, so at the default 2x scale a point of HP takes about 7–8 real seconds. It stops while either need is at or below its minimum, which includes the starving range. The log line is written when the displayed integer changes.
24. Monster portraits use `sizeClasses.json`. The shipped boxes, relative to reference viewport 1280×720, are tiny 128×128 特小型, small 256×256 小型, medium 384×384 中型, large 512×512 大型, huge 712×640 特大型. A picture smaller than its box stays at native size. A larger picture scales down to fit. Several enemies share one uniform scale when the battle area cannot hold the boxes, and that scale is logged. Race defaults: goblin `small` (specified), porx `medium` (specified). Ant stays `medium` (provisional). No NPC overrides them. Portraits around 250–280 px sit inside the small and medium boxes and are not scaled up. An unidentified silhouette uses the same size class. The monitor and `getState().combat` expose `sizeClass`, the box, and the effective display size.
25. Trauma points and brewing numbers are the ones in the Japanese sections above and in `balance.json` categories `trauma` and `brew`, `consumables.json` `traumaHeal`, and `recipes.json` `brew_berry_wine`. Berry wine's only side effect so far is `use.bladder` 15 and `use.hunger` 6. Drunkenness and other alcohol effects are not simulated. `clearsTrauma` on a care record is obsolete and ignored. The old bed-until-6:00 cure, including `accumulates: false`, is gone.
26. The workbench (`workbench` / 作業台) costs 3 wood and 2 stone and has function `craft`. Recipes of category `craft` use the same input/output shape as cooking and can output a weapon or armor id. Provisional recipes: stone knife (1 wood, 1 stone), wood spear (3 wood, hands 2, attack 5), traveler clothes (2 hide), cloth underwear (1 hide, defense 0), wooden shield (2 wood, defense 1), leather cap (1 hide and 1 wood, defense 1). Hide is a material; a deer drops 1 hide along with its meat.
27. Equipment slots are weapon, shield, head, body, arms, legs, feet, accessory1, accessory2, underwear. Labels: 武器, 盾, 頭, 胴, 腕, 脚, 足, 装飾品1, 装飾品2, 下着. Weapons use `slot: weapon` and `hands` 1 or 2. Armor `slot` is one of shield, head, body, arms, legs, feet, accessory, underwear. Accessory items fill accessory1, then accessory2. Equipping is in the inventory popup, including onto a companion inside the existing detect radius. More worn defense will make the party stronger than the current enemies. Enemy numbers need a later retune; they are unchanged in this round.
28. Attributes in `stats.json` are STR, INT, PIE, VIT, AGI, LUK. `balance.json` category `growth` sets `statBase` 10. Bonus is `round((stat - 10) * rate)`: HP `hpPerVit` 1.5, attack `attackPerStr` 0.4, hit `hitPerAgi` 0.3 plus `hitPerLuk` 0.1, defense `defensePerVit` 0.2, magic `magicPerInt` 0.25 plus `magicPerPie` 0.25. The player starts at 10 in every stat and has no traits, so their combat numbers do not move. The companion starts STR 10, INT 8, PIE 9, VIT 10, AGI 10, LUK 8, with traits `steady` (VIT +1) and `quick` (AGI +1). That raises companion max HP by 2. Their rounded hit and defense bonuses stay 0.
29. Combat formulas live in `balance.json` category `formulas`. `meleeHit` reads sword, one_handed, eye_of_mind (心眼). `meleeDamage` reads sword, tactics (戦術). `defense` reads strategy (戦略). `evasion` reads eye_of_mind and tactics. `spellHit` reads eye_of_mind and strategy. `spellPower` reads strategy. A listed `one_handed` is the weapon style: `hands: 2` reads `two_handed` (両手) instead. Each skill a formula reads gets one use on that actor for that action; a skill listed in two formulas of the same action is counted once. There is no `trains` list. At battle end each skill's uses become XP: `min(xpCapPerBattle 24, uses * xpPerUse 8 * scale)`. `scale` is `clamp(1 - max(0, skillLevel - enemyTier) * weakerTierStep 0.25, minXpScale 0.15, 1)`. Level 1 needs `xpToLevelBase` 20, then 40, then 60. Damage is `round((weaponOrUnarmed + STR bonus) * (1 + damageSkillLevels * skillPerLevel 0.08))`. Hit adds `hitSkillLevels * hitPerSkillLevel` 1. Defense adds guard levels times `defensePerSkillLevel` 1 and evasion levels times `evasionPerSkillLevel` 1. At level 1 those add nothing. The log line is `経験 剣 使用2 +16.0（倍率1.00）` plus a level-up line. No combat action casts a spell yet, so the spell formulas are defined and checked but do not gain XP. Finishing a cook or craft recipe grants `craftXp` 6 to 製作 once.
30. `attackMul` on a skill is only the monster's first owned skill: it multiplies that monster's attack. Party skills do not use it. Their level enters a formula only when that formula's list names the skill. `meleeHit` adds `(level-1) * hitPerSkillLevel` (1) to hit: 片手 or 両手, 剣, 心眼. `meleeDamage` multiplies damage by `1 + (level-1) * skillPerLevel` (0.08) from 剣 and 戦術. `defense` adds `(level-1) * defensePerSkillLevel` (1) from 戦略. `evasion` adds `(level-1) * evasionPerSkillLevel` (1) from 心眼 and 戦術. Spell formulas use the same hit coefficient for 心眼 and 戦略, and `magicPerLevel` 0.1 on spell power from 戦略. 心眼 does not multiply attack. 製作 has no combat param; a finished cook or craft grants `craftXp` 6.
31. Facility `tier` starts at 1. `balance.json` category `facility`: toilets with `cleanlinessLoss` 12 apply that loss only while `tier < cleanTier` 2. Heat, bed trauma, and bed HP use `1 + (tier-1) * step` with `heatTierStep` 0.5, `bedTraumaStep` 0.5, `bedHpPerHour` 1. A tier-1 bath matches open-water trauma heal; higher tiers add `bathTraumaStep` 0.5 times the wash amount. Comfort (`comfortTrauma` 8 in the trauma record) is the 慰める action beside a companion sleeping in a bed.
32. A companion lights an unlit campfire when they are below `warmBelowTemp` or their waterskin holds 汚水, and `fuelItem` is in their inventory, a party member's inventory, or base storage. The log names which container was spent. They do not haul it first. In the dungeon, B opens キャンプ. `camp.json`: 焚火 costs 2 wood and adds 1.5 body temperature and −15 fatigue; 排泄場所 clears bladder and bowels and applies `cleanlinessLoss` 36 (the low-tier toilet is 12); 鳴子 costs 1 rope, `scope` `tile`, and multiplies ambush chance by 0.5 for 180 minutes only while resting on the cell where it was set. Leaving that cell removes the effect. Fiber comes from grass. Rope is 3 fiber at the workbench.
33. Enemy growth uses `balance.json` category `floor` `statGrowth` 0.35 instead of `dungeon.json`'s 0.12. Floor 14 factor is `1 + 13 * 0.35 = 5.55` (previously `1 + 13 * 0.12 = 2.56`).
34. Dungeon monster sprites are bottom-anchored on `portraitAnchorY` 1.15 (corridor mid-height) instead of standing on the floor. The bitmap is horizontally centered in its size box. A picture smaller than the box keeps its native size; the empty part of the box is above it.
35. Berry wine is an item delivered to the stash. Drinking it logs 飲んだ. A companion with trauma points drinks wine from their own inventory. They do not empty the stash on their own.
36. Encounter groups are data in `balance.json` category `encounter`: front 3, back 3, size 1–5. `count = clamp(round(groupNumerator 0.6 / max(minRatio 0.2, attack / (powerPerTier 6 * floorTier))), 1, 5)`. The fight is still one creature; the rolled front group is logged and stored on the combat snapshot.
37. A craft recipe may set `requiresSkill` `{id, level}` and `requiresFacilityTier`. The leather cap needs 製作 level 2 and facility tier 2. The shipped workbench is tier 1.
38. One farm plot uses the core clock. Crops in `crops.json` take 4 days: サツマイモ, トウモロコシ, ソバ, ライ麦, 亜麻. Stages are 芽生え (day 1), 成長 (through day 3), 収穫期 (day 4), each with an image path. Seeds are items. This is one shared plot, not a per-tile simulation.
39. The playable world is former Japan after the collapse, so there is one settlement, `community` / 崩壊後の共同体. The old slum prices (hide 8, berry wine 20) sit on that same list with wood 4 and sweet potato 12; it sells sweet potato seed for 6. かつての日本 is not a destination. Walking past the field edge (`worldClamp` 18) enters the world map, a zone you move on. Its marker for home is `(baseX, baseZ)` (0, −10) and the settlement is `(mapX, mapZ)` (8, 0), inside `mapHalf` 16. Stepping onto a marker within `arriveDistance` 1.5 loads that zone; stepping past `zoneHalf` 8 leaves the settlement. `arriveGap` 4 keeps the spawn point off the marker. Each facility opens a visual-novel panel: background image, receptionist image, and choice buttons. Paths are `background` and `receptionist` on the placeholder (`/data/img/facilities/guild_bg.png`, `guild_npc.png`, and the same pattern for `shop` and `factions`). A missing file shows 画像なし. Fetch quests, shop stock by development level, and hostile factions stay placeholders. The shop still uses the buy/sell list above. Selling or buying still adds the price to `tradeExp`. Settlement level is `floor(tradeExp / 100)`.
40. Each landscape has `groundTexture`, `wallTexture`, `groundColor`, and `wallColor`. The dungeon view tints floor and walls from the colors. Texture files are paths only.
41. Dungeon combat commands are a panel, 戦う: 攻撃 (`combat_fight`, detail 敵1体に攻撃する。消費: —), 魔法 (火種 when the caster has MP; cost 5), スキル (no command; skills still grow inside formulas), 防御, 逃げる. Companion MP starts at 20. Ember costs 5, so four casts. A cast reads the spell formulas and therefore grants those skills XP at battle end. The same actions still exist for `perform`.
43. The party is the player plus up to `maxCompanions` 5. Each member has a row, `front` (前衛) or `back` (後衛). The player and the starting companion are `front`. Rows are stored and shown. The fight is still one creature, the same limit as encounter groups. `people.json` generates adults only: `minAge` 18, `maxAge` 40, and the generator also forces `adultFloor` 18. Cup sizes run A–H and stop at `cupCap` H. Female frame: waist 58–70, hip is waist plus 18–28, bust is waist plus 14–30, and bust stays within 8 of the hip. Male frame: waist 72–86, hip is waist minus 4 to plus 6, bust is waist plus 8–16, bust stays within 14 of the hip. Cup follows `cupTable` from bust minus waist (8 A, 12 B, 16 C, 19 D, 22 E, 24 F, 26 G, 28 H). Four archetypes use the existing skills and traits: 剣士 (front, quick, sword / one_handed / tactics, stone knife), 守り手 (front, steady, strategy / one_handed / eye_of_mind, wood spear), 目利き (back, quick, eye_of_mind / strategy / tactics, stone knife), 作り手 (back, steady, craft / two_handed / tactics, stone knife). All wear traveler clothes. MP starts at 0. The blurb template is `{name}は{age}歳の{sexLabel}。{hairColor}の{hairstyle}に、{eyeShape}が{vibe}印象だ。バスト{bust}、ウエスト{waist}、ヒップ{hip}、{cup}カップ。` Hair is 黒髪, 茶髪, 栗髪, 金髪. Styles are 短髪, ロング, ひと結び, ボブ. Eyes are 丸い目/人懐こい, 切れ長の目/冷静な, 垂れ目/穏やかな, つり目/気の強い. Names are a surname plus a given name from those lists. The guild shows `candidateCount` 3 people. Hiring makes a normal companion actor (needs, trauma, equipment, skills) and `getState().actors` includes them. Candidates are on `getState().candidates` until hired.
44. A dungeon cell that is not a fight can offer a stray. The chance is `strayChance` 0.08, rolled from the cell coordinate so it does not consume the combat roll queue. The log is `遭難者ロール`. Choosing 報酬を受け取る pays `rescueRewardN` 12 of `rescueRewardId` coin and they leave. Choosing 仲間にする hires them. A full party refuses the hire.
45. The status screen is the 状態 button and the P key. It lists every party member with a face image and a standing image. Face files are `/data/img/faces/<actor id>.png`. Standing files are `/data/img/standees/<actor id>.png`. The player is `player`, the starting companion is `companion`, and a generated member uses their `recruit_…` or `stray_…` id. Drop a file at that path to replace the picture. A missing file shows 画像なし. Tabs are 状態 (place, HP, MP, row, blurb, B/W/H), 能力, 特性, 技能, and 装備.
46. The guild buys every consumable with `monsterDerived: true` at that item's `guildPrice`. Provisional prices: hide 8, raw meat 5, porx meat 9, cooked meat 14. Cooked meat is marked because it is cooked from monster meat. The shop's buy/sell list is unchanged. A guild sale still adds the price to `tradeExp`.
48. The play view uses dark panels with a gold border. Field and dungeon both show パーティー (n/6) on the right: face file `/data/img/faces/<id>.png` or 画像なし, name, `Lv —` because there is no character level, HP bar, MP bar, and short debuff tags. Empty seats say — （未編成）. The bottom bar lists only the context: in a dungeon, 前進, 左を向く, 右を向く, 後退, 休憩（回復あり）, and stairs when the cell has them. On the field it lists nearby targets (gather, attack, a toilet, the cave) and, in the settlement, the three facilities. Build mode still lists pieces. E performs the one target interaction when there is exactly one. Several targets open 操作. No target opens the data list `balance.json` category `interact` `free`: `care:relief:open` (その場で用を足す) and, on the field only, `care:sleep:nap` (昼寝), because the dungeon action list does not offer a nap. Food, drink, and the escape scroll are アイテム (L). キャンプ (B in the dungeon) is 休む, 焚火, 排泄場所, 鳴子, 昼寝 on the field, 調理, and 工作. 調理 and 工作 list recipes only when a cook or craft station is in reach. C opens the status screen in both modes. Field B is still build mode. Status tabs are 状態, ステータス, トリート・スキル, 装備・所持. Need words, provisional, are in `needWords`: for higher-is-better, 80 良好, 40 平常, 15 低下, 0 危険; for the reverse, 80 限界, 40 高まり, 15 平常, 0 良好. Debuffs show remaining minutes, not turns. Character EXP is not simulated, so the EXP bar stays empty. The right-hand data monitor and the log are unchanged.
49. Field look: dragging the pointer right decreases camera yaw, and ArrowLeft increases it, so the view turns the way the pointer moves. Field strafe stays on the camera's screen-right, `(-cos(yaw), sin(yaw))`. Dungeon turn keys are unchanged. I toggles the inventory. It starts closed. The player's stacks are the left pane. A companion or stash inside `inventoryDetectCells` (2.5 cells, 5 m at the 2 m grid) can open on the right; the nearest one is selected. Tab switches the right pane only when more than one holder is inside that radius, and the pane then shows `Tab: 相手を切替`. With none in range, only the player's pane is shown. Click a stack to eat it or move one item to the other pane. A waterskin cannot be moved. The play view shows a green `2倍速` / `3倍速` / `4倍速`, or a red `停止中` with no speed. Directly under that badge are the clock line and the pause, speed, and time-of-day buttons. The data monitor is the right-hand panel: needs, actions, and the log come first; the file list, entity dump, and dungeon map are collapsed at the bottom.
