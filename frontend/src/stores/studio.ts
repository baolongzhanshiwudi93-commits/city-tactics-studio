// 服务数据与本机草稿分开保存，重新读取数据不会静默覆盖当前推演。
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ApiError, getJson } from '../api'
import { assign, clone, newBoard, phasePoints, referenceBoard, replacePlayer, simulation, validateBoard } from '../domain/tactics'
import type { Board, Injury, Page, Phase, Player, Preset, Squad } from '../types'

export const useStudioStore = defineStore('studio', () => {
  const squad = ref<Squad | null>(null), board = ref<Board | null>(null)
  const players = ref<Player[]>([]), injuries = ref<Injury[]>([])
  const loading = ref(false), error = ref(''), notice = ref(''), selectedId = ref<number | null>(null)
  const kind = ref<'official' | 'predicted'>('official'), pendingOut = ref<number | null>(null)
  const history = ref<Board[]>([]), future = ref<Board[]>([]), localSaved = ref(false)
  const custom = ref<{ name: string; board: Board }[]>([])
  const chosen = computed(() => board.value?.xi.find(p => p.player.id === selectedId.value))
  const reference = ref(false), sourceIndex = ref(0)
  const press = computed(()=>squad.value?.press_predictions?.[sourceIndex.value])
  const display = computed(()=>reference.value && squad.value ? referenceBoard(squad.value,press.value) : board.value)
  const live = computed(()=>display.value && simulation(display.value))
  function viewForecast(online:boolean) {
    selectedId.value=null; pendingOut.value=null; reference.value=online
  }
  function useReference() {
    if (!reference.value || !display.value || !squad.value) return
    const copy = validateBoard(clone(display.value),squad.value)
    remember(); board.value=copy; viewForecast(false); notice.value='已复制到我的预测，可撤销。'
  }
  // 改选球员时取消之前的换人意图，避免替补换错人。
  watch(selectedId, id => {
    if (pendingOut.value !== id) pendingOut.value = null
  }, { flush: 'sync' })
  let request = 0
  let gesture: Board | null = null
  function oldKey() { return `city-vue-board-v1:${squad.value?.id}` }
  function key() {
    const q=squad.value
    return q?.kind==='predicted' ? `city-personal-v1:${q.match.source}:${q.match.external_id}` : oldKey()
  }
  function saveLocal() {
    if (!board.value || !squad.value) return
    try {
      localStorage.setItem(key(), JSON.stringify(board.value))
      localStorage.setItem(`${key()}:presets`, JSON.stringify(custom.value))
      localSaved.value = true
    } catch { localSaved.value = false; notice.value = '浏览器存储不可用，可导出战术文件保留。' }
  }
  watch(board, () => { if (!gesture) saveLocal() }, { deep: true })
  async function load(nextKind = kind.value) {
    if (loading.value && nextKind === kind.value) return
    const id = ++request
    kind.value = nextKind; loading.value = true; error.value = ''; notice.value = ''
    try {
      const [result, roster, absences] = await Promise.allSettled([
        getJson<Squad>(`squad/current/?kind=${nextKind}`),
        getJson<Page<Player>>('players/?page_size=100'), getJson<Page<Injury>>('injuries/?page_size=100'),
      ])
      if (id !== request) return
      if (result.status === 'rejected') throw result.reason
      const changed = squad.value?.id !== result.value.id
      if(squad.value) notice.value=changed?'阵容数据已更新。':'已刷新，阵容没有变化。'
      if (squad.value?.match.id!==result.value.match.id || squad.value?.kind!==nextKind) {
        viewForecast(nextKind==='predicted'); sourceIndex.value=0
      } else if(nextKind==='predicted'){
        const reports=result.value.press_predictions??[]
        const index=reports.findIndex(r=>r.publisher===press.value?.publisher)
        sourceIndex.value=index<0?reports.length:index
      }
      const initial = newBoard(result.value)
      squad.value = result.value
      if (changed || !board.value) {
        selectedId.value = null; pendingOut.value = null; history.value = []; future.value = []
        board.value = initial; custom.value = []; localSaved.value = false
        try {
          const saved = localStorage.getItem(key()) ?? localStorage.getItem(oldKey())
          if (saved) board.value = validateBoard(JSON.parse(saved), result.value)
          const presets = JSON.parse(localStorage.getItem(`${key()}:presets`) ?? localStorage.getItem(`${oldKey()}:presets`) ?? '[]')
          if (Array.isArray(presets)) custom.value = presets.slice(0, 12).map(item => ({
            name: String(item.name).slice(0, 30), board: validateBoard(item.board, result.value),
          }))
        } catch {
          // 名单变动时保留旧文件，以免下一次自动保存丢失玩家的预测。
          try {
            for (const suffix of ['',':presets']) {
              const raw=localStorage.getItem(key()+suffix)
              if(raw) localStorage.setItem(`${key()}:backup:${Date.now()}${suffix}`,raw)
            }
          } catch { localSaved.value=false }
          notice.value = '旧草稿与当前名单不一致，已载入当前阵容。'
        }
      }
      if (roster.status === 'fulfilled') players.value = roster.value.results
      if (absences.status === 'fulfilled') injuries.value = absences.value.results
      if (roster.status === 'rejected' || absences.status === 'rejected') notice.value = '部分球队资料暂不可用，阵容仍可使用。'
    } catch (exc) {
      if (id !== request) return
      if (squad.value && squad.value.kind !== nextKind) { board.value = null; squad.value = null }
      error.value = exc instanceof ApiError && exc.status === 404 && nextKind === 'predicted'
        ? '下一场的赛程或首发资料还不完整，暂时无法预测。可切换到正式阵容。'
        : exc instanceof ApiError ? exc.message : '暂时连不上数据服务，请稍后重试。'
    } finally { if (id === request) loading.value = false }
  }
  function remember(before?: Board) {
    if (!board.value) return
    history.value.push(clone(before || board.value))
    if (history.value.length > 60) history.value.shift()
    future.value = []
  }
  function startMove() { gesture = board.value ? clone(board.value) : null }
  function finishMove(ball = false) {
    if (board.value && gesture && JSON.stringify(gesture) !== JSON.stringify(board.value)) {
      remember(gesture)
      if (!ball) {
        delete board.value.anchors[board.value.phase]
        board.value.settings[board.value.phase].preset = 'custom'
      }
      saveLocal()
    }
    gesture = null
  }
  function undo() {
    if (!board.value || !history.value.length) return
    future.value.push(clone(board.value)); board.value = history.value.pop()!
    pendingOut.value = null
  }
  function redo() {
    if (!board.value || !future.value.length) return
    history.value.push(clone(board.value)); board.value = future.value.pop()!; pendingOut.value = null
  }
  function setPhase(phase: Phase) { if (board.value) { remember(); board.value.phase = phase } }
  function formation(code: string) {
    if (!board.value) return
    const xi = assign(board.value.xi, code)
    remember(); board.value.formation = code; board.value.xi = xi
    board.value.anchors = {}
    for (const phase of Object.keys(board.value.positions) as Phase[]) {
      const cfg = board.value.settings[phase]
      if (cfg.preset === 'custom') cfg.preset = 'balanced'
      board.value.positions[phase] = phasePoints(xi, phase, cfg.preset, cfg.width)
    }
  }
  function preset(value: Preset) {
    if (!board.value) return
    remember()
    delete board.value.anchors[board.value.phase]
    const cfg = board.value.settings[board.value.phase]
    cfg.preset = value
    board.value.positions[board.value.phase] = phasePoints(board.value.xi, board.value.phase, value, cfg.width)
  }
  function width(value: number) {
    if (!board.value) return
    remember()
    delete board.value.anchors[board.value.phase]
    const cfg = board.value.settings[board.value.phase]
    if (cfg.preset !== 'custom') {
      cfg.width = value
      board.value.positions[board.value.phase] = phasePoints(board.value.xi, board.value.phase, cfg.preset, value)
      return
    }
    const points = board.value.positions[board.value.phase], factor = value / cfg.width
    for (const p of board.value.xi) {
      if (p.player.position === 'GK') continue
      const point = points[p.player.id]!
      point.x = Math.min(93, Math.max(7, 50 + (point.x - 50) * factor))
    }
    cfg.width = value
  }
  function swap(inId: number) {
    if (!board.value || pendingOut.value === null) { notice.value = '请先选择场上要换下的球员。'; return }
    try {
      const next = replacePlayer(board.value, pendingOut.value, inId)
      remember(); board.value = next; selectedId.value = inId; pendingOut.value = null; notice.value = '换人完成。'
    } catch (exc) { notice.value = (exc as Error).message }
  }
  function reset() {
    if (!squad.value) return
    remember(); board.value = newBoard(squad.value); pendingOut.value = null
  }
  function savePreset(name: string) {
    if (!board.value || !name.trim()) return
    custom.value = [...custom.value.filter(p => p.name !== name.trim()), { name: name.trim().slice(0, 30), board: clone(board.value) }].slice(-12)
    saveLocal(); notice.value = '自定义战术已保存在本机。'
  }
  function restorePreset(index: number) {
    if (!custom.value[index] || !squad.value) return
    remember(); board.value = validateBoard(clone(custom.value[index]!.board), squad.value); pendingOut.value = null
  }
  function importBoard(value: unknown) {
    if (!squad.value) return
    const next = validateBoard(value, squad.value)
    remember(); board.value = next; pendingOut.value = null; notice.value = '战术文件已导入。'
  }
  return { squad, board, players, injuries, loading, error, notice, selectedId, kind, pendingOut,
    reference, sourceIndex, press, display, live, viewForecast, useReference,
    history, future, chosen, custom, localSaved, load, remember, startMove, finishMove, undo, redo,
    setPhase, formation, preset, width, swap, reset, savePreset, restorePreset, importBoard }
})
