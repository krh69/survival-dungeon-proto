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
  private statusOpen = false
  private statusId = 'player'
  private statusTab = 'status'
  private statusKey = ''
  private facilityKey = ''
  private panel: '' | 'fight' | 'magic' | 'skill' | 'item' | 'camp' | 'cook' | 'craft' | 'interact' = ''
  private panelKey = ''
  private sawCombat = false

  constructor(private game: Game) {
    document.querySelectorAll('#clockbox button[data-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => this.command((btn as HTMLButtonElement).dataset.cmd ?? ''))
    })
    document.getElementById('status')?.addEventListener('click', (ev) => {
      const cmd = (ev.target as HTMLElement).closest('button')?.dataset.cmd ?? ''
      if (cmd === 'status-close') this.statusOpen = false
      else if (cmd.startsWith('party_toggle:')) this.game.perform(cmd)
      else if (cmd.startsWith('member:')) this.statusId = cmd.slice(7)
      else if (cmd.startsWith('tab:')) this.statusTab = cmd.slice(4)
      this.statusKey = ''
    })
    document.getElementById('facility')?.addEventListener('click', (ev) => {
      const cmd = (ev.target as HTMLElement).closest('button')?.dataset.cmd ?? ''
      if (cmd) this.game.perform(cmd)
    })
    document.getElementById('dock')?.addEventListener('click', (ev) => {
      const cmd = (ev.target as HTMLElement).closest('button')?.dataset.act ?? ''
      if (cmd) this.activate(cmd)
    })
  }

  toggleStatus() {
    this.statusOpen = !this.statusOpen
    this.statusKey = ''
  }

  togglePanel(name: 'item' | 'camp') {
    this.panel = this.panel === name ? '' : name
    this.panelKey = ''
  }

  closePanels() {
    this.panel = ''
    this.panelKey = ''
    if (this.statusOpen) {
      this.statusOpen = false
      this.statusKey = ''
    }
  }

  interact() {
    const choice = this.game.interactChoices()
    if (choice.mode === 'target' && choice.actions.length === 1) {
      this.game.perform(choice.actions[0].id)
      this.hudKey = ''
      return
    }
    this.panel = 'interact'
    this.panelKey = ''
  }

  pickDigit(code: string): boolean {
    if (!this.panel || !/^Digit[1-9]$/.test(code)) return false
    const rows = this.panelRows()
    const row = rows[Number(code.slice(5)) - 1]
    if (row) this.activate(row.id)
    return true
  }

  private activate(id: string) {
    if (id === 'menu:back') {
      if (this.panel === 'magic' || this.panel === 'skill') this.panel = 'fight'
      else if (this.panel === 'cook' || this.panel === 'craft') this.panel = 'camp'
      else if (this.panel !== 'fight') this.panel = ''
      this.panelKey = ''
      return
    }
    if (id === 'noop') return
    if (id === 'menu:magic') { this.panel = 'magic'; this.panelKey = ''; return }
    if (id === 'menu:skill') { this.panel = 'skill'; this.panelKey = ''; return }
    if (id === 'menu:cook') { this.panel = 'cook'; this.panelKey = ''; return }
    if (id === 'menu:craft') { this.panel = 'craft'; this.panelKey = ''; return }
    if (id === 'status') { this.toggleStatus(); return }
    this.game.perform(id)
    this.hudKey = ''
    this.panelKey = ''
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
    document.getElementById('view')?.classList.toggle('reading', this.statusOpen)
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
    this.paintParty()
    this.paintDock()
    this.updateInventory()
    if (this.epoch !== game.state.epoch || !document.getElementById('log')) this.buildDebug()
    this.refreshDebug()
  }

  private updateHud() {
    const buttons = this.game.contextButtons()
    const key = `${this.game.state.mode}|${this.game.state.zone}|${this.game.state.buildMode}|${this.game.state.combat ? 1 : 0}|${buttons.map((a) => a.id).join('|')}`
    const hud = document.getElementById('hud')
    if (!hud || key === this.hudKey) return
    this.hudKey = key
    const buildHint = this.game.state.buildMode ? '　Q 回転　E 設置　X 撤去' : ''
    const hint = this.game.state.mode === 'dungeon'
      ? 'ダンジョン: W前進 A左 D右 S後退　E 操作/攻撃　R 飲む　G 食べる　L 所持　I 持ち物　C ステータス　B キャンプ　F 攻撃　X 防御　V 逃げる　ESC メニュー'
      : `フィールド: WASD移動　ドラッグで視点　E 操作/攻撃　R 飲む　G 食べる　L 所持　I 持ち物　C ステータス　B 建築${buildHint}　ESC メニュー`
    const row = buttons.map((a) => `<button data-act="${esc(a.id)}">${esc(a.label)}</button>`).join('')
    hud.innerHTML = `<div class="panel"><div class="hint">${hint}</div><div class="row">${row}</div></div>`
    hud.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.game.perform((btn as HTMLButtonElement).dataset.act ?? '')
        this.hudKey = ''
      })
    })
  }

  private paintParty() {
    const root = document.getElementById('party')
    if (!root) return
    const seats = this.game.partyCap() + 1
    const members = this.game.state.mode === 'dungeon'
      ? [this.game.player, ...this.game.companions.filter((c) => c.inParty)]
      : [this.game.player, ...this.game.companions.filter((c) => c.party)]
    const key = members.map((a) => `${a.id}:${a.hp.toFixed(0)}:${a.mp.toFixed(0)}:${a.debuffs.map((d) => d.id).join(',')}:${a.traumaPoints.toFixed(0)}`).join('|')
    if (key === root.dataset.key) return
    root.dataset.key = key
    const cards = members.map((a) => {
      const hp = a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0
      const mp = a.maxMp > 0 ? Math.max(0, Math.min(100, (a.mp / a.maxMp) * 100)) : 0
      const tags = [
        ...a.debuffs.map((d) => d.name),
        a.traumaPoints > 0 ? 'トラウマ' : '',
        a.abducted ? '拉致' : '',
      ].filter(Boolean)
      return `<div class="slot">${img(a.profile.face, 'face')}<div><b>${esc(a.name)}</b> <span class="hint">Lv —</span><br>`
        + `HP ${a.hp.toFixed(0)}/${a.maxHp}<div class="bar hp"><span style="width:${hp}%"></span></div>`
        + `MP ${a.mp.toFixed(0)}/${a.maxMp}<div class="bar mp"><span style="width:${mp}%"></span></div>`
        + `<div class="tags">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div></div></div>`
    }).join('')
    const empty = Array.from({ length: Math.max(0, seats - members.length) }, () => `<div class="slot"><div class="ph">—</div><div>— （未編成）</div></div>`).join('')
    root.innerHTML = `<div class="gold" style="padding:8px"><h3>パーティー (${members.length}/${seats})</h3>${cards}${empty}</div>`
    markMissing(root)
  }

  private paintDock() {
    const root = document.getElementById('dock')
    if (!root) return
    const combat = !!this.game.state.combat
    if (combat && !this.sawCombat) this.panel = 'fight'
    this.sawCombat = combat
    if (!combat && (this.panel === 'fight' || this.panel === 'magic' || this.panel === 'skill')) this.panel = ''
    if (!this.panel) {
      root.classList.remove('open')
      if (root.innerHTML) root.innerHTML = ''
      this.panelKey = ''
      return
    }
    const rows = this.panelRows()
    const title = this.panelTitle()
    const key = `${this.panel}|${title}|${rows.map((r) => r.id + r.label).join('|')}`
    if (key === this.panelKey) {
      root.classList.add('open')
      return
    }
    this.panelKey = key
    const selected = rows[0]
    root.classList.add('open')
    root.innerHTML = `<div class="gold" style="padding:8px"><h3>${esc(title)}</h3><div class="list">`
      + rows.map((r, i) => `<button data-act="${esc(r.id)}"${r.enabled ? '' : ' disabled'}>${i + 1} ${esc(r.label)}</button>`).join('')
      + `<button data-act="menu:back">戻る</button></div></div>`
      + `<div class="gold detail">${esc(selected?.detail || '説明はない。')}</div>`
  }

  private panelTitle(): string {
    if (this.panel === 'fight') return '戦う（コマンド）'
    if (this.panel === 'magic') return '魔法'
    if (this.panel === 'skill') return 'スキル'
    if (this.panel === 'item') return 'アイテム（所持品）'
    if (this.panel === 'camp') return 'キャンプ（Bキー）'
    if (this.panel === 'cook') return '調理'
    if (this.panel === 'craft') return '工作'
    if (this.panel === 'interact') return this.game.interactChoices().mode === 'free' ? '操作（対象なし）' : '操作'
    return ''
  }

  private panelRows(): { id: string; label: string; detail: string; enabled: boolean }[] {
    if (this.panel === 'fight') return this.game.fightMenu()
    if (this.panel === 'magic') {
      const rows = this.game.magicMenu()
      return rows.length ? rows : [{ id: 'noop', label: '使える魔法がない', detail: '精神力がある魔法がない。', enabled: false }]
    }
    if (this.panel === 'skill') return [{ id: 'noop', label: '使える技能がない', detail: '技能は戦闘の式の中で育ち、ここから発動しない。', enabled: false }]
    if (this.panel === 'item') {
      const rows = this.game.itemMenu()
      return rows.length ? rows : [{ id: 'noop', label: '使える持ち物がない', detail: '食べ物、清水、巻物だけが出る。', enabled: false }]
    }
    if (this.panel === 'camp') return this.game.campMenu()
    if (this.panel === 'cook' || this.panel === 'craft') {
      const rows = this.game.stationMenu(this.panel)
      return rows.length ? rows : [{ id: 'noop', label: '設備が近くにない', detail: this.panel === 'cook' ? '焚火が要る。' : '作業台が要る。', enabled: false }]
    }
    if (this.panel === 'interact') {
      const choice = this.game.interactChoices()
      return choice.actions.length ? choice.actions : [{ id: 'noop', label: 'できることがない', detail: '', enabled: false }]
    }
    return []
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
    if (pause) {
      const waiting = snap.paused
      pause.textContent = waiting ? '再生' : '停止'
      pause.classList.toggle('warn', waiting)
    }
    this.fillLog()
    this.paintStatus()
    this.paintFacility()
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

  private paintStatus() {
    const root = document.getElementById('status')
    if (!root) return
    if (!this.statusOpen) {
      root.classList.remove('open')
      if (root.innerHTML) root.innerHTML = ''
      this.statusKey = ''
      return
    }
    const members = [this.game.player, ...this.game.companions]
    if (!members.some((a) => a.id === this.statusId)) this.statusId = members[0]?.id ?? 'player'
    const actor = members.find((a) => a.id === this.statusId) ?? members[0]
    const key = `${this.statusId}|${this.statusTab}|${this.game.state.mode}|${this.game.state.zone}|${members.map((a) => a.id + (a.category === 'companion' && a.party ? 'P' : 'W') + a.hp.toFixed(0)).join(',')}|${actor?.profile.blurb ?? ''}`
    if (!actor || key === this.statusKey) {
      root.classList.add('open')
      return
    }
    this.statusKey = key
    const tabs = [
      ['status', '状態'],
      ['stats', 'ステータス'],
      ['skills', 'トリート・スキル'],
      ['gear', '装備・所持'],
    ]
    const atBase = this.game.state.mode === 'field' && this.game.state.zone === 'base'
    const list = members.map((a) => {
      const hp = a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0
      const mp = a.maxMp > 0 ? Math.max(0, Math.min(100, (a.mp / a.maxMp) * 100)) : 0
      const seat = a.category === 'companion' ? (a.party ? 'パーティ' : '待機') : ''
      const toggle = a.category === 'companion'
        ? `<button data-cmd="party_toggle:${esc(a.id)}"${atBase ? '' : ' disabled'}>${a.party ? '待機にする' : 'パーティへ'}</button>`
        : ''
      return `<div class="who-row"><button class="who${a.id === actor.id ? ' on' : ''}" data-cmd="member:${esc(a.id)}">${img(a.profile.face, 'face')}<span>${esc(a.name)} <span class="hint">${esc(seat)} ${esc(a.id)}</span><br>`
        + `HP<div class="bar hp"><span style="width:${hp}%"></span></div>MP<div class="bar mp"><span style="width:${mp}%"></span></div></span></button>${toggle}</div>`
    }).join('')
    const hp = actor.maxHp > 0 ? Math.max(0, Math.min(100, (actor.hp / actor.maxHp) * 100)) : 0
    const mp = actor.maxMp > 0 ? Math.max(0, Math.min(100, (actor.mp / actor.maxMp) * 100)) : 0
    const klass = actor.profile.archetypeName || '—'
    root.classList.add('open')
    root.innerHTML = `<div class="members"><h3>ステータス</h3>${list}<div class="hint">1 / 1</div><button data-cmd="status-close">閉じる</button></div>`
      + `<div class="page">${img(actor.profile.standee, 'stand')}<h3>${esc(actor.name)} <span class="hint">Lv —　ID ${esc(actor.id)}</span></h3>`
      + `<div class="hint">${esc(klass)}　${actor.profile.row === 'back' ? '後衛' : '前衛'}</div>`
      + `HP ${actor.hp.toFixed(0)}/${actor.maxHp}<div class="bar hp"><span style="width:${hp}%"></span></div>`
      + `MP ${actor.mp.toFixed(0)}/${actor.maxMp}<div class="bar mp"><span style="width:${mp}%"></span></div>`
      + `EXP —<div class="bar exp"><span style="width:0%"></span></div>`
      + `<div class="tabs">${tabs.map(([id, label]) => `<button data-cmd="tab:${id}"${id === this.statusTab ? ' class="on"' : ''}>${label}</button>`).join('')}</div>`
      + `<div>${this.statusBody(actor)}</div></div>`
    markMissing(root)
  }

  private statusBody(actor: Game['player']): string {
    const snap = this.game.snapshot().actors.find((a) => a.id === actor.id)
    if (this.statusTab === 'stats') {
      return `<b>基礎能力</b><br>` + Object.entries(snap?.stats ?? {}).map(([id, value]) => {
        const bonus = value - (actor.stats[id] ?? value)
        const mark = bonus ? ` (${bonus > 0 ? '+' : ''}${bonus})` : ''
        return `${esc(this.game.content.stats.get(id)?.name ?? id)} ${actor.stats[id] ?? value}${mark}`
      }).join('<br>')
    }
    if (this.statusTab === 'skills') {
      const traits = actor.traits.map((id) => this.game.content.traits.get(id)?.name ?? id).join('、') || 'なし'
      const skills = Object.entries(actor.skills).map(([id, row]) => `${esc(this.game.content.skills.get(id)?.name ?? id)} Lv${row.level}`).join('<br>') || 'なし'
      return `<b>特性</b><br>${esc(traits)}<br><b>技能</b><br>${skills}`
    }
    if (this.statusTab === 'gear') {
      const worn = snap?.equipment.slots.filter((s) => s.item).map((s) => `${esc(s.label)} ${esc(s.name)}`).join('<br>') || 'なし'
      const bag = actor.inventory.map((s) => `${esc(this.game.itemName(s.id))} x${s.n}`).join('<br>') || 'なし'
      return `<b>装備</b><br>${worn}<br><b>所持</b><br>${bag}`
    }
    const needs = ['fatigue', 'hunger', 'thirst', 'cleanliness'].map((id) => {
      const name = this.game.content.needs.get(id)?.name ?? id
      const value = actor.needs[id] ?? 0
      return `${esc(name)} ${value.toFixed(0)}（${esc(this.game.needWord(actor, id))}）`
    }).join('<br>')
    const changes = actor.debuffs.map((d) => `${esc(d.name)} ${d.remainingMin == null ? '持続' : `残${Math.ceil(d.remainingMin)}分`}`).join('<br>') || 'なし'
    const worn = snap?.equipment.slots.filter((s) => s.item).map((s) => `${esc(s.label)} ${esc(s.name)}`).join('、') || 'なし'
    return `<b>現在の状態</b><br>${esc(this.game.where(actor))}<br>体温 ${actor.bodyTemp.toFixed(1)}<br>${needs}`
      + `<br><b>状態変化</b><br>${changes}<br><b>装備</b><br>${worn}`
      + `<div class="memo">${esc(actor.profile.blurb || 'メモはない。')}</div>`
  }

  private paintFacility() {
    const root = document.getElementById('facility')
    if (!root) return
    const view = this.game.facilityView()
    if (!view) {
      root.classList.remove('open')
      if (root.innerHTML) root.innerHTML = ''
      this.facilityKey = ''
      return
    }
    const key = `${view.id}|${view.choices.map((c) => c.id).join(',')}|${view.line}`
    if (key === this.facilityKey) {
      root.classList.add('open')
      return
    }
    this.facilityKey = key
    root.classList.add('open')
    root.innerHTML = `${view.background ? `<img class="fac-bg" alt="" src="${esc(view.background)}">` : '<div class="fac-bg ph">背景なし</div>'}`
      + `${view.receptionist ? `<img class="fac-npc" alt="" src="${esc(view.receptionist)}">` : ''}`
      + `<div class="fac-box"><p class="fac-line">${esc(view.name)}。${esc(view.line || view.note)}</p>`
      + `<div class="row">${view.choices.map((c) => `<button data-cmd="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div></div>`
    markMissing(root)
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
    else if (cmd === 'status') this.toggleStatus()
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

function img(src: string, kind: 'face' | 'stand'): string {
  return `<img class="${kind}" alt="" src="${esc(src)}">`
}

function markMissing(root: ParentNode) {
  root.querySelectorAll('img').forEach((node) => {
    const img = node as HTMLImageElement
    img.addEventListener('error', () => {
      const ph = document.createElement('div')
      ph.className = `${img.className} ph`
      ph.textContent = '画像なし'
      img.replaceWith(ph)
    })
  })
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
