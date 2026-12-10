export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface Stack {
  id: string
  n: number
}

export type DirName = 'n' | 'e' | 's' | 'w'

export interface Busy {
  remainingMin: number
  label: string
  kind: string
  payload: Record<string, string>
}

export interface ActiveDebuff {
  id: string
  name: string
  remainingMin: number | null
}

export interface Equipment {
  weapon: string
  shield: string
  head: string
  body: string
  arms: string
  legs: string
  feet: string
  accessory1: string
  accessory2: string
  underwear: string
}

export interface SkillProgress {
  level: number
  xp: number
}

export interface Actor {
  id: string
  charaId: string
  name: string
  category: string
  home: Vec3
  pos: Vec3
  yaw: number
  hp: number
  maxHp: number
  needs: Record<string, number>
  bodyTemp: number
  debuffs: ActiveDebuff[]
  inventory: Stack[]
  water: { toolId: string; contentsMl: Record<string, number> }
  equipment: Equipment
  stats: Record<string, number>
  traits: string[]
  skills: Record<string, SkillProgress>
  magic: Record<string, SkillProgress>
  busy: Busy | null
  aiGoal: string
  aiAction: string | null
  aiTargetUid: string | null
  aiTargetPos: Vec3 | null
  inParty: boolean
  /** Selected for the active dungeon party. Stays set at the base. `inParty` is only the current trip. */
  party: boolean
  traumatized: boolean
  traumaPoints: number
  abducted: boolean
  attackCd: number
  moveMul: number
  detectionMul: number
  mp: number
  maxMp: number
  profile: PersonProfile
}

export interface PersonProfile {
  sex: 'female' | 'male' | ''
  age: number | null
  bust: number | null
  waist: number | null
  hip: number | null
  cup: string
  hairColor: string
  hairstyle: string
  eyeShape: string
  vibe: string
  archetypeId: string
  archetypeName: string
  row: 'front' | 'back'
  blurb: string
  face: string
  standee: string
}

export interface GeneratedPerson {
  id: string
  name: string
  stats: Record<string, number>
  traits: string[]
  skills: string[]
  magic: string[]
  mp: number
  equipment: { weapon: string; body: string }
  profile: PersonProfile
}

export interface Entity {
  uid: string
  defId: string
  source: 'object' | 'building' | 'chara'
  category: string
  name: string
  pos: Vec3
  yaw: number
  gx: number | null
  gz: number | null
  edge: DirName | null
  charges: number
  maxCharges: number
  regrowMin: number
  hp: number
  maxHp: number
  alive: boolean
  harvested: boolean
  home: Vec3
  wanderDir: number
  wanderMin: number
  fleeMin: number
  fuelMin: number
  lit: boolean
  occupiedBy: string | null
  brewRecipe: string | null
}

export interface Cell {
  open: Record<DirName, boolean>
  checked: boolean
  stairs: boolean
  start: boolean
  rescue: boolean
}

export interface DungeonState {
  floorId: string
  floor: number
  tier: number
  jitter: number
  landscapeId: string
  landscapeName: string
  eligible: {
    id: string
    name: string
    tierMin: number
    hp: number
    attack: number
    defense: number
    hitBonus: number
    image: string
    attackMul: number
    skillName: string | null
    magicPower: number
    magicName: string | null
  }[]
  locked: { id: string; name: string; tierMin: number }[]
  seed: number
  width: number
  height: number
  cells: Cell[][]
  x: number
  y: number
  dir: number
  prevX: number
  prevY: number
  phase: 'explore' | 'combat'
  rescue: { x: number; y: number; id: string; name: string; mark: string; done: boolean } | null
  naruko: { x: number; y: number; mul: number; until: number } | null
  stray: GeneratedPerson | null
}

export interface CombatState {
  enemyId: string
  enemyName: string
  enemyHp: number
  enemyMax: number
  enemyAttack: number
  enemyDefense: number
  enemyHitBonus: number
  enemyImage: string
  attackMul: number
  skillName: string | null
  magicPower: number
  magicName: string | null
  round: number
  defending: boolean
  rescue: boolean
  identified: boolean
  trueName: string
  trueImage: string
  sizeClass: string
  sizeClassName: string
  boxWidth: number
  boxHeight: number
  displayScale: number
  displayWidth: number
  displayHeight: number
  tier: number
  uses: Record<string, number>
  formation: { front: { id: string; name: string; count: number }[]; back: { id: string; name: string; count: number }[] }
}

export interface BrewState {
  recipeId: string
  elapsedMin: number
  running: boolean
  current: Record<string, number>
  next: Record<string, number>
  held: Record<string, number>
  brewingUids: string[]
  queuedUids: string[]
}

export interface LogEntry {
  timeMin: number
  kind: string
  msg: string
}

export interface GameState {
  epoch: number
  mode: 'field' | 'dungeon'
  timeMin: number
  timeScale: number
  paused: boolean
  seed: number
  actors: Actor[]
  entities: Entity[]
  stash: Stack[]
  dungeon: DungeonState | null
  combat: CombatState | null
  flags: { playerAbducted: boolean }
  log: LogEntry[]
  logSeq: number
  buildMode: boolean
  buildEdge: DirName
  selectedBuilding: string
  forceAmbush: boolean
  uidSerial: number
  brews: BrewState[]
  brewLoiterMin: number
  campMenu: boolean
  tradeExp: number
  settlementLevel: number
  zone: 'base' | 'world' | 'community'
  worldZone: string
  baseReturn: Vec3 | null
  farm: { cropId: string; startMin: number; stage: string } | null
  candidates: GeneratedPerson[]
  facility: string
}

export interface Action {
  id: string
  label: string
  enabled: boolean
  primary?: boolean
}

export interface MenuEntry {
  id: string
  label: string
  detail: string
  enabled: boolean
}
