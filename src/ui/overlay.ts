import type { Game } from '../sim/game'
import { isRaining, needRecords } from '../sim/needs'
import { shouldRedrawLog } from '../render/labels'

export class Overlay {
  private hudKey = ''
  private epoch = -1
  private logSeq = -1
  private invKey = ''
  private invOpen = false
  private partnerKind: 'companion' | 'stash' | null = null
  private picked: { from: string; id: string } | null = null

  constructor(private game: Game) {
    document.querySelectorAll('#clockbox button[data-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => this.command((btn as HTMLButtonElement).dataset.cmd ?? ''))
    })
  }

  update() {
    const game = this.game
    const clock = game.clock()
    const top = document.getElementById('topbar')
    if (top) {
      const gear = game.snapshot().actors.find((a) => a.id === 'player')?.equipment
      top.innerHTML = `<b>${clock.label}</b>　気温 ${clock.ambient.toFixed(1)}℃　${game.state.mode === 'dungeon' ? 'ダンジョン' : 'フィールド'}<br>`
        + `HP ${game.player.hp.toFixed(0)}/${game.player.maxHp}　攻${gear?.attack ?? 0} 防${gear?.defense ?? 0}<br>`
        + `<span class="hint">${esc(flavorLine(game))}</span>`
    }
    const run = document.getElementById('runstate')
    if (run) {
      const paused = game.state.paused || game.state.timeScale <= 0
      run.className = paused ? 'paused' : 'running'
      run.textContent = paused ? '停止中' : `${game.state.timeScale}倍速`
    }
    const banner = document.getElementById('banner')
    if (banner) {
      const lines: string[] = []
      if (game.player.traumatized) lines.push(game.traumaView(game.player).label + ' — 睡眠・食事・水浴びで減る')
      for (const c of game.companions) {
        if (c.abducted) lines.push(`${c.name}は拉致 — ミニマップのRで救出。ベッドでは戻らない`)
        else if (c.traumatized) lines.push(`${c.name} ${game.traumaView(c).label}`)
      }
      banner.textContent = lines.join(' / ')
    }
    const brew = document.getElementById('brew')
    if (brew) {
      const rows = game.snapshot().brews
      brew.hidden = rows.length === 0
      brew.textContent = rows.map((row) => row.line).join('\n')
    }
    this.updateHud()
    this.updateInventory()
    if (this.epoch !== game.state.epoch || !document.getElementById('log')) this.buildDebug()
    this.refreshDebug()
  }

  private updateHud() {
    const actions = this.game.getActions()
    const key = `${this.game.state.mode}|${this.game.state.buildMode}|${this.game.state.buildEdge}|${this.game.state.selectedBuilding}|${actions.map((a) => a.id + (a.primary ? '*' : '')).join('|')}`
    const hud = document.getElementById('hud')
    if (!hud || key === this.hudKey) return
    this.hudKey = key
    const buttons = actions.map((a) => `<button data-act="${esc(a.id)}">${esc(a.label)}${a.primary ? ' [E]' : ''}</button>`).join('')
    const buildHint = this.game.state.buildMode
      ? 'B: 建築モードON/OFF　Q: 回転　E: 設置　X: 撤去'
      : 'B: 建築モードON/OFF'
    hud.innerHTML = `<div class="panel"><div class="hint">${this.game.state.mode === 'dungeon'
      ? 'ダンジョン: W前進 A左 D右 S後退 C休憩　戦闘: F戦う X防御 V逃走　I: 所持'
      : `フィールド: WASD移動　ドラッグで視点　E操作 F攻撃 R飲む G食べる I: 所持　${buildHint}　ダンジョンB: キャンプ`}</div><div class="row">${buttons}</div></div>`
    hud.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.game.perform((btn as HTMLButtonElement).dataset.act ?? '')
        this.hudKey = ''
      })
    })
    this.updateInventory()
  }

  private buildDebug() {
    const root = document.getElementById('debug')
    if (!root) return
    this.epoch = this.game.state.epoch
    this.logSeq = -1
    const needs = needRecords(this.game.content)
    const sliders = (id: string) => needs.map((n) => {
      const min = Number(n.params.min)
      const max = Number(n.params.max)
      return `<label class="slider">${esc(n.name)}<input data-need="${id}:${n.id}" type="range" min="${min}" max="${max}" step="1" value="0"><span data-nv="${id}:${n.id}">0</span></label>`
    }).join('')
    const files = this.game.content.files.map((f) => `${f.name} ${f.format} v${f.version}×${f.count}`).join('<br>')
    root.innerHTML = `<h2>フラグ</h2><div id="dyn-flags" title="トラウマは点数。ベッドの睡眠は1時間8、地面は1時間3。食事と水浴びと酒は品目ごとの traumaHeal。起きても点数は戻らない。0で消え、次の洞窟入りで仲間は同行できる。拉致はミニマップのR。"></div>`
      + `<div class="hint">トラウマ: 睡眠・食事・水浴びで減る点数。拉致: ミニマップの R を倒す。</div>`
      + `<h2>プレイヤー</h2><div id="dyn-player"></div>${sliders('player')}`
      + `<label class="slider">体温<input data-temp="player" type="range" min="28" max="42" step="0.1" value="36"><span data-tv="player"></span></label>`
      + `<h2>仲間</h2><div id="dyn-companion"></div>${sliders('companion')}`
      + `<label class="slider">体温<input data-temp="companion" type="range" min="28" max="42" step="0.1" value="36"><span data-tv="companion"></span></label>`
      + `<h2>操作</h2><div class="row">`
      + `<button data-cmd="json">状態JSON</button><button data-cmd="reset">リセット</button><button data-cmd="deer">鹿を復活</button>`
      + `<button data-cmd="ambush">強制奇襲</button><button data-cmd="defeat">強制敗北</button></div>`
      + `<h2>ログ</h2><div id="log"></div>`
      + `<details><summary>能力</summary><div id="dyn-party"></div></details>`
      + `<details><summary>データ検証</summary><span class="ok">データ検証 OK</span><br>${files}</details>`
      + `<details><summary>エンティティ</summary><div class="ent" id="dyn-ent"></div></details>`
      + `<details><summary>荷物 / ダンジョン</summary><div id="dyn-extra"></div></details>`
    root.querySelectorAll('input[data-need]').forEach((el) => {
      el.addEventListener('input', () => {
        const [id, need] = ((el as HTMLInputElement).dataset.need ?? '').split(':')
        this.game.setNeed(id, need, Number((el as HTMLInputElement).value))
      })
    })
    root.querySelectorAll('input[data-temp]').forEach((el) => {
      el.addEventListener('input', () => {
        this.game.setBodyTemp((el as HTMLInputElement).dataset.temp ?? '', Number((el as HTMLInputElement).value))
      })
    })
    root.querySelectorAll('button[data-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => this.command((btn as HTMLButtonElement).dataset.cmd ?? ''))
    })
  }

  private refreshDebug() {
    const game = this.game
    const snap = game.snapshot()
    const status = document.getElementById('dyn-status')
    if (status) {
      const d = snap.dungeon
      const weather = game.state.mode === 'field' ? (isRaining(game) ? '雨' : '風') : ''
      const shelter = game.shelterWord(game.player.pos)
      const zoneName = game.state.zone === 'world'
        ? '世界地図'
        : game.state.zone === 'community'
          ? (game.content.zones.get(game.state.worldZone)?.name ?? '共同体')
          : ''
      status.textContent = d
        ? `${snap.clock.label}　${d.floor}階 ティア${d.tier}　地形:${d.landscapeName}　seed ${snap.seed}`
        : `${snap.clock.label}　${zoneName || snap.mode}　${shelter}　${weather}　seed ${snap.seed}`
    }
    for (const [cmd, on] of [
      ['pause', snap.paused || (!snap.paused && snap.timeScale === 1)],
      ['x2', !snap.paused && snap.timeScale === 2],
      ['x3', !snap.paused && snap.timeScale === 3],
      ['x4', !snap.paused && snap.timeScale === 4],
    ] as const) {
      const btn = document.querySelector(`button[data-cmd="${cmd}"]`)
      if (btn) (btn as HTMLButtonElement).style.outline = on ? '1px solid #d5c07a' : ''
    }
    const flags = document.getElementById('dyn-flags')
    const taken = snap.actors.filter((a) => a.abducted).map((a) => a.name)
      const rescue = snap.dungeon?.rescue && !snap.dungeon.rescue.done ? `　救出 (${snap.dungeon.rescue.x},${snap.dungeon.rescue.y})` : ''
      const traumaLine = snap.actors.filter((a) => a.trauma.traumatized).map((a) => `${a.name} ${a.trauma.label}`).join(' / ')
      if (flags) flags.textContent = `拉致 ${taken.join(',') || 'no'}${rescue}　${traumaLine || 'トラウマ no'}`
    for (const id of ['player', 'companion']) {
      const actor = snap.actors.find((a) => a.id === id)
      const host = document.getElementById(`dyn-${id}`)
      if (!actor || !host) continue
      const inv = actor.inventory.map((s) => `${game.itemName(s.id)}x${s.n}`).join(', ') || 'なし'
      const water = Object.entries(actor.water.contentsMl).filter(([, ml]) => ml > 0).map(([k, ml]) => `${game.itemName(k)}${ml}ml`).join(', ') || '空'
      const deb = actor.debuffs.map((d) => d.name).join(', ') || 'なし'
      const where = game.shelterWord(game.state.actors.find((a) => a.id === id)?.pos ?? game.player.pos)
      host.innerHTML = `HP ${actor.hp}/${actor.maxHp}　体温 ${actor.bodyTemp}（体感 ${actor.perceivedTemp}）　${where}　検知x${actor.detectionMul}<br>`
        + `装備 ${actor.equipment.slots.filter((s) => s.item).map((s) => `${esc(s.label)}:${esc(s.name)}`).join(' ') || 'なし'} 攻${actor.equipment.attack} 防${actor.equipment.defense}<br>`
        + `AI ${esc(actor.aiGoal || '-')} ${actor.busy ? '作業:' + esc(actor.busy) : ''} ${actor.traumatized ? 'トラウマ' : ''} ${actor.inParty ? '同行' : ''}<br>`
        + `デバフ ${esc(deb)}<br>所持 ${esc(inv)}<br>水 ${esc(water)}`
      for (const [need, value] of Object.entries(actor.needs)) {
        const input = document.querySelector(`input[data-need="${id}:${need}"]`) as HTMLInputElement | null
        const label = document.querySelector(`[data-nv="${id}:${need}"]`)
        if (label) label.textContent = String(value)
        if (input && document.activeElement !== input) input.value = String(value)
      }
      const temp = document.querySelector(`input[data-temp="${id}"]`) as HTMLInputElement | null
      const tv = document.querySelector(`[data-tv="${id}"]`)
      if (tv) tv.textContent = String(actor.bodyTemp)
      if (temp && document.activeElement !== temp) temp.value = String(actor.bodyTemp)
    }
    const ent = document.getElementById('dyn-ent')
    if (ent) {
      ent.innerHTML = snap.entities.map((e) => `${esc(e.name)} ${e.alive ? '' : '死 '}${e.maxCharges ? `残${e.charges}/${e.maxCharges} ` : ''}${e.lit ? `燃${e.fuelMin}分 ` : ''}${e.gx != null ? `(${e.gx},${e.gz}${e.edge ?? ''})` : ''}`).join('<br>')
    }
    const extra = document.getElementById('dyn-extra')
    if (extra) {
      const stash = snap.stash.map((s) => `${game.itemName(s.id)}x${s.n}`).join(', ') || '空'
      const rescueLine = snap.dungeon?.rescue
        ? `\n救出 ${snap.dungeon.rescue.name} (${snap.dungeon.rescue.x},${snap.dungeon.rescue.y}) ${snap.dungeon.rescue.done ? '済' : '未'}`
        : ''
      const dung = snap.dungeon
        ? `${snap.dungeon.floor}階 ティア${snap.dungeon.tier}（揺れ${snap.dungeon.jitter}） 地形:${snap.dungeon.landscapeName}\n候補 ${snap.dungeon.eligible.map((m) => `${m.name} HP${m.hp}/攻${m.attack}`).join('、') || 'なし'}\n未解禁 ${snap.dungeon.locked.map((m) => `${m.name}≥T${m.tierMin}`).join('、') || 'なし'}\n${snap.dungeon.dir} (${snap.dungeon.x},${snap.dungeon.y}) ${snap.dungeon.phase}${rescueLine}`
        : '（フィールド）'
      const combat = snap.combat
        ? `\n戦闘 ${snap.combat.enemyName} HP ${snap.combat.enemyHp}/${snap.combat.enemyMax} 攻${snap.combat.enemyAttack} 防${snap.combat.enemyDefense}\n肖像 ${snap.combat.sizeClassName}(${snap.combat.sizeClass}) 枠${snap.combat.boxWidth}x${snap.combat.boxHeight} 表示${snap.combat.displayWidth}x${snap.combat.displayHeight} 倍率${snap.combat.displayScale}`
        : ''
      extra.innerHTML = `荷物: ${esc(stash)}<pre>${esc(dung + combat)}</pre>`
    }
    const map = document.getElementById('minimap')
    const top = document.getElementById('topbar')
    if (map) {
      if (snap.dungeon && snap.mode === 'dungeon') {
        map.hidden = false
        map.textContent = snap.dungeon.map.join('\n')
        if (top) top.style.left = `${map.offsetWidth + 16}px`
      } else {
        map.hidden = true
        map.textContent = ''
        if (top) top.style.left = '8px'
      }
    }
    const pause = document.querySelector('button[data-cmd="pause"]')
    if (pause) pause.textContent = snap.paused ? '再生' : '停止'
    this.fillLog()
    const party = document.getElementById('dyn-party')
    if (party) {
      party.innerHTML = snap.actors.filter((a) => a.category === 'avatar' || a.category === 'companion').map((a) => {
        const stats = Object.entries(a.stats).map(([k, v]) => `${k.toUpperCase()}${v}`).join(' ')
        const traits = a.traits.map((t) => t.name).join('、') || 'なし'
        const skills = a.skills.map((s) => `${s.name}${s.level}(${s.xp})`).join(' ')
        const magic = a.magic.map((s) => `${s.name}${s.level}(${s.xp})`).join(' ') || 'なし'
        return `<b>${esc(a.name)}</b> ${esc(stats)}<br>特性 ${esc(traits)}<br>技能 ${esc(skills)}<br>魔法 ${esc(magic)}`
      }).join('<br>')
    }
  }

  toggleInventory() {
    this.invOpen = !this.invOpen
    this.partnerKind = null
    this.picked = null
    this.invKey = ''
  }

  cycleInventoryPartner(): boolean {
    if (!this.invOpen) return false
    const partners = this.game.inventoryPartners()
    if (partners.length < 2) return false
    const current = this.partnerKind ?? partners[0].kind
    const i = Math.max(0, partners.findIndex((p) => p.kind === current))
    this.partnerKind = partners[(i + 1) % partners.length].kind
    this.picked = null
    this.invKey = ''
    return true
  }

  private updateInventory() {
    const game = this.game
    const host = document.getElementById('inv')
    const pop = document.getElementById('item-pop')
    if (!host || !pop) return
    if (!this.invOpen) {
      host.classList.remove('open')
      if (this.invKey !== 'closed') {
        host.innerHTML = ''
        pop.hidden = true
        pop.innerHTML = ''
        this.invKey = 'closed'
      }
      return
    }
    host.classList.add('open')
    const partners = game.inventoryPartners()
    if (this.partnerKind && !partners.some((p) => p.kind === this.partnerKind)) this.partnerKind = null
    const selected = (this.partnerKind ? partners.find((p) => p.kind === this.partnerKind) : undefined) ?? partners[0] ?? null
    if (this.picked && this.picked.from !== 'player' && this.picked.from !== selected?.kind) this.picked = null
    const rightStacks = selected?.kind === 'companion'
      ? game.companion.inventory
      : selected?.kind === 'stash'
        ? game.state.stash
        : []
    const slotsOf = (id: string) => game.snapshot().actors.find((a) => a.id === id)?.equipment.slots ?? []
    const sig = JSON.stringify({
      p: game.player.inventory,
      r: rightStacks,
      partners: partners.map((p) => p.kind),
      selected: selected?.kind ?? '',
      auto: this.partnerKind == null,
      pick: this.picked,
      slots: slotsOf('player'),
      cslots: selected?.kind === 'companion' ? slotsOf('companion') : [],
    })
    if (sig === this.invKey) return
    this.invKey = sig
    const row = (from: string, id: string, n: number) =>
      `<button class="inv-item" data-from="${esc(from)}" data-item="${esc(id)}">${esc(game.itemName(id))} x${n}</button>`
    const list = (from: string, stacks: { id: string; n: number }[]) =>
      stacks.map((s) => row(from, s.id, s.n)).join('') || '<span class="hint">空</span>'
    const tabHint = partners.length > 1 ? `<div class="hint">Tab: 相手を切替</div>` : ''
    const slotRow = (who: string) => `<div class="row">${slotsOf(who).map((s) => `<button class="inv-item" data-unequip="${esc(who)}" data-slot="${esc(s.id)}">${esc(s.label)}:${esc(s.name || '—')}</button>`).join('')}</div>`
    const right = selected
      ? `<div class="inv-pane"><h3>${esc(selected.name)}</h3>${tabHint}${selected.kind === 'companion' ? slotRow('companion') : ''}<div class="row">${list(selected.kind, rightStacks)}</div></div>`
      : ''
    host.innerHTML = `<div class="inv-pane"><h3>${esc(game.player.name)}</h3>${slotRow('player')}<div class="row">${list('player', game.player.inventory)}</div></div>${right}`
    host.querySelectorAll('button[data-unequip]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        const el = btn as HTMLButtonElement
        game.unequipGear(el.dataset.unequip ?? '', el.dataset.slot ?? '')
        this.invKey = ''
      })
    })
    host.querySelectorAll('button[data-item]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        const el = btn as HTMLButtonElement
        this.picked = { from: el.dataset.from ?? '', id: el.dataset.item ?? '' }
        this.invKey = ''
        const r = el.getBoundingClientRect()
        pop.style.left = `${Math.min(window.innerWidth - 180, r.right + 6)}px`
        pop.style.top = `${Math.max(8, r.top)}px`
      })
    })
    if (!this.picked) {
      pop.hidden = true
      pop.innerHTML = ''
      return
    }
    const item = game.content.consumables.get(this.picked.id)
    const food = item?.category === 'food' && this.picked.from === 'player'
    const gear = game.isGear(this.picked.id)
    const toOther = this.picked.from === 'player' && selected
      ? selected.kind === 'companion' ? '仲間に渡す' : '荷物に預ける'
      : ''
    const equipSelf = gear && (this.picked.from === 'player' || this.picked.from === 'companion')
    const equipMate = gear && this.picked.from === 'player' && selected?.kind === 'companion'
    pop.hidden = false
    pop.innerHTML = `<b>${esc(game.itemName(this.picked.id))}</b>`
      + (food ? `<button data-do="eat">食べる</button>` : '')
      + (equipSelf ? `<button data-do="equip">装備する</button>` : '')
      + (equipMate ? `<button data-do="equip-mate">仲間に装備</button>` : '')
      + (toOther ? `<button data-do="to-other">${toOther}</button>` : '')
      + (this.picked.from !== 'player' ? `<button data-do="to-player">自分の所持へ</button>` : '')
      + `<button data-do="close">閉じる</button>`
    pop.querySelectorAll('button[data-do]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        const op = (btn as HTMLButtonElement).dataset.do
        const pick = this.picked
        if (!pick) return
        if (op === 'eat') game.perform(`eat:${pick.id}`)
        else if (op === 'equip') game.equipGear(pick.from, pick.from, pick.id)
        else if (op === 'equip-mate') game.equipGear('player', 'companion', pick.id)
        else if (op === 'to-other' && selected) game.transferItem(pick.from, selected.kind, pick.id)
        else if (op === 'to-player') game.transferItem(pick.from, 'player', pick.id)
        this.picked = null
        this.invKey = ''
      })
    })
  }

  private fillLog() {
    const log = document.getElementById('log')
    if (!log) return
    const lines = this.game.state.log
    const seq = this.game.state.logSeq
    if (!shouldRedrawLog(this.logSeq, seq) && log.childElementCount > 0) return
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 24
    log.innerHTML = lines.slice(-120).map((l) => `<div class="log-line k-${esc(l.kind)}">${esc(this.game.clockLabel(l.timeMin))} ${esc(l.kind)}: ${esc(l.msg)}</div>`).join('')
    if (atBottom || this.logSeq < 0) log.scrollTop = log.scrollHeight
    this.logSeq = seq
  }

  private command(cmd: string) {
    const game = this.game
    if (cmd === 'json') download(game)
    else if (cmd === 'reset') game.reset()
    else if (cmd === 'deer') game.reviveDeer()
    else if (cmd === 'ambush') game.forceAmbush()
    else if (cmd === 'defeat') game.forceDefeat()
    else if (cmd === 'pause') {
      if (game.state.paused) {
        game.setPaused(false)
        game.setTimeScale(1)
      } else game.setPaused(true)
    }
    else if (cmd === 'x2' || cmd === 'x3' || cmd === 'x4') {
      game.setPaused(false)
      game.setTimeScale(Number(cmd.slice(1)))
    }
    else if (cmd === 'h6') game.setHour(6)
    else if (cmd === 'h12') game.setHour(12)
    else if (cmd === 'h22') game.setHour(22)
  }
}

function flavorLine(game: Game): string {
  if (game.state.mode === 'dungeon' && game.state.dungeon) {
    const d = game.state.dungeon
    const land = game.content.landscapes.get(d.landscapeId)
    const foe = game.state.combat ? ` / ${game.state.combat.enemyName}` : ''
    return `${d.floor}階 ティア${d.tier} ${d.landscapeName}${foe}: ${land?.flavor ?? ''}`
  }
  let best = ''
  let bd = 4
  const p = game.player.pos
  for (const ent of game.state.entities) {
    const d = Math.hypot(ent.pos.x - p.x, ent.pos.z - p.z)
    if (d > bd) continue
    const rec = ent.source === 'building'
      ? game.content.buildings.get(ent.defId)
      : ent.source === 'chara'
        ? game.content.charas.get(ent.defId)
        : game.content.objects.get(ent.defId)
    if (!rec) continue
    bd = d
    best = `${rec.name}: ${rec.flavor}`
  }
  return best
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c))
}

export function download(game: Game) {
  const blob = new Blob([JSON.stringify(game.snapshot(), null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'game-state.json'
  a.click()
  URL.revokeObjectURL(a.href)
}
