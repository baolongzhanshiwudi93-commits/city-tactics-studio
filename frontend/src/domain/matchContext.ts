// MatchContext 单一数据源（阶段1）：主队自定义属性、客队真实名单、六阶段倾向、种子、时间线。
// 切阶段只改 activePhase 与战术倾向修正，绝不覆盖球员自定义属性。
import type { MatchEvent, TeamTactics } from './simulation'

export interface PlayerAttrs { pace: number; pass: number; shoot: number; defend: number; stamina: number; form: number } // 1-20
export interface SquadPlayer { id: string; name: string; number: number | null; role: string; attrs: PlayerAttrs; photo?: string; ca?: number | null; position?: string }
export interface SubPlan { id: string; minute: number; outId: string; inId: string }
export interface PitchPos { x: number; y: number } // 百分比，竖版球场：x 横向，y 纵向（0 进攻端，100 门将端）
export type SixPhase = 'BUILD_UP' | 'PROGRESSION' | 'FINAL_THIRD' | 'TRANSITION_ATTACK' | 'TRANSITION_DEFENSE' | 'OOP_LOW'
export const SIX_PHASES: { key: SixPhase; label: string; pressing: number; tempo: number; width: number; risk: number }[] = [
  { key: 'BUILD_UP', label: '出球推进', pressing: -0.1, tempo: -0.1, width: 0.1, risk: 0.05 },
  { key: 'PROGRESSION', label: '中场推进', pressing: 0, tempo: 0.05, width: 0.05, risk: 0.05 },
  { key: 'FINAL_THIRD', label: '阵地围攻', pressing: 0.1, tempo: 0.1, width: 0.15, risk: 0.1 },
  { key: 'TRANSITION_ATTACK', label: '攻防转换·反击', pressing: 0.05, tempo: 0.25, width: -0.1, risk: 0.2 },
  { key: 'TRANSITION_DEFENSE', label: '丢球反抢', pressing: 0.25, tempo: 0.1, width: -0.05, risk: -0.05 },
  { key: 'OOP_LOW', label: '防守落位', pressing: -0.25, tempo: -0.15, width: -0.15, risk: -0.2 },
]
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
export const clampAttr = (v: number) => Math.min(20, Math.max(1, Math.round(v)))
/** FM CA 0-200 → 1-20 属性；无数据返回 null（调用方保留默认并标注）。 */
export const caToAttr = (ca: number | null | undefined): number | null =>
  ca != null && Number.isFinite(ca) && ca > 0 ? clampAttr(ca / 10) : null
/** FM CA + 位置 → 6 维属性（与我方同款映射，位置做小幅倾向修正）；无 CA 返回中性 12 并由调用方标注。 */
export function attrsFromCa(ca: number | null | undefined, position = ''): PlayerAttrs {
  const base = caToAttr(ca) ?? 12
  const pos = position.toUpperCase()
  const adj = pos.startsWith('GK') ? { pace: -3, shoot: -6, defend: 2 }
    : pos.startsWith('DF') || pos === 'CB' ? { shoot: -3, defend: 2 }
    : pos.startsWith('FW') || pos === 'ST' ? { shoot: 2, defend: -3 }
    : pos.startsWith('MF') ? { pass: 1 } : {}
  const v = (k: keyof PlayerAttrs) => clampAttr(base + ((adj as Partial<PlayerAttrs>)[k] ?? 0))
  return { pace: v('pace'), pass: v('pass'), shoot: v('shoot'), defend: v('defend'), stamina: v('stamina'), form: v('form') }
}

