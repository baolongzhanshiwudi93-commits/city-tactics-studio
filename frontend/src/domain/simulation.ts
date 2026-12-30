// Agent 级比赛模拟引擎：22 名球员真实坐标（105x68m）、战术目标位置、意图决策、事件流。
// 设计借鉴 tbleckert/football-simulator (MIT) RealTimeEngine 的 agent/意图/目标位置模型，
// 因其 npm 包实测单场约 3 秒且进球校准严重偏低（20 场场均 0.25 球），故精简移植思想、
// 自研实现并校准到英超区间。MIT 声明见 frontend/THIRD_PARTY_NOTICES.md。
// 本站模拟推演，非真实预测。纯前端、无后端依赖、种子确定性。
export type Channel = 0 | 1 | 2 | 3 | 4
export type Third = 0 | 1 | 2
export type Phase = 'OOP_LOW' | 'BUILD_UP' | 'PROGRESSION' | 'FINAL_THIRD' | 'TRANSITION_ATTACK' | 'TRANSITION_DEFENSE'
export interface TeamTactics {
  name: string
  invertedFullbacks: boolean
  pressingIntensity: number // 0~1
  tempo: number
  widthPreference: number
  buildupRisk: number
  keeperRating: number // 0~1，FM 映射，无数据 0.5 中性
  finishing: number // 0~1
  attackRating?: number // 0~1，FM CA 映射，无数据 0.5
  defenseRating?: number
  formation?: string
  substitutions?: EngineSubPlan[] // 换人计划，到分钟自动执行
  phaseTactics?: Partial<Record<Phase, PhaseTacticInput>> // 六阶段站位+参数（工作台）
}
/** 单阶段战术输入：positions 为米坐标（主队视角向右攻，客队自动镜像），与首发顺序对齐。 */
export interface PhaseTacticInput {
  pressing: number; tempo: number; width: number; lineHeight: number
  positions: { role: string; x: number; y: number }[]
}
export interface EngineSubPlan {
  minute: number; outName: string; inName: string; outRole?: string
  attackDelta?: number; defenseDelta?: number; finishingDelta?: number
}
export interface AgentSnapshot { team: 0 | 1; role: string; x: number; y: number; stamina: number }
export interface MatchEvent {
  minute: number; second: number; team: 0 | 1
  fromThird: Third; fromChannel: Channel; toThird: Third; toChannel: Channel
  action: string; xG: number; isGoal: boolean; description: string
  attPhase: Phase; defPhase: Phase; pressure: number
  ballX: number; ballY: number // 米，105x68，主队向右攻
  agents: AgentSnapshot[]
}
export interface MatchReport {
  seed: number; homeScore: number; awayScore: number
  homeXG: number; awayXG: number; homePossession: number; awayPossession: number
  homeShots: number; awayShots: number
  homePasses: number; awayPasses: number; homePassAccuracy: number; awayPassAccuracy: number
  timeline: MatchEvent[]
}
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const CHANNEL_NAMES = ['左边路', '左半空间', '中路', '右半空间', '右边路']
const THIRD_NAMES = ['后场', '中场', '前场']
export const channelName = (c: Channel) => CHANNEL_NAMES[c]
export const thirdName = (t: Third) => THIRD_NAMES[t]
export const PITCH = { length: 105, width: 68, goalWidth: 7.32 }

/**
 * 几何 xG：射门距离 + 射门角度逻辑回归（StatsBomb 公开研究共识的双特征结构，
 * 系数取公开文献区间并经本站校准微调；不打包 StatsBomb 数据，其开放数据限非商用）。
 * x,y 为射门点（米），attackingRight 表示进攻方向。压力与门将做乘性修正。
 */
