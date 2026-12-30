// MatchContext Pinia store：单一状态源，持久化到新键（不动旧存档键）。
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import {
  caToAttr, clampAttr, defaultContext, validateSubPlan, type MatchContextState, type PitchPos, type PlayerAttrs, type SixPhase, type SquadPlayer, type SubPlan,
} from '../domain/matchContext'

const KEY = 'city-match-context-v1'
function load(): MatchContextState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      const base = defaultContext()
      return { ...base, ...parsed, timeline: [], lastRunDebug: '' }
    }
  } catch { /* 损坏则用默认 */ }
  return defaultContext()
}
export const useMatchContext = defineStore('matchContext', () => {
  const ctx = ref<MatchContextState>(load())
  watch(ctx, v => {
    try {
      const { timeline: _t, lastRunDebug: _d, ...persist } = v
      localStorage.setItem(KEY, JSON.stringify(persist))
    } catch { /* 存储不可用时静默 */ }
  }, { deep: true })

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
  return { ctx, setAttr, applyFmDefaults, setPhase, applyRealSquad, setPosition, swapStarter, addSubPlan, removeSubPlan }
})