const ROLES = ['GK', 'LB', 'CB', 'CB', 'RB', 'DM', 'DM', 'LW', 'AM', 'RW', 'ST']
export function defaultHomeSquad(attr = 12): SquadPlayer[] {
  return ROLES.map((role, i) => ({
    id: `home-${i}`, name: role, number: null, role,
    attrs: { pace: attr, pass: attr, shoot: attr, defend: attr, stamina: attr, form: attr },
  }))
}
export interface MatchContextState {
  homeSquad: SquadPlayer[]
  homeBench: SquadPlayer[]
  homeFormation: string
  homePositions: Record<string, PitchPos>
  subPlans: SubPlan[]
  awayTeamId: string
  awayName: string
  awayFormation: string
  activePhase: SixPhase
  seed: number
  timeline: MatchEvent[]
  lastRunDebug: string
}
export const defaultContext = (): MatchContextState => ({
  homeSquad: defaultHomeSquad(), homeBench: [], homeFormation: '4-2-3-1',
  homePositions: {}, subPlans: [],
  awayTeamId: '', awayName: '对手', awayFormation: '4-2-3-1',
  activePhase: 'PROGRESSION', seed: 20261230, timeline: [], lastRunDebug: '',
})
/** 换人计划校验：分钟 1-90、下场者在首发、上场者在替补、同一人不能重复上下。返回错误文案或 null。 */
export function validateSubPlan(ctx: MatchContextState, plan: SubPlan): string | null {
  if (!Number.isFinite(plan.minute) || plan.minute < 1 || plan.minute > 90) return '换人分钟需在 1-90'
  if (!ctx.homeSquad.some(p => p.id === plan.outId)) return '下场球员不在首发'
  if (!ctx.homeBench.some(p => p.id === plan.inId)) return '上场球员不在替补席'
  if (ctx.subPlans.some(p => p.id !== plan.id && (p.outId === plan.outId || p.inId === plan.inId))) return '同一球员不能重复换上/换下'
  return null
}
/** 换人计划 → 引擎输入：按属性差算攻防增量（上场者满体能另在引擎内刷新）。 */
export function engineSubPlans(ctx: MatchContextState) {
  return [...ctx.subPlans].sort((a, b) => a.minute - b.minute).flatMap(plan => {
    const out = ctx.homeSquad.find(p => p.id === plan.outId)
    const inn = ctx.homeBench.find(p => p.id === plan.inId)
    if (!out || !inn) return []
    const agg = (p: SquadPlayer) => aggregateAttrs([p])
    const o = agg(out), n = agg(inn)
    return [{ minute: plan.minute, outName: out.name, inName: inn.name, outRole: out.role,
      attackDelta: (n.attack - o.attack) / 11, defenseDelta: (n.defense - o.defense) / 11,
      finishingDelta: (n.finishing - o.finishing) / 11 }]
  })
}
/** 属性聚合 → 引擎 0-1 评分。改任一球员属性立即改变聚合，模拟直接读此结果。 */
export function aggregateAttrs(squad: SquadPlayer[]) {
  const avg = (k: keyof PlayerAttrs) => squad.reduce((s, p) => s + clampAttr(p.attrs[k]), 0) / Math.max(1, squad.length) / 20
  return {
    attack: clamp01((avg('shoot') + avg('pass') + avg('pace')) / 3),
    defense: clamp01((avg('defend') + avg('stamina')) / 2),
    finishing: clamp01(avg('shoot') * 0.8 + avg('form') * 0.2),
    keeper: clamp01(avg('defend')),
  }
}
/** 由 MatchContext 生成引擎输入；阶段只做倾向修正，不动球员属性。 */
export function buildHomeTactics(ctx: MatchContextState, base: TeamTactics): TeamTactics {
  const agg = aggregateAttrs(ctx.homeSquad)
  const phase = SIX_PHASES.find(p => p.key === ctx.activePhase) ?? SIX_PHASES[1]
  return {
    ...base, name: '曼城',
    pressingIntensity: clamp01(base.pressingIntensity + phase.pressing),
    tempo: clamp01(base.tempo + phase.tempo),
    widthPreference: clamp01(base.widthPreference + phase.width),
    buildupRisk: clamp01(base.buildupRisk + phase.risk),
    attackRating: agg.attack, defenseRating: agg.defense,
    finishing: agg.finishing, keeperRating: agg.keeper,
    formation: ctx.homeFormation, substitutions: engineSubPlans(ctx),
  }
}
export const debugSnapshot = (ctx: MatchContextState, home: TeamTactics) =>
  `引擎输入确认：阶段=${SIX_PHASES.find(p => p.key === ctx.activePhase)?.label} 种子=${ctx.seed} ` +
  `主队攻=${home.attackRating?.toFixed(3)} 防=${home.defenseRating?.toFixed(3)} 终结=${home.finishing.toFixed(3)} ` +
  `首发属性均值=${(ctx.homeSquad.reduce((s, p) => s + p.attrs.shoot, 0) / ctx.homeSquad.length).toFixed(2)}(射门) 对手=${ctx.awayName}`