export function geometricXG(x: number, y: number, attackingRight: boolean, pressure = 0.3, keeperRating = 0.5, finishing = 0.5) {
  const gx = attackingRight ? PITCH.length : 0
  const cy = PITCH.width / 2
  const dx = Math.abs(gx - x)
  const dist = Math.hypot(dx, y - cy)
  // 射门角度：两门柱张角
  const a1 = Math.atan2(cy - PITCH.goalWidth / 2 - y, dx)
  const a2 = Math.atan2(cy + PITCH.goalWidth / 2 - y, dx)
  const angle = Math.abs(a2 - a1)
  const logit = -0.8 - 0.11 * dist + 2.6 * angle
  let xg = 1 / (1 + Math.exp(-logit))
  xg *= (1 - pressure * 0.35) * (1 - (keeperRating - 0.5) * 0.3) * (0.9 + finishing * 0.2)
  return clamp(xg, 0.01, 0.85)
}
// 兼容旧接口：通道中心点几何 xG
export function calculateXG(channel: Channel, pressure: number, att: TeamTactics, def: TeamTactics, rng: () => number) {
  const y = [8, 22, 34, 46, 60][channel]
  const x = 88 + rng() * 10
  return clamp(geometricXG(x, y, true, pressure, def.keeperRating, att.finishing), 0.02, 0.65)
}
export function sampleSoftmax(candidates: { name: string; score: number }[], temperature: number, rng: () => number) {
  const exps = candidates.map(c => Math.exp(c.score / temperature))
  const sum = exps.reduce((a, b) => a + b, 0)
  let threshold = rng() * sum
  for (let i = 0; i < candidates.length; i++) {
    threshold -= exps[i]
    if (threshold <= 0) return candidates[i].name
  }
  return candidates[candidates.length - 1].name
}
/** FM CA（0~200）映射到 0~1 属性；无数据返回中性 0.5 并由调用方标注。 */
export function fmToAttribute(ca: number | null | undefined): number {
  if (ca == null || !Number.isFinite(ca) || ca <= 0) return 0.5
  return clamp(ca / 200, 0.05, 0.98)
}
export function tacticsFromFm(name: string, caList: number[]): TeamTactics {
  const valid = caList.filter(v => Number.isFinite(v) && v > 0)
  const avg = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null
  const attr = fmToAttribute(avg)
  return { ...defaultTactics(name), attackRating: attr, defenseRating: attr, finishing: attr, keeperRating: attr }
}

// 4-2-3-1 基础站位（主队视角 x 向右攻，米）
const BASE: { role: string; x: number; y: number }[] = [
  { role: 'GK', x: 5, y: 34 }, { role: 'LB', x: 22, y: 10 }, { role: 'CB', x: 18, y: 27 },
  { role: 'CB', x: 18, y: 41 }, { role: 'RB', x: 22, y: 58 }, { role: 'DM', x: 38, y: 27 },
  { role: 'DM', x: 38, y: 41 }, { role: 'LW', x: 62, y: 10 }, { role: 'AM', x: 60, y: 34 },
  { role: 'RW', x: 62, y: 58 }, { role: 'ST', x: 76, y: 34 },
]
interface Agent { team: 0 | 1; role: string; baseX: number; baseY: number; x: number; y: number; stamina: number; pace: number }
function makeAgents(team: 0 | 1, tactics: TeamTactics, rng: () => number): Agent[] {
  return BASE.map(b => {
    const bx = team === 0 ? b.x : PITCH.length - b.x
    const by = team === 0 ? b.y : PITCH.width - b.y
    return { team, role: b.role, baseX: bx, baseY: by, x: bx, y: by, stamina: 1, pace: 0.45 + rng() * 0.2 + ((tactics.attackRating ?? 0.5) - 0.5) * 0.1 }
  })
}
const thirdOf = (attX: number): Third => (attX < 35 ? 0 : attX < 70 ? 1 : 2)
const channelOf = (y: number): Channel => clamp(Math.floor(y / (PITCH.width / 5)), 0, 4) as Channel

