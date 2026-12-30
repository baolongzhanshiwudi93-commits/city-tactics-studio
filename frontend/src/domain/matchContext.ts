// MatchContext 单一数据源（阶段1）：主队自定义属性、客队真实名单、六阶段倾向、种子、时间线。
// 切阶段只改 activePhase 与战术倾向修正，绝不覆盖球员自定义属性。
import type { MatchEvent, PhaseTacticInput, TeamTactics } from './simulation'

export interface PlayerAttrs { pace: number; pass: number; shoot: number; defend: number; stamina: number; form: number } // 1-20
export interface SquadPlayer { id: string; name: string; nameEn?: string; number: number | null; role: string; baseRole?:string; attrs: PlayerAttrs; photo?: string; ca?: number | null; position?: string }
export interface SubPlan { id: string; minute: number; outId: string; inId: string }
/** 画线：传球路线（实线）/跑动路线（虚线），scope 为布阵或某阶段，存 MatchContext。 */
export type Drawing = import('./drawing').TacticalDrawing
export interface PitchPos { x: number; y: number } // 百分比，竖版球场：x 横向，y 纵向（0 进攻端，100 门将端）
export type SixPhase = 'BUILD_UP' | 'PROGRESSION' | 'FINAL_THIRD' | 'TRANSITION_ATTACK' | 'TRANSITION_DEFENSE' | 'OOP_LOW'
export const SIX_PHASES: { key: SixPhase; label: string; pressing: number; tempo: number; width: number; risk: number }[] = [
  { key: 'BUILD_UP', label: '出球', pressing: -0.1, tempo: -0.1, width: 0.1, risk: 0.05 },
  { key: 'PROGRESSION', label: '控球', pressing: 0, tempo: 0.05, width: 0.05, risk: 0.05 },
  { key: 'FINAL_THIRD', label: '进攻三区', pressing: 0.1, tempo: 0.1, width: 0.15, risk: 0.1 },
  { key: 'TRANSITION_DEFENSE', label: '丢球反抢', pressing: 0.25, tempo: 0.1, width: -0.05, risk: -0.05 },
  { key: 'OOP_LOW', label: '防守', pressing: -0.25, tempo: -0.15, width: -0.15, risk: -0.2 },
  { key: 'TRANSITION_ATTACK', label: '反击', pressing: 0.05, tempo: 0.25, width: -0.1, risk: 0.2 },
]
/** 阶段战术参数（0-1 绝对值）：压迫/节奏/宽度/防线高度。 */
export interface PhaseParams { pressing: number; tempo: number; width: number; lineHeight: number }
export interface PhaseTactic { positions: Record<string, PitchPos>; params: PhaseParams }
const LINE_DEFAULT: Record<SixPhase, number> = {
  BUILD_UP: 0.55, PROGRESSION: 0.65, FINAL_THIRD: 0.8,
  TRANSITION_DEFENSE: 0.75, OOP_LOW: 0.35, TRANSITION_ATTACK: 0.6,
}
/** 默认阶段参数 = 曼城基线（压迫.7/节奏.6/宽度.7）+ 阶段倾向，与旧版引擎输入一致。 */
export const defaultPhaseParams = (phase: SixPhase): PhaseParams => {
  const d = SIX_PHASES.find(p => p.key === phase) ?? SIX_PHASES[1]
  const c = (v: number) => Math.min(1, Math.max(0, v))
  return { pressing: c(0.7 + d.pressing), tempo: c(0.6 + d.tempo), width: c(0.7 + d.width), lineHeight: LINE_DEFAULT[phase] }
}
export const defaultSixPhaseTactics = (): Record<SixPhase, PhaseTactic> =>
  Object.fromEntries(SIX_PHASES.map(p => [p.key, { positions: {}, params: defaultPhaseParams(p.key) }])) as Record<SixPhase, PhaseTactic>
