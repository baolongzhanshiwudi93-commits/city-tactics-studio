// MatchContext Pinia store：单一状态源，持久化到新键（不动旧存档键）。
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { restoreDocument } from '../domain/workbench'
import { sharePayload } from '../domain/share'
import {
  applyPresetToContext, caToAttr, clampAttr, defaultContext, defaultPhaseParams, validateSubPlan,
  type Drawing, type MatchContextState, type PhaseParams, type PitchPos, type PlayerAttrs, type SixPhase, type SquadPlayer, type SubPlan,
} from '../domain/matchContext'

export const KEY = 'city-match-context-v1'
function load(): MatchContextState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return restoreDocument(parsed)
    }
  } catch { /* 损坏则用默认 */ }
  return defaultContext()
}
export const useMatchContext = defineStore('matchContext', () => {
  const ctx = ref<MatchContextState>(load())
  let previous=JSON.stringify(sharePayload(ctx.value))
  function reload(){
    ctx.value=load()
    previous=JSON.stringify(sharePayload(ctx.value))
  }
  watch(()=>JSON.stringify(sharePayload(ctx.value)), value => {
    try {
      if(value===previous)return
      const raw=localStorage.getItem(KEY)
      if(raw){
        const data=JSON.parse(raw)
        // 后台请求晚于页面切换返回时，不覆盖已在工作台继续编辑的文档。
        if(JSON.stringify(sharePayload(restoreDocument(data)))!==previous)return
        if(data.v!==2&&!localStorage.getItem(KEY+':backup'))localStorage.setItem(KEY+':backup',raw)
      }
      localStorage.setItem(KEY,value)
      previous=value
    } catch { /* 存储不可用时静默 */ }
  })

  return {ctx,reload,...contextActions(ctx)}
})

// 工作台和模拟页复用操作，不共享分享预览或预测的自动保存监听器。
export function contextActions(ctx:{value:MatchContextState}) {
  function setAttr(playerId: string, key: keyof PlayerAttrs, value: number) {
    const p = ctx.value.homeSquad.find(x => x.id === playerId)
    if (p) p.attrs[key] = clampAttr(value)
  }
  /** FM CA 仅在玩家未自定义时作默认填充；已改过的属性不覆盖（以 form 标记外的方式：只填仍为默认12者）。 */
  function applyFmDefaults(caList: number[]) {
    const cas = [...caList].sort((a, b) => b - a)
    ctx.value.homeSquad.forEach((p, i) => {
      const attr = caToAttr(cas[i])
      if (attr == null) return
      for (const k of Object.keys(p.attrs) as (keyof PlayerAttrs)[])
        if (p.attrs[k] === 12) p.attrs[k] = attr
    })
  }
  function setPhase(phase: SixPhase) { ctx.value.activePhase = phase } // 只切阶段，不动属性
  /** 真实名单填充：仅当首发仍是占位角色时替换，避免覆盖玩家已布阵/改属性。 */
  function applyRealSquad(starters: SquadPlayer[], bench: SquadPlayer[]) {
    const placeholder = ctx.value.homeSquad.every(p => p.id.startsWith('home-'))
    if (placeholder && starters.length === 11) {
      ctx.value.homeSquad = starters
      ctx.value.homeBench = bench
      ctx.value.homePositions = {}
    } else if (!ctx.value.homeBench.length && bench.length) {
      const ids = new Set(ctx.value.homeSquad.map(p => p.id))
      ctx.value.homeBench = bench.filter(p => !ids.has(p.id))
    }
  }
  function setPosition(playerId: string, pos: PitchPos) {
    ctx.value.homePositions[playerId] = { x: Math.min(94, Math.max(6, pos.x)), y: Math.min(96, Math.max(4, pos.y)) }
  }
  /** 首发与替补互换（站位留在原位置，新人继承）。 */
  function swapStarter(starterId: string, benchId: string) {
    const si = ctx.value.homeSquad.findIndex(p => p.id === starterId)
    const bi = ctx.value.homeBench.findIndex(p => p.id === benchId)
    if (si < 0 || bi < 0) return
    const out = ctx.value.homeSquad[si], inn = ctx.value.homeBench[bi]
    ctx.value.homePositions[inn.id] = ctx.value.homePositions[out.id] ?? { x: 50, y: 50 }
    delete ctx.value.homePositions[out.id]
    for(const phase of Object.values(ctx.value.sixPhaseTactics)){
      if(phase.positions[out.id]) phase.positions[inn.id]=phase.positions[out.id]
      delete phase.positions[out.id]
    }
    for(const frame of ctx.value.boardUi?.frames??[]){
      frame.positions[inn.id]=frame.positions[out.id]
      delete frame.positions[out.id]
      if(frame.bends[out.id]!==undefined){
        frame.bends[inn.id]=frame.bends[out.id]
        delete frame.bends[out.id]
      }
    }
    out.baseRole ??= out.role
    inn.baseRole ??= inn.role
    inn.role = out.role
    ctx.value.homeSquad[si] = inn
    ctx.value.homeBench[bi] = out
    ctx.value.subPlans = ctx.value.subPlans.filter(p => p.outId !== out.id && p.inId !== inn.id)
  }
  function addSubPlan(plan: SubPlan): string | null {
    const err = validateSubPlan(ctx.value, plan)
    if (err) return err
    ctx.value.subPlans.push(plan)
    return null
  }
  function removeSubPlan(id: string) { ctx.value.subPlans = ctx.value.subPlans.filter(p => p.id !== id) }
  /** 阶段站位拖拽：只写该阶段 positions，不动布阵与球员属性。 */
  function setPhasePosition(phase: SixPhase, playerId: string, pos: PitchPos) {
    ctx.value.sixPhaseTactics[phase].positions[playerId] =
      { x: Math.min(94, Math.max(6, pos.x)), y: Math.min(96, Math.max(4, pos.y)) }
  }
  /** 参数滑杆：全局模式写 globalParams（全阶段共用），否则写当前阶段。 */
  function setPhaseParam(phase: SixPhase, key: keyof PhaseParams, value: number) {
    const v = Math.min(1, Math.max(0, value))
    if (ctx.value.paramMode === 'global') ctx.value.globalParams[key] = v
    else ctx.value.sixPhaseTactics[phase].params[key] = v
  }
  function setParamMode(mode: 'phase' | 'global') { ctx.value.paramMode = mode }
  /** 一键应用预设模板（六阶段站位+参数），之后可自定义；不覆盖球员属性。 */
  function applyPreset(templateId: string) { return applyPresetToContext(ctx.value, templateId) }
  /** 重置某阶段为默认站位推导 + 默认参数。 */
  function resetPhase(phase: SixPhase) {
    ctx.value.sixPhaseTactics[phase] = { positions: {}, params: defaultPhaseParams(phase) }
  }
  function addDrawing(d: Drawing) { if (d.points.length > 1) ctx.value.drawings.push(d) }
  function clearDrawings(scope?: string) {
    ctx.value.drawings = scope ? ctx.value.drawings.filter(d => d.scope !== scope) : []
  }
  return { setAttr, applyFmDefaults, setPhase, applyRealSquad, setPosition, swapStarter, addSubPlan, removeSubPlan,
    setPhasePosition, setPhaseParam, setParamMode, applyPreset, resetPhase, addDrawing, clearDrawings }
}