/** 分支模拟起点：暂停改参数后从当前分钟续跑，继承比分/xG/射门。 */
export interface SimResume { fromMinute: number; score: [number, number]; xg: [number, number]; shots: [number, number] }
export function simulateMatch(home: TeamTactics, away: TeamTactics, seed: number, resume?: SimResume): MatchReport {
  const rng = mulberry32(seed)
  const tactics = [{ ...home }, { ...away }] // 换人会改评分，不污染调用方
  const fromMinute = Math.min(90, Math.max(1, resume?.fromMinute ?? 1))
  const pendingSubs = tactics.map(t => [...(t.substitutions ?? [])].filter(s => s.minute >= fromMinute).sort((a, b) => a.minute - b.minute))
  const agents: Agent[][] = [makeAgents(0, home, rng), makeAgents(1, away, rng)]
  const score = resume ? [...resume.score] : [0, 0]
  const totalXG = resume ? [...resume.xg] : [0, 0]
  const shots = resume ? [...resume.shots] : [0, 0]
  const passes = [0, 0]; const passesOk = [0, 0]; const possTicks = [0, 0]
  const events: MatchEvent[] = []
  let ownerTeam: 0 | 1 = 0
  let owner = agents[0][10]
  let justTurnover = false
  const TICK = 3 // 秒
  const snapshot = (): AgentSnapshot[] => agents.flatMap(list => list.map(a => ({ team: a.team, role: a.role, x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10, stamina: Math.round(a.stamina * 100) / 100 })))

  for (let seconds = (fromMinute - 1) * 60; seconds < 90 * 60; seconds += TICK) {
    const minute = Math.floor(seconds / 60) + 1
    const second = seconds % 60
    // 换人计划：到分钟自动换人，刷新该位置体能并按属性差调整球队评分
    for (let team = 0 as 0 | 1; team <= 1; team = (team + 1) as 0 | 1) {
      while (pendingSubs[team].length && pendingSubs[team][0].minute <= minute && second >= 3) {
        const plan = pendingSubs[team].shift()!
        const t = tactics[team]
        t.attackRating = clamp((t.attackRating ?? 0.5) + (plan.attackDelta ?? 0), 0, 1)
        t.defenseRating = clamp((t.defenseRating ?? 0.5) + (plan.defenseDelta ?? 0), 0, 1)
        t.finishing = clamp(t.finishing + (plan.finishingDelta ?? 0), 0, 1)
        const agent = agents[team].find(a => a.role === plan.outRole) ?? agents[team][10]
        agent.stamina = 1
        events.push({
          minute, second: 1, team, fromThird: 1, fromChannel: 2, toThird: 1, toChannel: 2,
          action: 'SUB', xG: 0, isGoal: false,
          attPhase: 'PROGRESSION', defPhase: 'OOP_LOW', pressure: 0,
          description: `${t.name} 换人：${plan.inName} 上，${plan.outName} 下`,
          ballX: Math.round(owner.x * 10) / 10, ballY: Math.round(owner.y * 10) / 10,
          agents: agents.flatMap(list => list.map(a => ({ team: a.team, role: a.role, x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10, stamina: Math.round(a.stamina * 100) / 100 }))),
        })
      }
    }
    const attId = ownerTeam; const defId = (1 - attId) as 0 | 1
    const att = tactics[attId]; const def = tactics[defId]
    possTicks[attId]++
    const dir = attId === 0 ? 1 : -1
    const attX = attId === 0 ? owner.x : PITCH.length - owner.x
    const third = thirdOf(attX)
    const attPhase: Phase = justTurnover && third !== 0 ? 'TRANSITION_ATTACK' : third === 0 ? 'BUILD_UP' : third === 1 ? 'PROGRESSION' : 'FINAL_THIRD'
    const defPhase: Phase = justTurnover ? 'TRANSITION_DEFENSE' : def.pressingIntensity > 0.65 && third !== 2 ? 'TRANSITION_DEFENSE' : 'OOP_LOW'
    justTurnover = false

    // 战术目标位置：六阶段站位优先（工作台设计），否则基础站位随球平移/宽度伸缩/内收/前压
    const phaseOf = (team: 0 | 1): Phase => team === attId ? attPhase : defPhase
    const phaseInput = (team: 0 | 1) => tactics[team].phaseTactics?.[phaseOf(team)]
    for (const list of agents) for (let ai = 0; ai < list.length; ai++) {
      const a = list[ai]
      const own = a.team === attId
      const t = tactics[a.team]
      const pin = phaseInput(a.team)
      const designed = pin?.positions[ai]
      const shift = (owner.x - PITCH.length / 2) * (own ? 0.35 : 0.25)
      let tx: number, ty: number
      if (designed) {
        // 设计站位（客队镜像）+ 小幅随球平移 + 防线高度推移
        const dx0 = a.team === 0 ? designed.x : PITCH.length - designed.x
        const dy0 = a.team === 0 ? designed.y : PITCH.width - designed.y
        tx = dx0 + shift * 0.4 * (a.role === 'GK' ? 0.2 : 1) + (pin!.lineHeight - 0.5) * 14 * (a.team === 0 ? 1 : -1) * (a.role === 'GK' ? 0.3 : 1)
        ty = PITCH.width / 2 + (dy0 - PITCH.width / 2) * (0.8 + pin!.width * 0.4)
      } else {
        tx = a.baseX + shift * (a.role === 'GK' ? 0.2 : 1)
        ty = PITCH.width / 2 + (a.baseY - PITCH.width / 2) * (0.75 + t.widthPreference * 0.5)
      }
      if (own && t.invertedFullbacks && (a.role === 'LB' || a.role === 'RB')) { ty = PITCH.width / 2 + (ty - PITCH.width / 2) * 0.45; tx += (a.team === 0 ? 8 : -8) }
      const pressEff = pin?.pressing ?? t.pressingIntensity
      if (!own && pressEff > 0.6) tx += (owner.x - tx) * 0.12 * (0.5 + pressEff)
      if (a === owner) { tx = a.x; ty = a.y }
      const speed = (2.2 + a.pace * 3.5) * a.stamina * TICK
      const dx = tx - a.x; const dy = ty - a.y; const d = Math.hypot(dx, dy)
      if (d > 0.1) { const step = Math.min(d, speed); a.x += (dx / d) * step; a.y += (dy / d) * step }
      a.x = clamp(a.x, 1, PITCH.length - 1); a.y = clamp(a.y, 1, PITCH.width - 1)
      a.stamina = clamp(a.stamina - TICK / 60 * 0.0035 * (own ? 0.6 + (pin?.tempo ?? t.tempo) : 0.5 + pressEff), 0.45, 1)
    }
    // 压力：最近防守者距离
    let nearest = 999; let nearestDef = agents[defId][5]
    for (const a of agents[defId]) { const d = Math.hypot(a.x - owner.x, a.y - owner.y); if (d < nearest) { nearest = d; nearestDef = a } }
    const defPress = phaseInput(defId)?.pressing ?? def.pressingIntensity
    const attTempo = phaseInput(attId)?.tempo ?? att.tempo
    const attWidth = phaseInput(attId)?.width ?? att.widthPreference
    const pressure = clamp((1 - nearest / 16) * (0.5 + defPress), 0.05, 1)
    const from = { third, channel: channelOf(owner.y), x: owner.x, y: owner.y }
    const attAttr = att.attackRating ?? 0.5; const defAttr = def.defenseRating ?? 0.5
    const push = (action: string, xG: number, isGoal: boolean, description: string) => {
      const toAttX = attId === 0 ? owner.x : PITCH.length - owner.x
      events.push({
        minute, second, team: attId, fromThird: from.third, fromChannel: from.channel,
        toThird: thirdOf(toAttX), toChannel: channelOf(owner.y), action, xG, isGoal,
        attPhase, defPhase, pressure, description,
        ballX: Math.round(owner.x * 10) / 10, ballY: Math.round(owner.y * 10) / 10, agents: snapshot(),
      })
    }
    // 意图决策
    const shootScore = attX > 88 ? 0.46 : attX > 76 ? 0.15 : attX > 66 ? -0.08 : -1
    const candidates = [
      { name: 'SHOT', score: shootScore + attTempo * 0.12 - pressure * 0.2 },
      { name: 'THROUGH', score: (third === 1 ? 0.3 : third === 2 ? 0.22 : 0.02) + att.buildupRisk * 0.15 - pressure * 0.15 },
      { name: 'PASS', score: 0.55 + (1 - attTempo) * 0.1 - pressure * 0.1 },
      { name: 'CARRY', score: 0.3 + attTempo * 0.15 - pressure * 0.18 },
      { name: 'SWITCH', score: 0.14 + attWidth * 0.18 },
    ]
    const chosen = sampleSoftmax(candidates, 0.22, rng)
    if (chosen === 'SHOT' && attX > 60) {
      const xG = geometricXG(owner.x, owner.y, attId === 0, pressure, def.keeperRating, att.finishing)
      totalXG[attId] += xG; shots[attId]++
      const isGoal = rng() < xG
      if (isGoal) score[attId]++
      push('SHOT', xG, isGoal, `${att.name} ${owner.role} 在${channelName(from.channel)}射门${isGoal ? '得分！' : '未果'}（xG ${xG.toFixed(2)}，距门 ${Math.round(Math.abs((attId === 0 ? PITCH.length : 0) - owner.x))} 米）`)
      ownerTeam = defId
      owner = isGoal ? agents[defId][10] : agents[defId][0]
      if (isGoal) for (const list of agents) for (const a of list) { a.x = a.baseX; a.y = a.baseY }
      owner.x = owner.baseX; owner.y = owner.baseY
      justTurnover = !isGoal
    } else if (chosen === 'CARRY') {
      const success = rng() < clamp(0.84 - pressure * 0.3 + (attAttr - defAttr) * 0.15, 0.2, 0.95)
      if (success) {
        owner.x = clamp(owner.x + dir * (5 + rng() * 8), 2, PITCH.length - 2)
        owner.y = clamp(owner.y + (rng() - 0.5) * 10, 2, PITCH.width - 2)
        push('CARRY', 0, false, `${att.name} ${owner.role} 带球推进到${thirdName(thirdOf(attId === 0 ? owner.x : PITCH.length - owner.x))}${channelName(channelOf(owner.y))}`)
      } else {
        push('TURNOVER', 0, false, `${att.name} ${owner.role} 带球被${def.name} ${nearestDef.role} 断下，转入反击`)
        ownerTeam = defId; owner = nearestDef; justTurnover = true
      }
    } else {
      // 传球类：选目标队友（向前性 + 空当加权）
      const mates = agents[attId].filter(a => a !== owner)
      const weights = mates.map(m => {
        const fwd = ((m.x - owner.x) * dir) / PITCH.length
        const base = chosen === 'THROUGH' ? 0.2 + Math.max(0, fwd) * 2.2 : chosen === 'SWITCH' ? 0.2 + Math.abs(m.y - owner.y) / PITCH.width * 1.6 : 0.5 + fwd * 0.7
        return Math.max(0.02, base) * (m.role === 'GK' ? 0.15 : 1)
      })
      let pick = rng() * weights.reduce((a, b) => a + b, 0); let target = mates[0]
      for (let i = 0; i < mates.length; i++) { pick -= weights[i]; if (pick <= 0) { target = mates[i]; break } }
      const dist = Math.hypot(target.x - owner.x, target.y - owner.y)
      passes[attId]++
      const successP = clamp(0.97 - dist / 340 - pressure * 0.13 + (attAttr - defAttr) * 0.12 + (chosen === 'THROUGH' ? -0.14 : 0), 0.25, 0.98)
      if (rng() < successP) {
        passesOk[attId]++
        const prevRole = owner.role
        owner = target
        if (chosen === 'THROUGH') { owner.x = clamp(owner.x + dir * 6, 2, PITCH.length - 2) }
        const label = chosen === 'THROUGH' ? '直塞' : chosen === 'SWITCH' ? '大范围转移' : '传球'
        push(chosen, 0, false, `${att.name} ${prevRole} ${label}给 ${target.role}（${thirdName(thirdOf(attId === 0 ? owner.x : PITCH.length - owner.x))}${channelName(channelOf(owner.y))}）`)
      } else {
        push('TURNOVER', 0, false, `${att.name} ${owner.role} 传球被${def.name} ${nearestDef.role} 拦截`)
        ownerTeam = defId; owner = nearestDef; justTurnover = true
      }
    }
  }
  const totalTicks = possTicks[0] + possTicks[1]
  const homePossession = Math.round((possTicks[0] / totalTicks) * 100)
  return {
    seed, homeScore: score[0], awayScore: score[1],
    homeXG: Math.round(totalXG[0] * 100) / 100, awayXG: Math.round(totalXG[1] * 100) / 100,
    homePossession, awayPossession: 100 - homePossession,
    homeShots: shots[0], awayShots: shots[1],
    homePasses: passes[0], awayPasses: passes[1],
    homePassAccuracy: passes[0] ? Math.round((passesOk[0] / passes[0]) * 100) : 0,
    awayPassAccuracy: passes[1] ? Math.round((passesOk[1] / passes[1]) * 100) : 0,
    timeline: events,
  }
}
export const defaultTactics = (name: string): TeamTactics => ({
  name, invertedFullbacks: name === '曼城', pressingIntensity: 0.7, tempo: 0.6,
  widthPreference: 0.7, buildupRisk: 0.55, keeperRating: 0.5, finishing: 0.5,
  attackRating: 0.5, defenseRating: 0.5, formation: '4-2-3-1',
})