/** 无自定义站位时的阶段默认形变：纵向推移 dy（负=压上）+ 横向伸缩 spread。 */
export const PHASE_SHAPE: Record<SixPhase, { dy: number; spread: number }> = {
  BUILD_UP: { dy: 6, spread: 1.05 }, PROGRESSION: { dy: 0, spread: 1 },
  FINAL_THIRD: { dy: -12, spread: 1.1 }, TRANSITION_DEFENSE: { dy: -8, spread: 0.85 },
  OOP_LOW: { dy: 12, spread: 0.75 }, TRANSITION_ATTACK: { dy: -4, spread: 0.9 },
}
const shapePos = (pos: PitchPos, dy: number, spread: number): PitchPos => ({
  x: Math.min(94, Math.max(6, 50 + (pos.x - 50) * spread)),
  y: Math.min(96, Math.max(4, pos.y + dy)),
})
/** 预设战术模板：每阶段站位形变 + 参数，一键应用后可再自定义。 */
export interface PresetTemplate {
  id: string; label: string; desc: string
  phases: Record<SixPhase, { dy: number; spread: number; params: PhaseParams }>
}
const P = (pressing: number, tempo: number, width: number, lineHeight: number): PhaseParams => ({ pressing, tempo, width, lineHeight })
export const PRESET_TEMPLATES: PresetTemplate[] = [
  { id: 'pep', label: '瓜式控球', desc: '高位防线、拉开宽度、耐心传导', phases: {
    BUILD_UP: { dy: 4, spread: 1.15, params: P(0.7, 0.5, 0.9, 0.7) },
    PROGRESSION: { dy: -4, spread: 1.15, params: P(0.75, 0.55, 0.92, 0.78) },
    FINAL_THIRD: { dy: -14, spread: 1.2, params: P(0.8, 0.6, 0.95, 0.85) },
    TRANSITION_DEFENSE: { dy: -10, spread: 0.8, params: P(0.95, 0.7, 0.7, 0.85) },
    OOP_LOW: { dy: 6, spread: 0.85, params: P(0.55, 0.5, 0.7, 0.55) },
    TRANSITION_ATTACK: { dy: -6, spread: 1, params: P(0.75, 0.75, 0.85, 0.7) } } },
  { id: 'press', label: '高位压迫', desc: '全场逼抢、防线压到中线、快节奏', phases: {
    BUILD_UP: { dy: -2, spread: 1, params: P(0.85, 0.75, 0.7, 0.8) },
    PROGRESSION: { dy: -8, spread: 0.95, params: P(0.9, 0.8, 0.7, 0.85) },
    FINAL_THIRD: { dy: -16, spread: 1, params: P(0.95, 0.85, 0.75, 0.9) },
    TRANSITION_DEFENSE: { dy: -14, spread: 0.75, params: P(1, 0.85, 0.6, 0.9) },
    OOP_LOW: { dy: 2, spread: 0.8, params: P(0.7, 0.65, 0.6, 0.65) },
    TRANSITION_ATTACK: { dy: -8, spread: 0.9, params: P(0.9, 0.9, 0.7, 0.8) } } },
  { id: 'lowblock', label: '低位防反', desc: '收缩防线、让出球权、反击提速', phases: {
    BUILD_UP: { dy: 10, spread: 0.85, params: P(0.4, 0.65, 0.55, 0.35) },
    PROGRESSION: { dy: 6, spread: 0.8, params: P(0.4, 0.7, 0.55, 0.4) },
    FINAL_THIRD: { dy: -4, spread: 0.9, params: P(0.5, 0.8, 0.65, 0.5) },
    TRANSITION_DEFENSE: { dy: 4, spread: 0.7, params: P(0.6, 0.7, 0.5, 0.45) },
    OOP_LOW: { dy: 16, spread: 0.65, params: P(0.3, 0.55, 0.45, 0.2) },
    TRANSITION_ATTACK: { dy: -10, spread: 0.95, params: P(0.55, 0.95, 0.7, 0.45) } } },
  { id: 'wings', label: '边路爆破', desc: '极致拉边、边锋单挑、传中轰炸', phases: {
    BUILD_UP: { dy: 4, spread: 1.2, params: P(0.6, 0.65, 0.95, 0.55) },
    PROGRESSION: { dy: -4, spread: 1.25, params: P(0.65, 0.75, 0.98, 0.65) },
    FINAL_THIRD: { dy: -12, spread: 1.3, params: P(0.7, 0.8, 1, 0.75) },
    TRANSITION_DEFENSE: { dy: -6, spread: 0.9, params: P(0.85, 0.75, 0.8, 0.75) },
    OOP_LOW: { dy: 10, spread: 0.85, params: P(0.45, 0.6, 0.7, 0.4) },
    TRANSITION_ATTACK: { dy: -8, spread: 1.15, params: P(0.65, 0.9, 0.95, 0.6) } } },
]
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
/** 阵型默认站位（竖版百分比，与 tactics.slots 同算法；本地实现避免测试加载链问题）。 */
function formationSlots(code: string): PitchPos[] {
  if (!/^[1-5](?:-[1-5]){1,4}$/.test(code)) code = '4-2-3-1'
  const lines = [1, ...code.split('-').map(Number)]
  if (lines.reduce((a, b) => a + b, 0) !== 11) return formationSlots('4-2-3-1')
  return lines.flatMap((count, row) => Array.from({ length: count }, (_, col) => ({
    x: 50 + (col - (count - 1) / 2) * Math.min(26, 76 / Math.max(1, count - 1)),
    y: row === 0 ? 92 : 77 - (row - 1) * 60 / (lines.length - 2),
  })))
}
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
  sixPhaseTactics: Record<SixPhase, PhaseTactic>
  globalParams: PhaseParams
  paramMode: 'phase' | 'global'
  appliedPreset: string
  drawings: Drawing[]
  seed: number
  timeline: MatchEvent[]
  lastRunDebug: string
  boardUi?: BoardUiState
}
export const defaultContext = (): MatchContextState => ({
  homeSquad: defaultHomeSquad(), homeBench: [], homeFormation: '4-2-3-1',
  homePositions: {}, subPlans: [],
  awayTeamId: '', awayName: '对手', awayFormation: '4-2-3-1',
  activePhase: 'PROGRESSION', sixPhaseTactics: defaultSixPhaseTactics(),
  globalParams: { pressing: 0.7, tempo: 0.6, width: 0.7, lineHeight: 0.65 }, paramMode: 'phase', appliedPreset: '', drawings: [], seed: 20261230, timeline: [], lastRunDebug: '',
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
    return [{ minute: plan.minute, outName: out.name, inName: inn.name, outRole: out.role, outIndex: ctx.homeSquad.indexOf(out),
      attackDelta: (n.attack - o.attack) / 11, defenseDelta: (n.defense - o.defense) / 11,
      finishingDelta: (n.finishing - o.finishing) / 11 }]
  })
}
/** 属性聚合 → 引擎 0-1 评分。改任一球员属性立即改变聚合，模拟直接读此结果。 */
export function aggregateAttrs(squad: Pick<SquadPlayer, 'attrs'>[]) {
  const avg = (k: keyof PlayerAttrs) => squad.reduce((s, p) => s + clampAttr(p.attrs[k]), 0) / Math.max(1, squad.length) / 20
  return {
    attack: clamp01((avg('shoot') + avg('pass') + avg('pace')) / 3),
    defense: clamp01((avg('defend') + avg('stamina')) / 2),
    finishing: clamp01(avg('shoot') * 0.8 + avg('form') * 0.2),
    keeper: clamp01(avg('defend')),
  }
}
/** 阶段站位：自定义优先，否则由布阵站位按阶段形变推导。切阶段不覆盖球员属性。 */
export function phasePosition(ctx: MatchContextState, phase: SixPhase, player: SquadPlayer, index: number): PitchPos {
  const custom = ctx.sixPhaseTactics[phase]?.positions[player.id]
  if (custom) return custom
  const base = ctx.homePositions[player.id] ?? formationSlots(ctx.homeFormation)[index] ?? { x: 50, y: 50 }
  const shape = PHASE_SHAPE[phase]
  return shapePos(base, shape.dy, shape.spread)
}
/** 生效参数：全局模式全阶段共用 globalParams，否则用该阶段参数。 */
export const effectiveParams = (ctx: MatchContextState, phase: SixPhase): PhaseParams =>
  ctx.paramMode === 'global' ? ctx.globalParams : (ctx.sixPhaseTactics[phase]?.params ?? defaultPhaseParams(phase))
