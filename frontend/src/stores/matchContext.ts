// MatchContext Pinia store：单一状态源，持久化到新键（不动旧存档键）。
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import {
  caToAttr, clampAttr, defaultContext, type MatchContextState, type PlayerAttrs, type SixPhase,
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
  return { ctx, setAttr, applyFmDefaults, setPhase }
})