export interface MonteCarloResult {
  runs: number; homeWin: number; draw: number; awayWin: number // 概率 0~1（Dixon-Coles 修正后）
  avgHomeGoals: number; avgAwayGoals: number; avgHomeXG: number; avgAwayXG: number
  topScores: { score: string; probability: number }[]
}
/** Dixon-Coles 低比分修正：对 0-0/1-0/0-1/1-1 计数按 rho 重加权（思想借鉴 penaltyblog，MIT）。 */
export function dixonColesAdjust(counts: Map<string, number>, rho = -0.08): Map<string, number> {
  const out = new Map(counts)
  const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1
  const lh = [...counts.entries()].reduce((s, [k, v]) => s + Number(k.split('-')[0]) * v, 0) / total
  const la = [...counts.entries()].reduce((s, [k, v]) => s + Number(k.split('-')[1]) * v, 0) / total
  const tau: Record<string, number> = {
    '0-0': 1 - lh * la * rho, '0-1': 1 + lh * rho, '1-0': 1 + la * rho, '1-1': 1 - rho,
  }
  for (const [k, f] of Object.entries(tau)) if (out.has(k)) out.set(k, out.get(k)! * Math.max(0.1, f))
  return out
}
export function monteCarlo(home: TeamTactics, away: TeamTactics, runs: number, baseSeed: number): MonteCarloResult {
  const counts = new Map<string, number>()
  let hg = 0, ag = 0, hx = 0, ax = 0
  for (let i = 0; i < runs; i++) {
    const r = simulateMatch(home, away, (baseSeed + i * 7919) >>> 0)
    const key = `${r.homeScore}-${r.awayScore}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
    hg += r.homeScore; ag += r.awayScore; hx += r.homeXG; ax += r.awayXG
  }
  const adjusted = dixonColesAdjust(counts)
  const totalAdj = [...adjusted.values()].reduce((a, b) => a + b, 0)
  let hw = 0, dr = 0, aw = 0
  for (const [k, v] of adjusted) {
    const [h, a] = k.split('-').map(Number)
    if (h > a) hw += v; else if (h === a) dr += v; else aw += v
  }
  return {
    runs, homeWin: hw / totalAdj, draw: dr / totalAdj, awayWin: aw / totalAdj,
    avgHomeGoals: hg / runs, avgAwayGoals: ag / runs, avgHomeXG: hx / runs, avgAwayXG: ax / runs,
    topScores: [...adjusted.entries()].map(([score, v]) => ({ score, probability: v / totalAdj }))
      .sort((a, b) => b.probability - a.probability).slice(0, 6),
  }
}
/** 分片异步蒙特卡洛：每片让出主线程，避免 UI 卡顿。 */
export async function monteCarloChunked(home: TeamTactics, away: TeamTactics, runs: number, baseSeed: number, onProgress?: (done: number) => void): Promise<MonteCarloResult> {
  const counts = new Map<string, number>()
  let hg = 0, ag = 0, hx = 0, ax = 0
  const CHUNK = 20
  for (let start = 0; start < runs; start += CHUNK) {
    for (let i = start; i < Math.min(runs, start + CHUNK); i++) {
      const r = simulateMatch(home, away, (baseSeed + i * 7919) >>> 0)
      const key = `${r.homeScore}-${r.awayScore}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
      hg += r.homeScore; ag += r.awayScore; hx += r.homeXG; ax += r.awayXG
    }
    onProgress?.(Math.min(runs, start + CHUNK))
    await new Promise(res => setTimeout(res, 0))
  }
  const adjusted = dixonColesAdjust(counts)
  const totalAdj = [...adjusted.values()].reduce((a, b) => a + b, 0)
  let hw = 0, dr = 0, aw = 0
  for (const [k, v] of adjusted) { const [h, a] = k.split('-').map(Number); if (h > a) hw += v; else if (h === a) dr += v; else aw += v }
  return {
    runs, homeWin: hw / totalAdj, draw: dr / totalAdj, awayWin: aw / totalAdj,
    avgHomeGoals: hg / runs, avgAwayGoals: ag / runs, avgHomeXG: hx / runs, avgAwayXG: ax / runs,
    topScores: [...adjusted.entries()].map(([score, v]) => ({ score, probability: v / totalAdj })).sort((a, b) => b.probability - a.probability).slice(0, 6),
  }
}