/** 应用预设模板：写入六阶段站位（按当前阵型形变）与参数，不动球员属性/布阵。 */
export function applyPresetToContext(ctx: MatchContextState, templateId: string): boolean {
  const tpl = PRESET_TEMPLATES.find(t => t.id === templateId)
  if (!tpl) return false
  const formation = formationSlots(ctx.homeFormation)
  for (const { key } of SIX_PHASES) {
    const ph = tpl.phases[key]
    const positions: Record<string, PitchPos> = {}
    ctx.homeSquad.forEach((p, i) => {
      const base = ctx.homePositions[p.id] ?? formation[i] ?? { x: 50, y: 50 }
      positions[p.id] = shapePos(base, ph.dy, ph.spread)
    })
    ctx.sixPhaseTactics[key] = { positions, params: { ...ph.params } }
  }
  ctx.appliedPreset = tpl.id
  ctx.paramMode = 'phase'
  return true
}
/** 六阶段 → 引擎输入：竖版百分比转米（主队向右攻），参数相对阶段默认做增量叠加到 base。 */
export function enginePhaseTactics(ctx: MatchContextState, base: TeamTactics): Record<SixPhase, PhaseTacticInput> {
  const out = {} as Record<SixPhase, PhaseTacticInput>
  for (const { key } of SIX_PHASES) {
    const eff = effectiveParams(ctx, key)
    // 阶段参数为绝对值；base 滑杆相对曼城基线（.7/.6/.7）的偏移叠加其上
    out[key] = {
      pressing: clamp01(eff.pressing + base.pressingIntensity - 0.7),
      tempo: clamp01(eff.tempo + base.tempo - 0.6),
      width: clamp01(eff.width + base.widthPreference - 0.7),
      lineHeight: clamp01(eff.lineHeight),
      buildupRisk: clamp01(base.buildupRisk + SIX_PHASES.find(p=>p.key===key)!.risk),
      positions: ctx.homeSquad.map((p, i) => {
        const pos = phasePosition(ctx, key, p, i)
        return { role: p.role, x: (100 - pos.y) / 100 * 105, y: pos.x / 100 * 68 }
      }),
    }
  }
  return out
}
/** 标签只决定编辑视图；比赛的基线用控球阶段，每次决策再匹配球区和球权。 */
export function buildHomeTactics(ctx: MatchContextState, base: TeamTactics): TeamTactics {
  const agg = aggregateAttrs(ctx.homeSquad)
  const phases = enginePhaseTactics(ctx, base)
  const baseline = phases.PROGRESSION
  return {
    ...base, name: '曼城',
    pressingIntensity: baseline.pressing, tempo: baseline.tempo, widthPreference: baseline.width,
    attackRating: agg.attack, defenseRating: agg.defense,
    finishing: agg.finishing, keeperRating: agg.keeper,
    formation: ctx.homeFormation, substitutions: engineSubPlans(ctx), playerNames:ctx.homeSquad.map(p=>p.name),
    phaseTactics: phases,
  }
}
export const debugSnapshot = (ctx: MatchContextState, home: TeamTactics) =>
  `引擎输入确认：六阶段方案 · ${ctx.boardUi?.planName||'当前草稿'} 种子=${ctx.seed} ` +
  `主队攻=${home.attackRating?.toFixed(3)} 防=${home.defenseRating?.toFixed(3)} 终结=${home.finishing.toFixed(3)} ` +
  `首发属性均值=${(ctx.homeSquad.reduce((s, p) => s + p.attrs.shoot, 0) / ctx.homeSquad.length).toFixed(2)}(射门) 对手=${ctx.awayName}`
