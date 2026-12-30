// 轻量比赛模拟引擎：5 通道 x 3 区域状态机 + 阶段修正 + xG + 种子确定性回放。
// 本站模拟推演，非真实预测。纯前端、无后端依赖。
export type Channel = 0 | 1 | 2 | 3 | 4 // 左边路 左半空间 中路 右半空间 右边路
export type Third = 0 | 1 | 2 // 防守三区 中场三区 进攻三区
export type Phase = 'OOP_LOW' | 'BUILD_UP' | 'PROGRESSION' | 'FINAL_THIRD' | 'TRANSITION_ATTACK' | 'TRANSITION_DEFENSE'
export interface TeamTactics {
  name: string
  invertedFullbacks: boolean
  pressingIntensity: number // 0~1
  tempo: number
  widthPreference: number
  buildupRisk: number
  keeperRating: number // 0~1，FM/评分映射，无数据 0.5 中性
  finishing: number // 0~1
}
export interface MatchEvent {
  minute: number; second: number; team: 0 | 1
  fromThird: Third; fromChannel: Channel; toThird: Third; toChannel: Channel
  action: string; xG: number; isGoal: boolean; description: string
  attPhase: Phase; defPhase: Phase; pressure: number
}
export interface MatchReport {
  seed: number; homeScore: number; awayScore: number
  homeXG: number; awayXG: number; homePossession: number; awayPossession: number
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

function resolveAttackPhase(third: Third, prevTurnover: boolean): Phase {
  if (prevTurnover && third !== 0) return 'TRANSITION_ATTACK'
  return third === 0 ? 'BUILD_UP' : third === 1 ? 'PROGRESSION' : 'FINAL_THIRD'
}
function resolveDefensePhase(third: Third, def: TeamTactics, prevTurnover: boolean): Phase {
  if (prevTurnover) return 'TRANSITION_DEFENSE'
  // 进攻方在前场 = 防守方低位；压迫高则前场逼抢
  if (third === 2) return 'OOP_LOW'
  return def.pressingIntensity > 0.65 ? 'TRANSITION_DEFENSE' : 'OOP_LOW'
}
function zonePressMultiplier(third: Third, phase: Phase) {
  const base = third === 0 ? 1.15 : third === 1 ? 1.0 : 0.7
  return base * (phase === 'TRANSITION_DEFENSE' ? 1.15 : phase === 'OOP_LOW' ? 0.8 : 1)
}
export function calculateXG(channel: Channel, pressure: number, att: TeamTactics, def: TeamTactics, rng: () => number) {
  const baseMap = [0.05, 0.13, 0.18, 0.13, 0.05]
  const base = baseMap[channel]
  const pressurePenalty = pressure * 0.45
  const tacticalBonus = att.invertedFullbacks ? 0.025 : 0
  const gkFactor = 1 - def.keeperRating * 0.25
  const finishingFactor = 0.85 + att.finishing * 0.3
  const noise = 0.85 + rng() * 0.3
  return clamp((base * (1 - pressurePenalty) + tacticalBonus) * gkFactor * finishingFactor * noise, 0.02, 0.65)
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
interface TeamState { tactics: TeamTactics; score: number; totalXG: number; stamina: number; possessionTicks: number }
function staminaDrain(att: TeamState, def: TeamState, seconds: number) {
  const mins = seconds / 60
  att.stamina = clamp(att.stamina - mins * 0.004 * (0.6 + att.tactics.tempo), 0.45, 1)
  def.stamina = clamp(def.stamina - mins * 0.005 * (0.5 + def.tactics.pressingIntensity), 0.45, 1)
}
function advanceZone(third: Third, channel: Channel, action: string, att: TeamTactics, rng: () => number): { third: Third; channel: Channel } {
  const shiftChannel = (delta: number) => clamp(channel + delta, 0, 4) as Channel
  switch (action) {
    case 'SWITCH': return { third, channel: (4 - channel) as Channel }
    case 'HALF_SPACE_RUN': return { third: 2, channel: channel <= 2 ? 1 : 3 }
    case 'RECYCLE_PASS': case 'SAFE_BACKPASS': return { third: clamp(third - 1, 0, 2) as Third, channel: 2 }
    case 'LONG_BALL': return { third: clamp(third + 2, 0, 2) as Third, channel: shiftChannel(rng() < 0.5 ? -1 : 1) }
    case 'CARRY': return { third: clamp(third + (rng() < 0.55 ? 1 : 0), 0, 2) as Third, channel: shiftChannel(rng() < att.widthPreference ? (channel < 2 ? -1 : 1) : 0) }
    default: return { third: clamp(third + 1, 0, 2) as Third, channel: shiftChannel(rng() < 0.4 ? (rng() < 0.5 ? -1 : 1) : 0) }
  }
}
function successProb(action: string, pressure: number, att: TeamState, def: TeamState) {
  const base: Record<string, number> = {
    BUILDUP_PASS: 0.86, LONG_BALL: 0.52, SWITCH: 0.82, PROGRESS_PASS: 0.76,
    CARRY: 0.72, SAFE_BACKPASS: 0.93, HALF_SPACE_RUN: 0.62, RECYCLE_PASS: 0.9,
  }
  const staminaEdge = (att.stamina - def.stamina) * 0.12
  return clamp((base[action] ?? 0.75) - pressure * 0.28 + staminaEdge + (att.tactics.buildupRisk - 0.5) * 0.04, 0.15, 0.97)
}
const ACTION_CN: Record<string, string> = {
  SHOT: '射门', HALF_SPACE_RUN: '半空间前插', SWITCH: '大范围转移', RECYCLE_PASS: '回做重组',
  PROGRESS_PASS: '向前推进', CARRY: '带球推进', SAFE_BACKPASS: '安全回传', BUILDUP_PASS: '后场出球',
  LONG_BALL: '长传找前场', TURNOVER: '被断球',
}
export function simulateMatch(home: TeamTactics, away: TeamTactics, seed: number): MatchReport {
  const rng = mulberry32(seed)
  const teams: TeamState[] = [home, away].map(tactics => ({ tactics, score: 0, totalXG: 0, stamina: 1, possessionTicks: 0 }))
  let ball = { third: 1 as Third, channel: 2 as Channel, possessionTeam: 0 as 0 | 1, pressure: 0.3 }
  const events: MatchEvent[] = []
  let seconds = 0
  let justTurnover = false
  while (seconds < 90 * 60) {
    const tick = 5 + Math.floor(rng() * 8)
    const minute = Math.floor(seconds / 60) + 1
    const second = seconds % 60
    const attId = ball.possessionTeam
    const defId = (1 - attId) as 0 | 1
    const att = teams[attId]; const def = teams[defId]
    att.possessionTicks++
    const attPhase = resolveAttackPhase(ball.third, justTurnover)
    const defPhase = resolveDefensePhase(ball.third, def.tactics, justTurnover)
    justTurnover = false
    ball.pressure = clamp(def.tactics.pressingIntensity * def.stamina * zonePressMultiplier(ball.third, defPhase), 0.1, 1)
    staminaDrain(att, def, tick)
    const p = ball.pressure
    let candidates: { name: string; score: number }[]
    if (ball.third === 2) {
      candidates = [
        { name: 'SHOT', score: 0.42 + att.tactics.tempo * 0.18 - p * 0.15 },
        { name: 'HALF_SPACE_RUN', score: 0.34 + (ball.channel === 1 || ball.channel === 3 ? 0.16 : 0) },
        { name: 'SWITCH', score: 0.2 + att.tactics.widthPreference * 0.18 },
        { name: 'RECYCLE_PASS', score: 0.35 + (1 - att.tactics.tempo) * 0.25 },
      ]
    } else if (ball.third === 1) {
      candidates = [
        { name: 'PROGRESS_PASS', score: 0.44 + att.tactics.buildupRisk * 0.14 - p * 0.18 },
        { name: 'CARRY', score: 0.32 + att.tactics.tempo * 0.12 },
        { name: 'SWITCH', score: 0.24 + att.tactics.widthPreference * 0.2 },
        { name: 'SAFE_BACKPASS', score: 0.25 + (1 - att.tactics.buildupRisk) * 0.3 },
      ]
    } else {
      const invertedBonus = att.tactics.invertedFullbacks ? 0.18 : 0
      candidates = [
        { name: 'BUILDUP_PASS', score: 0.48 + invertedBonus - p * 0.25 },
        { name: 'LONG_BALL', score: 0.2 + p * 0.35 },
        { name: 'SWITCH', score: 0.22 + att.tactics.widthPreference * 0.15 },
      ]
    }
    const chosen = sampleSoftmax(candidates, 0.22, rng)
    const from = { third: ball.third, channel: ball.channel }
    if (chosen === 'SHOT') {
      const xG = calculateXG(ball.channel, p, att.tactics, def.tactics, rng)
      att.totalXG += xG
      const isGoal = rng() < xG
      if (isGoal) att.score++
      events.push({
        minute, second, team: attId, fromThird: from.third, fromChannel: from.channel,
        toThird: from.third, toChannel: from.channel, action: 'SHOT', xG, isGoal,
        attPhase, defPhase, pressure: p,
        description: `${att.tactics.name} ${channelName(from.channel)}${isGoal ? '射门得分！' : '射门未果'}（xG ${xG.toFixed(2)}）`,
      })
      ball = isGoal
        ? { third: 1, channel: 2, possessionTeam: defId, pressure: 0.2 }
        : { third: 0, channel: 2, possessionTeam: defId, pressure: 0.15 }
      justTurnover = !isGoal
    } else if (rng() < successProb(chosen, p, att, def)) {
      const next = advanceZone(ball.third, ball.channel, chosen, att.tactics, rng)
      events.push({
        minute, second, team: attId, fromThird: from.third, fromChannel: from.channel,
        toThird: next.third, toChannel: next.channel, action: chosen, xG: 0, isGoal: false,
        attPhase, defPhase, pressure: p,
        description: `${att.tactics.name} ${thirdName(from.third)}${channelName(from.channel)}${ACTION_CN[chosen]}，推进到${thirdName(next.third)}${channelName(next.channel)}`,
      })
      ball = { ...ball, third: next.third, channel: next.channel }
    } else {
      const flippedThird = (2 - ball.third) as Third
      const flippedChannel = (4 - ball.channel) as Channel
      events.push({
        minute, second, team: attId, fromThird: from.third, fromChannel: from.channel,
        toThird: flippedThird, toChannel: flippedChannel, action: 'TURNOVER', xG: 0, isGoal: false,
        attPhase, defPhase, pressure: p,
        description: `${att.tactics.name} ${thirdName(from.third)}${channelName(from.channel)}${ACTION_CN[chosen]}被${def.tactics.name}断下，转入反击`,
      })
      ball = { third: flippedThird, channel: flippedChannel, possessionTeam: defId, pressure: 0.35 }
      justTurnover = true
    }
    seconds += tick
  }
  const totalTicks = teams[0].possessionTicks + teams[1].possessionTicks
  const homePossession = Math.round((teams[0].possessionTicks / totalTicks) * 100)
  return {
    seed, homeScore: teams[0].score, awayScore: teams[1].score,
    homeXG: Math.round(teams[0].totalXG * 100) / 100,
    awayXG: Math.round(teams[1].totalXG * 100) / 100,
    homePossession, awayPossession: 100 - homePossession, timeline: events,
  }
}
export const defaultTactics = (name: string): TeamTactics => ({
  name, invertedFullbacks: name === '曼城', pressingIntensity: 0.7, tempo: 0.6,
  widthPreference: 0.7, buildupRisk: 0.55, keeperRating: 0.5, finishing: 0.5,
})