/** 关键事件：进球/射门（含扑救未果，xG 在描述中）。普通传带/断球不算，避免列表过长。 */
export function isKeyEvent(e: MatchEvent): boolean {
  return e.isGoal || e.action === 'SHOT'
}
export const keyEvents = (report: MatchReport) => report.timeline.filter(isKeyEvent)
/**
 * 精简回放序列：关键事件 + 其前 2 个铺垫事件（去重、保序）。
 * 全场约 1800 个 tick 事件压缩到约 60-90 个，1 秒/个约 60-90 秒看完。
 */
export function replayTimeline(report: MatchReport): MatchEvent[] {
  const keep = new Set<number>()
  report.timeline.forEach((e, i) => {
    if (isKeyEvent(e)) { keep.add(i); if (i > 0) keep.add(i - 1); if (i > 1) keep.add(i - 2) }
  })
  return report.timeline.filter((_, i) => keep.has(i))
}

/** 回放实时状态：截至 cursor（含）的比分与累计 xG，供记分牌实时跳动。 */
export function liveState(events: MatchEvent[], cursor: number) {
  const upto = events.slice(0, Math.max(0, cursor) + 1)
  const score: [number, number] = [0, 0]; const xg: [number, number] = [0, 0]
  for (const e of upto) { if (e.isGoal) score[e.team]++; if (e.action === 'SHOT') xg[e.team] += e.xG }
  return { score, xg: [Math.round(xg[0] * 100) / 100, Math.round(xg[1] * 100) / 100] as [number, number] }
}
/** 进球回放球路轨迹：进球前若干镜头的球坐标（米），与站内进球回放同款轨迹线。 */
export function ballTrail(events: MatchEvent[], cursor: number, span = 8): { x: number; y: number }[] {
  return events.slice(Math.max(0, cursor - span), cursor + 1).map(e => ({ x: e.ballX, y: e.ballY }))
}
/** 米坐标 → 竖版球场百分比：主队向上攻（x 越大越靠上），y 横向。 */
export const verticalPos = (x: number, y: number) => ({ left: (y / PITCH.width) * 100, top: (1 - x / PITCH.length) * 100 })