/** 预测界面 Board 六阶段 ↔ MatchContext 六阶段映射（同名阶段一一对应）。 */
export const BOARD_PHASE_MAP: Record<string, SixPhase> = {
  build: 'BUILD_UP', possession: 'PROGRESSION', attack: 'FINAL_THIRD',
  press: 'TRANSITION_DEFENSE', defend: 'OOP_LOW', transition: 'TRANSITION_ATTACK',
}
// 只存人工编排的关键帧，不存播放过程或模拟引擎事件。
export interface SequenceFrame {
  id:string
  key:SixPhase
  label:string
  duration:number
  positions:Record<string,PitchPos>
  ball:PitchPos
  flight:'ground'|'low'|'high'
  bends:Record<string,number>
}
export interface BoardUiState {
  layers: { lanes: boolean; routes: boolean; block: boolean }
  motion: { follow: boolean; strength: number; opponent: boolean }
  settings: Record<string, { width: number; preset: string }>
  ball: PitchPos
  phaseBalls?: Partial<Record<SixPhase,PitchPos>>
  planName?: string
  frames?: SequenceFrame[]
}
/** 预测界面 board → MatchContext：阵容/站位/阶段/预设/宽度/图层同源，保留已有自定义属性。 */
export function syncBoardToContext(ctx: MatchContextState, board: {
  formation: string; phase: string
  xi: { player: { id: number; position: string }; number: number | null; role: string }[]
  bench: { player: { id: number; position: string }; number: number | null; role: string }[]
  positions: Record<string, Record<string, PitchPos>>
  layers: BoardUiState['layers']; motion: BoardUiState['motion']
  settings: BoardUiState['settings']; ball: PitchPos
}, resolve: (id: number) => { name: string; nameEn?: string; photo?: string; ca?: number | null }) {
  const existing = new Map([...ctx.homeSquad, ...ctx.homeBench].map(p => [p.id, p]))
  const toPlayer = (e: typeof board.xi[number]): SquadPlayer => {
    const id = `city-${e.player.id}`; const old = existing.get(id); const info = resolve(e.player.id)
    return { id, name: info.name, nameEn: info.nameEn, number: e.number, role: e.role,
      position: e.player.position, photo: info.photo || old?.photo || '',
      ca: info.ca ?? old?.ca ?? null, attrs: old?.attrs ?? attrsFromCa(info.ca, e.player.position) }
  }
  ctx.homeSquad = board.xi.map(toPlayer)
  ctx.homeBench = board.bench.map(toPlayer)
  ctx.homeFormation = board.formation
  ctx.activePhase = BOARD_PHASE_MAP[board.phase] ?? ctx.activePhase
  for (const [boardPhase, six] of Object.entries(BOARD_PHASE_MAP)) {
    const pos: Record<string, PitchPos> = {}
    for (const [pid, pt] of Object.entries(board.positions[boardPhase] ?? {})) pos[`city-${pid}`] = { ...pt }
    if (Object.keys(pos).length) ctx.sixPhaseTactics[six].positions = pos
    const width = board.settings[boardPhase]?.width
    if (width) ctx.sixPhaseTactics[six].params.width = Math.min(1, Math.max(0, width / 100))
  }
  const active = board.positions[board.phase] ?? {}
  ctx.homePositions = Object.fromEntries(Object.entries(active).map(([pid, pt]) => [`city-${pid}`, { ...pt }]))
  ctx.boardUi = { layers: { ...board.layers }, motion: { ...board.motion },
    settings: JSON.parse(JSON.stringify(board.settings)), ball: { ...board.ball },
    phaseBalls: { [ctx.activePhase]: {...board.ball} } }
}
