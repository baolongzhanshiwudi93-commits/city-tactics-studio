<script setup lang="ts">
// 战术工作台（阶段2a 布阵）：布阵→战术→模拟统一流程，数据走 MatchContext 同源。
// 竖版球场拖拽站位、首发/替补互换、换人计划、对手英超真实名单+球员卡。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { getJson } from '../api'
import { phases as boardPhases, presets as boardPresets, playerName, type Page, type Player } from '../types'
import TacticsPitch from '../components/TacticsPitch.vue'
import { useStudioStore } from '../stores/studio'
import { shapes, slots } from '../domain/tactics'
import { useMatchContext } from '../stores/matchContext'
import { PRESET_TEMPLATES, SIX_PHASES, attrsFromCa, buildHomeTactics, effectiveParams, phasePosition,
  type PhaseParams, type PlayerAttrs, type SixPhase, type SquadPlayer, syncBoardToContext, BOARD_PHASE_MAP } from '../domain/matchContext'
import { ballTrail, defaultTactics, liveState, replayTimeline, simulateMatch, verticalPos, type MatchReport } from '../domain/simulation'
import { applyShare, decodeShare, encodeShare, parseShareHash, shareHash } from '../domain/share'
import type { Drawing, PitchPos } from '../domain/matchContext'
import profilesArchive from '../assets/profiles.json'
// 复用赛前预测/球队管理同款卡通头像资源与球员卡档案（assets/players + profiles.json）
const avatarFiles = import.meta.glob('../assets/players/*.{jpg,png,webp}', { eager: true, import: 'default' }) as Record<string, string>
const cartoon = (name: string) => avatarFiles[`../assets/players/${name}.jpg`] || ''
interface ArchiveCard { name: string; english: string; ovr: number; foot: string; stats: number[]; labels: string[]; features: string[]; style: string; personality: string; ca: number; value: number | null }
const archiveCards = (profilesArchive as { players: ArchiveCard[] }).players
const archiveOf = (p: SquadPlayer) => archiveCards.find(c =>
  c.name === p.name || (p.nameEn && c.english.toLowerCase() === p.nameEn.toLowerCase()))

const store = useMatchContext()
const ctx = store.ctx
// 与赛前预测同款引擎：studio board（卡通头像大芯片/六阶段/预设/宽度/图层/指标）双向同步 MatchContext
const studio = useStudioStore()
const boardCfg = computed(() => studio.board?.settings[studio.board.phase])
const layers = [{key:'lanes',title:'进攻五通道'},{key:'routes',title:'传球线路'},{key:'block',title:'阵型覆盖'}] as const
let syncing=false
function syncFromBoard(){
  const b=studio.board; if(!b||syncing) return; syncing=true
  const byId=new Map(studio.players.map(pl=>[pl.id,pl]))
  syncBoardToContext(ctx,b as never,(id)=>{const pl=byId.get(id);const name=pl?playerName(pl):String(id)
    const old=[...ctx.homeSquad,...ctx.homeBench].find(x=>x.id===`city-${id}`)
    return {name,nameEn:pl?.name_en,photo:cartoon(name)||pl?.photo_url||'',ca:old?.ca??archiveCards.find(c=>c.name===name)?.ca??null}})
  syncing=false
}
watch(()=>studio.board,()=>syncFromBoard(),{deep:true})
function pickBoardPhase(id:string){ studio.setPhase(id as never); ctx.activePhase=BOARD_PHASE_MAP[id]??ctx.activePhase }
const step = ref<'lineup' | 'tactics' | 'simulate'>('lineup')
const note = ref('曼城名单加载中（ESPN 同步 · FM CA 属性）…')
const selectedId = ref('')
const pitchEl = ref<HTMLElement>()
// 画线坐标以同款球场容器为准
const boardWrap = () => document.querySelector('.board-wrap') as HTMLElement | null
let dragId = ''
let dragPhase = false

const attrLabels: { key: keyof PlayerAttrs; label: string }[] = [
  { key: 'pace', label: '速度' }, { key: 'pass', label: '传球' }, { key: 'shoot', label: '射门' },
  { key: 'defend', label: '防守' }, { key: 'stamina', label: '体能' }, { key: 'form', label: '状态' },
]
const initials = (name: string) => name.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || name.slice(0, 2)

/** 当前阵型默认站位（slots 为竖版百分比：y 大=门将端）。 */
const formationSlots = computed(() => slots(ctx.homeFormation))
function posOf(p: SquadPlayer, i: number) {
  return ctx.homePositions[p.id] ?? formationSlots.value[i] ?? { x: 50, y: 50 }
}
function applyFormation(code: string) {
  ctx.homeFormation = code
  const target = slots(code)
  ctx.homeSquad.forEach((p, i) => {
    p.role = target[i].role
    store.setPosition(p.id, { x: target[i].x, y: target[i].y })
  })
}
function onPointerDown(e: PointerEvent, id: string, phase = false) {
  downAt = { x: e.clientX, y: e.clientY }
  if (tool.value !== 'drag') return
  dragId = id; dragPhase = phase; selectedId.value = id
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (!dragId || !pitchEl.value) return
  const r = pitchEl.value.getBoundingClientRect()
  const pos = { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }
  if (dragPhase) store.setPhasePosition(ctx.activePhase, dragId, pos)
  else store.setPosition(dragId, pos)
}
function onPointerUp() { dragId = ''; dragPhase = false }
// 六阶段战术（阶段2b）
const paramSliders: { key: keyof PhaseParams; label: string }[] = [
  { key: 'pressing', label: '压迫强度' }, { key: 'tempo', label: '比赛节奏' },
  { key: 'width', label: '宽度' }, { key: 'lineHeight', label: '防线高度' },
]
const activeParams = computed(() => effectiveParams(ctx, ctx.activePhase))
const phaseLabel = computed(() => SIX_PHASES.find(p => p.key === ctx.activePhase)?.label)
const presetNote = ref('')
function applyPreset(id: string, label: string) {
  if (store.applyPreset(id)) presetNote.value = `已应用「${label}」：六阶段站位与参数已写入，可逐阶段拖拽微调，球员属性未改动`
}
function pickPhase(key: SixPhase) { store.setPhase(key) }
function tapBench(benchId: string) {
  if (selectedId.value && ctx.homeSquad.some(p => p.id === selectedId.value) && selectedId.value !== benchId) {
    store.swapStarter(selectedId.value, benchId)
    selectedId.value = benchId
  } else {
    const p = ctx.homeBench.find(x => x.id === benchId)
    if (p) homeCard.value = p
  }
}
// 曼城球员卡（同款档案数据，点芯片/替补打开）
const homeCard = ref<SquadPlayer | null>(null)
const homeArchive = computed(() => homeCard.value ? archiveOf(homeCard.value) : undefined)
let downAt = { x: 0, y: 0 }
function chipUp(p: SquadPlayer, e: PointerEvent) {
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6) homeCard.value = p
}
// 画线工具：传球路线（实线箭头）/跑动路线（虚线箭头），存 MatchContext，可清除
const tool = ref<'drag' | 'pass' | 'run'>('drag')
const drawingScope = computed(() => step.value === 'tactics' ? ctx.activePhase : 'lineup')
const scopeDrawings = computed(() => ctx.drawings.filter(d => d.scope === drawingScope.value))
const draft = ref<PitchPos[]>([])
function pitchPoint(e: PointerEvent): PitchPos | null {
  const el = boardWrap(); if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)),
           y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)) }
}
function pitchDown(e: PointerEvent) {
  if (tool.value === 'drag') return
  const pt = pitchPoint(e); if (pt) draft.value = [pt]
}
function pitchMove(e: PointerEvent) {
  onPointerMove(e)
  if (tool.value === 'drag' || !draft.value.length) return
  const pt = pitchPoint(e)
  if (pt && Math.hypot(pt.x - draft.value[draft.value.length - 1].x, pt.y - draft.value[draft.value.length - 1].y) > 1.5)
    draft.value.push(pt)
}
function pitchUp() {
  onPointerUp()
  if (tool.value !== 'drag' && draft.value.length > 1)
    store.addDrawing({ id: `draw-${Date.now()}`, kind: tool.value, scope: drawingScope.value, points: [...draft.value] } as Drawing)
  draft.value = []
}
const polyPoints = (pts: PitchPos[]) => pts.map(p => `${p.x},${p.y}`).join(' ')

// 换人计划编辑
const subMinute = ref(60), subOut = ref(''), subIn = ref(''), subError = ref('')
function addSub() {
  subError.value = store.addSubPlan({
    id: `sub-${Date.now()}`, minute: subMinute.value,
    outId: subOut.value || ctx.homeSquad[10]?.id, inId: subIn.value || ctx.homeBench[0]?.id,
  }) ?? ''
}
const playerById = (id: string) => [...ctx.homeSquad, ...ctx.homeBench].find(p => p.id === id)

// 对手
interface OppPlayer { id: string; name_en: string; number: number | null; position: string; position_name: string; ca?: number | null }
interface OppTeam { id: string; name_en: string; players: OppPlayer[]; ca_matched?: number; ca_total?: number }
const ZH: Record<string, string> = { Arsenal: '阿森纳', Chelsea: '切尔西', Liverpool: '利物浦', 'Manchester United': '曼联', Tottenham: '热刺', 'Tottenham Hotspur': '热刺', 'Newcastle United': '纽卡斯尔', 'Aston Villa': '阿斯顿维拉', Everton: '埃弗顿', 'West Ham United': '西汉姆联', 'Brighton & Hove Albion': '布莱顿', 'Wolverhampton Wanderers': '狼队', 'Nottingham Forest': '诺丁汉森林', Fulham: '富勒姆', 'Crystal Palace': '水晶宫', Brentford: '布伦特福德', Bournemouth: '伯恩茅斯', 'Leeds United': '利兹联', Sunderland: '桑德兰', Burnley: '伯恩利', Coventry: '考文垂', 'Coventry City': '考文垂', 'Hull City': '赫尔城', 'Ipswich Town': '伊普斯维奇' }
const oppTeams = ref<OppTeam[]>([])
const oppTeam = computed(() => oppTeams.value.find(t => t.id === ctx.awayTeamId) ?? null)
const oppCard = ref<OppPlayer | null>(null)
const oppCardAttrs = computed(() => oppCard.value ? attrsFromCa(oppCard.value.ca, oppCard.value.position) : null)
function pickOpponent(id: string) {
  const t = oppTeams.value.find(x => x.id === id)
  if (!t) return
  ctx.awayTeamId = t.id; ctx.awayName = ZH[t.name_en] ?? t.name_en; oppCard.value = null
}

// 模拟步（阶段3）：竖版球场自动播放关键回合、进球回放、暂停分支、分享/海报
const report = ref<MatchReport | null>(null)
const cursor = ref(0); const playing = ref(false); const speed = ref(1)
const branchNote = ref(''); const shareNote = ref('')
let playTimer: number | undefined
const replay = computed(() => report.value ? replayTimeline(report.value) : [])
const current = computed(() => replay.value[Math.min(cursor.value, Math.max(0, replay.value.length - 1))] ?? null)
const live = computed(() => liveState(replay.value, cursor.value))
const trail = computed(() => current.value?.isGoal ? ballTrail(replay.value, cursor.value)
  .map(pt => { const v = verticalPos(pt.x, pt.y); return `${v.left},${v.top}` }).join(' ') : '')
const awayEleven = computed(() => {
  const order = ['GK', 'DF', 'MF', 'FW']; const used = new Set<string>(); const out: OppPlayer[] = []
  const sorted = [...(oppTeam.value?.players ?? [])].sort((a, b) => (b.ca ?? 0) - (a.ca ?? 0))
  for (const [pos, n] of [['GK', 1], ['DF', 4], ['MF', 4], ['FW', 2]] as const)
    for (const pl of sorted.filter(x => x.position === pos && !used.has(x.id)).slice(0, n)) { out.push(pl); used.add(pl.id) }
  for (const pl of sorted) { if (out.length >= 11) break; if (!used.has(pl.id)) { out.push(pl); used.add(pl.id) } }
  return out
})
const agentDots = computed(() => (current.value?.agents ?? []).map((a, i) => {
  const idx = i % 11
  const homeP = ctx.homeSquad[idx]; const awayP = awayEleven.value[idx]
  const v = verticalPos(a.x, a.y)
  return { key: i, team: a.team, role: a.role, style: { left: v.left + '%', top: v.top + '%' },
    photo: a.team === 0 ? (homeP?.photo || cartoon(homeP?.name ?? '')) : '',
    number: a.team === 0 ? homeP?.number : awayP?.number,
    label: a.team === 0 ? (homeP?.name ?? a.role) : (awayP?.name_en ?? a.role) }
}))
const ballStyle = computed(() => { const e = current.value; if (!e) return { left: '50%', top: '50%' }
  const v = verticalPos(e.ballX, e.ballY); return { left: v.left + '%', top: v.top + '%' } })
function awayTactics() {
  const away = { ...defaultTactics(ctx.awayName), formation: ctx.awayFormation }
  const cas = (oppTeam.value?.players ?? []).map(p => p.ca).filter((c): c is number => !!c).sort((a, b) => b - a).slice(0, 18)
  if (cas.length) {
    const rating = Math.min(1, Math.max(0, (cas.reduce((a, b) => a + b, 0) / cas.length - 100) / 80))
    away.attackRating = rating; away.defenseRating = rating; away.finishing = rating; away.keeperRating = rating
  }
  return away
}
function stopPlay() { playing.value = false; if (playTimer) { clearInterval(playTimer); playTimer = undefined } }
function play() {
  if (!replay.value.length) return
  if (cursor.value >= replay.value.length - 1) cursor.value = 0
  stopPlay(); playing.value = true
  playTimer = window.setInterval(() => {
    if (cursor.value >= replay.value.length - 1) { stopPlay(); return }
    cursor.value++
  }, 1000 / speed.value)
}
function setSpeed(v: number) { speed.value = v; if (playing.value) play() }
function skipToGoal() { const i = replay.value.findIndex((e, idx) => idx > cursor.value && e.isGoal); if (i >= 0) cursor.value = i }
function goalReplay() { const i = replay.value.findIndex((e, idx) => idx >= cursor.value && e.isGoal)
  cursor.value = Math.max(0, (i >= 0 ? i : cursor.value) - 6); play() }
function runSim() {
  stopPlay(); branchNote.value = ''
  report.value = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), awayTactics(), ctx.seed >>> 0)
  ctx.timeline = report.value.timeline
  cursor.value = 0; play()
}
/** 暂停改参数分支：从当前分钟继承比分/xG/射门续跑剩余时间，拼接时间线。 */
function branchSim() {
  const e = current.value; if (!report.value || !e) return
  stopPlay()
  const before = report.value.timeline.filter(x => x.minute < e.minute)
  const st = liveState(before, before.length - 1)
  const shots: [number, number] = [0, 0]
  before.forEach(x => { if (x.action === 'SHOT') shots[x.team]++ })
  const seed = (ctx.seed ^ (e.minute * 2654435761)) >>> 0
  const rest = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), awayTactics(), seed,
    { fromMinute: e.minute, score: st.score, xg: st.xg, shots })
  report.value = { ...rest, timeline: [...before, ...rest.timeline] }
  ctx.timeline = report.value.timeline
  branchNote.value = `已从 ${e.minute}' 分支：继承比分 ${st.score[0]}-${st.score[1]}，新参数续跑剩余时间（分支种子 ${seed}）`
  cursor.value = Math.max(0, replay.value.findIndex(x => x.minute >= e.minute)); play()
}
async function copyShare() {
  const url = location.origin + location.pathname + shareHash(await encodeShare(ctx))
  try { await navigator.clipboard.writeText(url); shareNote.value = '分享链接已复制：含阵容、六阶段、换人计划与种子，打开即可还原' }
  catch { shareNote.value = url }
}
function poster() {
  const cv = document.createElement('canvas'); cv.width = 900; cv.height = 1350
  const g = cv.getContext('2d'); if (!g) return
  g.fillStyle = '#04121f'; g.fillRect(0, 0, 900, 1350)
  g.fillStyle = '#6cabdd'; g.font = '800 44px sans-serif'; g.textAlign = 'center'
  g.fillText('曼彻斯特城足球智能战术板', 450, 70)
  g.fillStyle = '#fff'; g.font = '700 34px sans-serif'
  g.fillText(`曼城 ${ctx.homeFormation} vs ${ctx.awayName} ${ctx.awayFormation}`, 450, 125)
  if (report.value) { g.fillStyle = '#facc15'; g.font = '800 40px sans-serif'
    g.fillText(`模拟比分 ${report.value.homeScore} - ${report.value.awayScore} · xG ${report.value.homeXG.toFixed(2)}-${report.value.awayXG.toFixed(2)}`, 450, 180) }
  const px = 90, py = 220, pw = 720, ph = 960
  for (let i = 0; i < 10; i++) { g.fillStyle = i % 2 ? '#166534' : '#14532d'; g.fillRect(px, py + ph * i / 10, pw, ph / 10) }
  g.strokeStyle = '#ffffff99'; g.lineWidth = 3; g.strokeRect(px, py, pw, ph)
  g.beginPath(); g.moveTo(px, py + ph / 2); g.lineTo(px + pw, py + ph / 2); g.stroke()
  g.beginPath(); g.arc(450, py + ph / 2, 90, 0, Math.PI * 2); g.stroke()
  ctx.homeSquad.forEach((pl, i) => {
    const pos = posOf(pl, i); const x = px + pw * pos.x / 100, y = py + ph * pos.y / 100
    g.beginPath(); g.arc(x, y, 34, 0, Math.PI * 2); g.fillStyle = '#6cabdd'; g.fill(); g.strokeStyle = '#fff'; g.stroke()
    g.fillStyle = '#04121f'; g.font = '800 30px sans-serif'; g.fillText(String(pl.number ?? ''), x, y + 10)
    g.fillStyle = '#fff'; g.font = '700 24px sans-serif'; g.fillText(pl.name, x, y + 58)
  })
  g.fillStyle = '#94a3b8'; g.font = '24px sans-serif'
  g.fillText(`种子 ${ctx.seed} · 本站模拟推演，非真实预测 · city-tactics-studio.vercel.app`, 450, 1280)
  const a = document.createElement('a'); a.download = 'city-tactics-poster.png'; a.href = cv.toDataURL('image/png'); a.click()
  shareNote.value = '分享海报已生成（PNG）'
}
onBeforeUnmount(stopPlay)

onMounted(async () => {
  studio.viewForecast(false); if (!studio.board) studio.load('predicted')
  const shared = parseShareHash(location.hash)
  if (shared) {
    const payload = await decodeShare(shared)
    if (payload) {
      applyShare(ctx, payload)
      ctx.homeSquad.forEach(p => { p.photo = cartoon(p.name) })
      ctx.homeBench.forEach(p => { p.photo = cartoon(p.name) })
      note.value = '已从分享链接还原阵容、六阶段、换人计划与种子'
      step.value = 'simulate'
    }
  }
  try {
    const [players, profiles] = await Promise.all([
      getJson<Page<Player>>('players/?page_size=100'),
      getJson<{ ratings?: { data: Record<string, { ca: number }> } }>('players/profiles/').catch(() => ({} as { ratings?: { data: Record<string, { ca: number }> } })),
    ])
    const norm = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z]/g, '')
    const roster = players.results.filter(p => p.in_city_roster)
    const toSquad = (p: Player): SquadPlayer => {
      const ca = profiles.ratings?.data?.[norm(p.name_en)]?.ca ?? null
      return { id: `city-${p.id}`, name: playerName(p), number: p.number, role: p.position,
        position: p.position, nameEn: p.name_en, photo: cartoon(playerName(p)) || p.photo_url || '', ca, attrs: attrsFromCa(ca, p.position) }
    }
    const all = roster.map(toSquad).sort((a, b) => (b.ca ?? 0) - (a.ca ?? 0))
    // 按位置凑首发：1 GK + 4 DF + 4 MF + 2 FW，不足用其余高 CA 补
    const pick = (pos: string, n: number, used: Set<string>) => all.filter(p => p.position === pos && !used.has(p.id)).slice(0, n)
    const used = new Set<string>(); const starters: SquadPlayer[] = []
    for (const [pos, n] of [['GK', 1], ['DF', 4], ['MF', 4], ['FW', 2]] as const)
      for (const p of pick(pos, n, used)) { starters.push(p); used.add(p.id) }
    for (const p of all) { if (starters.length >= 11) break; if (!used.has(p.id)) { starters.push(p); used.add(p.id) } }
    if (starters.length === 11) {
      store.applyRealSquad(starters, all.filter(p => !used.has(p.id)))
      if (!Object.keys(ctx.homePositions).length) applyFormation(ctx.homeFormation)
      note.value = '曼城现役名单（ESPN 同步），属性来源 FM CA，可拖拽站位、点首发再点替补互换'
    } else note.value = '曼城名单不足 11 人，暂用占位阵容'
  } catch { note.value = '曼城名单接口暂不可用，暂用占位阵容' }
  try {
    const data = await getJson<{ teams: OppTeam[] }>('squad/opponents/')
    oppTeams.value = data.teams ?? []
    if (oppTeams.value.length && !oppTeam.value) pickOpponent(oppTeams.value[0].id)
  } catch { /* 对手降级模板 */ }
})
</script>

<template>
  <main class="wb">
    <h1>战术工作台</h1>
    <nav class="steps" aria-label="工作台流程">
      <button :class="{ on: step === 'lineup' }" @click="step = 'lineup'">1 布阵</button>
      <button :class="{ on: step === 'tactics' }" @click="step = 'tactics'">2 战术</button>
      <button :class="{ on: step === 'simulate' }" @click="step = 'simulate'">3 模拟</button>
    </nav>


    <section v-if="step !== 'simulate'" class="board-shared">
      <p v-if="studio.loading" class="note">正在载入与赛前预测同款战术板…</p>
      <p v-else-if="!studio.board" class="err">战术板数据暂不可用 <button class="toggle" @click="studio.load('predicted')">重试</button></p>
      <template v-else>
      <nav class="phases" aria-label="六阶段">
        <button v-for="ph in boardPhases" :key="ph.id" :class="{ on: studio.board.phase === ph.id }"
          @click="pickBoardPhase(ph.id)">{{ ph.name }}</button>
      </nav>
      <div class="board-wrap">
        <TacticsPitch />
        <svg v-if="scopeDrawings.length || draft.length > 1" class="draw-layer top" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polyline v-for="d in scopeDrawings" :key="d.id" :points="polyPoints(d.points)" fill="none"
            :stroke="d.kind === 'pass' ? '#7dd3fc' : '#facc15'" stroke-width="0.9" stroke-linecap="round"
            :stroke-dasharray="d.kind === 'run' ? '2.2 1.6' : undefined" vector-effect="non-scaling-stroke" />
          <polyline v-if="draft.length > 1" :points="polyPoints(draft)" fill="none"
            :stroke="tool === 'pass' ? '#7dd3fc' : '#facc15'" stroke-width="0.9" vector-effect="non-scaling-stroke" />
        </svg>
        <div v-if="tool !== 'drag'" class="draw-capture" @pointerdown="pitchDown" @pointermove="pitchMove" @pointerup="pitchUp"></div>
      </div>
      <div class="row draw-tools" role="toolbar" aria-label="画线工具">
        <button class="toggle" :class="{ on: tool === 'drag' }" @click="tool = 'drag'">拖拽站位</button>
        <button class="toggle" :class="{ on: tool === 'pass' }" @click="tool = 'pass'">传球路线</button>
        <button class="toggle" :class="{ on: tool === 'run' }" @click="tool = 'run'">跑动路线</button>
        <button class="toggle" @click="store.clearDrawings(drawingScope)">清除路线</button>
      </div>
      <section v-if="studio.live" class="live-readout">
        <div><span>宽度 <b>{{ studio.live.width }} m</b></span><span>纵深 <b>{{ studio.live.depth }} m</b></span></div>
        <div>球周 15 米 <strong>曼城 {{ studio.live.city }} : {{ studio.board.motion.opponent ? studio.live.rival : '–' }} 对手</strong></div>
        <label class="layer">模拟对手 4-4-2<input role="switch" type="checkbox" :checked="studio.board.motion.opponent"
          @change="studio.remember(); studio.board.motion.opponent = !studio.board.motion.opponent" /></label>
        <label class="layer">随球联动<input role="switch" type="checkbox" :checked="studio.board.motion.follow"
          @change="studio.remember(); studio.board.motion.follow = !studio.board.motion.follow" /></label>
      </section>
      <div class="row">
        <label>基础阵型
          <select :value="studio.board.formation" @change="studio.formation(($event.target as HTMLSelectElement).value)">
            <option v-for="sh in new Set([...shapes, studio.board.formation])" :key="sh">{{ sh }}</option>
          </select>
        </label>
      </div>
      <div class="cap">阶段预设 <small>{{ boardCfg?.preset === 'custom' ? '自定义' : boardPhases.find(x => x.id === studio.board?.phase)?.name }}</small></div>
      <div class="preset-list">
        <button v-for="pr in boardPresets" :key="pr.id" :aria-pressed="boardCfg?.preset === pr.id"
          @click="studio.preset(pr.id)"><i></i>{{ pr.name }}<span v-if="boardCfg?.preset === pr.id"> ✓</span></button>
      </div>
      <label class="width">阵型宽度 <strong>{{ boardCfg?.width }}</strong>
        <input aria-label="阵型宽度" type="range" min="40" max="80" :value="boardCfg?.width"
          @change="studio.width(Number(($event.target as HTMLInputElement).value))" /></label>
      <h2>分析图层</h2>
      <label v-for="layer in layers" :key="layer.key" class="layer">{{ layer.title }}
        <input role="switch" type="checkbox" :checked="studio.board.layers[layer.key]"
          @change="studio.remember(); studio.board.layers[layer.key] = !studio.board.layers[layer.key]" /></label>
      </template>
    </section>

    <section v-if="step === 'lineup'">
      <p class="note">{{ note }}</p>
      <div class="row">
        <label>曼城阵型
          <select :value="ctx.homeFormation" @change="applyFormation(($event.target as HTMLSelectElement).value)">
            <option v-for="s in shapes" :key="s" :value="s">{{ s }}</option>
          </select>
        </label>
        <label>对手
          <select :value="ctx.awayTeamId" @change="pickOpponent(($event.target as HTMLSelectElement).value)" :disabled="!oppTeams.length">
            <option v-if="!oppTeams.length" value="">模板对手（同步中）</option>
            <option v-for="t in oppTeams" :key="t.id" :value="t.id">{{ ZH[t.name_en] ?? t.name_en }}</option>
          </select>
        </label>
        <label>对手阵型
          <select v-model="ctx.awayFormation">
            <option v-for="s in shapes" :key="s" :value="s">{{ s }}</option>
          </select>
        </label>
      </div>

      <h2>替补席 <small>点选首发后点替补即可互换</small></h2>
      <div class="bench">
        <button v-for="p in ctx.homeBench" :key="p.id" class="bench-card" @click="tapBench(p.id)">
          <span class="avatar sm"><img v-if="p.photo" :src="p.photo" :alt="p.name" /><span v-else>{{ initials(p.name) }}</span><b class="num">{{ p.number ?? '—' }}</b></span>
          <span>{{ p.name }}</span><small>{{ p.position }}{{ p.ca ? ' · CA ' + p.ca : '' }}</small>
        </button>
        <p v-if="!ctx.homeBench.length" class="note">替补名单加载中…</p>
      </div>

      <article v-if="homeCard" class="opp-card home-card">
        <span class="avatar lg"><img v-if="homeCard.photo" :src="homeCard.photo" :alt="homeCard.name" /><span v-else>{{ initials(homeCard.name) }}</span></span>
        <div>
          <strong>{{ homeCard.number ?? '—' }}号 {{ homeCard.name }}<template v-if="homeArchive"> · OVR {{ homeArchive.ovr }}</template></strong>
          <div class="note">曼城 · {{ homeCard.role }} · FM CA {{ homeCard.ca ?? homeArchive?.ca ?? '未匹配（中性值）' }}<template v-if="homeArchive"> · {{ homeArchive.foot }}脚 · {{ homeArchive.style }}</template></div>
          <div class="attr-grid"><span v-for="a in attrLabels" :key="a.key">{{ a.label }} <b>{{ homeCard.attrs[a.key] }}</b></span></div>
          <div v-if="homeArchive?.features?.length" class="note">{{ homeArchive.features.join(' · ') }}</div>
          <div v-if="homeArchive?.stats?.length" class="attr-grid">
            <span v-for="(v, i) in homeArchive.stats" :key="i">{{ homeArchive.labels[i] }} <b>{{ v }}</b></span>
          </div>
        </div>
        <button @click="homeCard = null">关闭</button>
      </article>

      <h2>换人计划</h2>
      <div class="row">
        <label>分钟 <input type="number" min="1" max="90" v-model.number="subMinute" class="min" /></label>
        <label>下 <select v-model="subOut"><option value="">选首发</option>
          <option v-for="p in ctx.homeSquad" :key="p.id" :value="p.id">{{ p.number ?? '' }} {{ p.name }}</option></select></label>
        <label>上 <select v-model="subIn"><option value="">选替补</option>
          <option v-for="p in ctx.homeBench" :key="p.id" :value="p.id">{{ p.number ?? '' }} {{ p.name }}</option></select></label>
        <button class="primary" @click="addSub">添加</button>
      </div>
      <p v-if="subError" class="err">{{ subError }}</p>
      <ul class="subs">
        <li v-for="s in ctx.subPlans" :key="s.id">
          {{ s.minute }}' {{ playerById(s.inId)?.name }} 上 · {{ playerById(s.outId)?.name }} 下
          <button @click="store.removeSubPlan(s.id)">删除</button>
        </li>
        <li v-if="!ctx.subPlans.length" class="note">暂无换人计划，模拟时将按计划自动换人</li>
      </ul>

      <template v-if="oppTeam">
        <h2>{{ ctx.awayName }}现役名单 <small>ESPN 名单 · FM CA，点球员看卡</small></h2>
        <div class="bench">
          <button v-for="pl in oppTeam.players" :key="pl.id || pl.name_en" class="bench-card" @click="oppCard = pl">
            <span class="avatar sm away">{{ initials(pl.name_en) }}<b class="num">{{ pl.number ?? '—' }}</b></span>
            <span>{{ pl.name_en }}</span><small>{{ pl.position }}{{ pl.ca ? ' · CA ' + pl.ca : '' }}</small>
          </button>
        </div>
        <article v-if="oppCard && oppCardAttrs" class="opp-card">
          <span class="avatar lg away">{{ initials(oppCard.name_en) }}</span>
          <div>
            <strong>{{ oppCard.number ?? '—' }}号 {{ oppCard.name_en }}</strong>
            <div class="note">{{ ctx.awayName }} · {{ oppCard.position_name || oppCard.position }} · FM CA {{ oppCard.ca ?? '未匹配（中性值）' }}</div>
            <div class="attr-grid"><span v-for="a in attrLabels" :key="a.key">{{ a.label }} <b>{{ oppCardAttrs[a.key] }}</b></span></div>
          </div>
          <button @click="oppCard = null">关闭</button>
        </article>
      </template>
      <button class="primary next" @click="step = 'tactics'">下一步：战术 →</button>
    </section>

    <section v-else-if="step === 'tactics'">
      <p class="note">六阶段分别设计站位与参数，模拟时引擎按当前阶段取站位作球员目标位置。切换阶段不会覆盖球员自定义属性。</p>
      <h2>预设战术模板</h2>
      <div class="presets">
        <button v-for="t in PRESET_TEMPLATES" :key="t.id" class="preset-card"
          :class="{ on: ctx.appliedPreset === t.id }" @click="applyPreset(t.id, t.label)">
          <strong>{{ t.label }}</strong><small>{{ t.desc }}</small>
        </button>
      </div>
      <p v-if="presetNote" class="note">{{ presetNote }}</p>

      <nav class="phases" aria-label="六阶段">
        <button v-for="ph in SIX_PHASES" :key="ph.key" :class="{ on: ctx.activePhase === ph.key }"
          @click="pickPhase(ph.key)">{{ ph.label }}</button>
      </nav>

      <div class="row">
        <span>参数范围</span>
        <button class="toggle" :class="{ on: ctx.paramMode === 'phase' }" @click="store.setParamMode('phase')">按阶段</button>
        <button class="toggle" :class="{ on: ctx.paramMode === 'global' }" @click="store.setParamMode('global')">全局共用</button>
        <button class="toggle" @click="store.resetPhase(ctx.activePhase)">重置本阶段</button>
      </div>
      <div class="sliders">
        <label v-for="sl in paramSliders" :key="sl.key">
          <span>{{ sl.label }} <b>{{ Math.round(activeParams[sl.key] * 100) }}</b></span>
          <input type="range" min="0" max="100" :value="Math.round(activeParams[sl.key] * 100)"
            @input="store.setPhaseParam(ctx.activePhase, sl.key, Number(($event.target as HTMLInputElement).value) / 100)" />
        </label>
      </div>
      <p class="note">{{ ctx.paramMode === 'global' ? '全局模式：四项参数六阶段共用。' : `按阶段模式：只改「${phaseLabel}」的参数，其余阶段不受影响。` }}</p>
      <RouterLink class="link" to="/lab">旧版六阶段战术（保留）</RouterLink>
      <button class="primary next" @click="step = 'simulate'">下一步：模拟 →</button>
    </section>

    <section v-else>
      <p class="note">按当前布阵、六阶段、换人计划与种子模拟（本站模拟推演，非真实预测）。竖版球场自动播放关键回合，约 60-90 秒。</p>
      <div class="row">
        <label>种子 <input type="number" v-model.number="ctx.seed" class="seed" /></label>
        <button class="primary" @click="runSim">开始模拟</button>
        <button class="toggle" @click="copyShare">复制分享链接</button>
        <button class="toggle" @click="poster">生成分享海报</button>
        <RouterLink class="link" to="/simulate">蒙特卡洛概率</RouterLink>
      </div>
      <p v-if="shareNote" class="note">{{ shareNote }}</p>
      <template v-if="report">
        <div class="scoreboard">
          <span class="sb-team">曼城</span>
          <strong class="sb-score">{{ live.score[0] }} - {{ live.score[1] }}</strong>
          <span class="sb-team">{{ ctx.awayName }}</span>
          <span class="sb-meta">{{ current ? current.minute + "'" : '' }} · xG {{ live.xg[0].toFixed(2) }}-{{ live.xg[1].toFixed(2) }}</span>
        </div>
        <div class="pitch sim-pitch" :class="{ goal: current?.isGoal }">
          <div class="line mid"></div><div class="circle"></div>
          <div class="box top"></div><div class="box bottom"></div>
          <svg v-if="trail" class="trail-layer" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline :points="trail" fill="none" stroke="#facc15" stroke-width="1.1" stroke-dasharray="2.4 1.6"
              stroke-linecap="round" vector-effect="non-scaling-stroke" />
          </svg>
          <span v-for="d in agentDots" :key="d.key" class="agent" :class="d.team === 0 ? 'home-agent' : 'away-agent'"
            :style="d.style" :title="d.label">
            <img v-if="d.photo" :src="d.photo" :alt="d.label" />
            <span v-else>{{ d.number ?? d.role }}</span>
            <b v-if="d.photo" class="num">{{ d.number ?? '' }}</b>
          </span>
          <span class="sim-ball" :style="ballStyle"></span>
          <span v-if="current?.isGoal" class="goal-banner">进球！{{ live.score[0] }} - {{ live.score[1] }}</span>
        </div>
        <p v-if="current" class="subtitle">{{ current.minute }}'{{ String(current.second).padStart(2, '0') }}″ {{ current.description }}</p>
        <div class="row play-controls">
          <button class="primary" @click="playing ? stopPlay() : play()">{{ playing ? '暂停' : '播放' }}</button>
          <button class="toggle" @click="skipToGoal">跳到下一进球</button>
          <button class="toggle" @click="goalReplay">进球回放</button>
          <button v-for="v in [0.5, 1, 2, 4]" :key="v" class="toggle" :class="{ on: speed === v }" @click="setSpeed(v)">{{ v }}x</button>
          <input type="range" min="0" :max="Math.max(0, replay.length - 1)" v-model.number="cursor" aria-label="回放进度" class="progress" />
          <span class="note">{{ replay.length }} 镜头 · 约 {{ Math.round(replay.length / speed) }} 秒</span>
        </div>
        <details class="branch">
          <summary>暂停改参数 · 分支模拟剩余时间</summary>
          <div class="sliders">
            <label v-for="sl in paramSliders" :key="sl.key">
              <span>{{ sl.label }} <b>{{ Math.round(activeParams[sl.key] * 100) }}</b></span>
              <input type="range" min="0" max="100" :value="Math.round(activeParams[sl.key] * 100)"
                @input="store.setPhaseParam(ctx.activePhase, sl.key, Number(($event.target as HTMLInputElement).value) / 100)" />
            </label>
          </div>
          <button class="primary" @click="branchSim">从当前分钟分支模拟</button>
          <p v-if="branchNote" class="note">{{ branchNote }}</p>
        </details>
        <div class="result">
          <h2>全场 曼城 {{ report.homeScore }} - {{ report.awayScore }} {{ ctx.awayName }}</h2>
          <p>xG {{ report.homeXG.toFixed(2) }} - {{ report.awayXG.toFixed(2) }} · 射门 {{ report.homeShots }} - {{ report.awayShots }} · 控球 {{ report.homePossession }}%</p>
          <ol class="events">
            <li v-for="(e, i) in report.timeline.filter(e => e.isGoal || e.action === 'SUB')" :key="i">{{ e.minute }}' {{ e.description }}</li>
          </ol>
        </div>
      </template>
    </section>
  </main>
</template>

<style scoped>
.wb { max-width: 860px; margin: 0 auto; padding: 16px 16px 96px; }
.note { opacity: .8; } .err { color: #f87171; }
.steps { display: flex; gap: 8px; margin: 12px 0; }
.steps button { flex: 1; padding: 12px; border-radius: 12px; border: 1px solid #6cabdd55; background: #6cabdd14; color: inherit; font-weight: 700; }
.steps button.on { background: #6cabdd; color: #04121f; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 10px 0; }
.row select, .row input { padding: 8px; border-radius: 8px; }
.min { width: 64px; } .seed { width: 130px; }
.primary { background: #6cabdd; color: #04121f; font-weight: 700; border: none; border-radius: 10px; padding: 10px 16px; cursor: pointer; }
.primary.next { display: block; width: 100%; margin-top: 18px; padding: 14px; }
.link { color: #6cabdd; }
.pitch { position: relative; aspect-ratio: 68 / 105; max-height: 78vh; margin: 12px auto; width: min(100%, calc(78vh * 68 / 105));
  background: repeating-linear-gradient(180deg, #14532d 0 10%, #166534 10% 20%);
  border: 2px solid #ffffff88; border-radius: 14px; overflow: hidden; touch-action: none; }
.line.mid { position: absolute; left: 0; right: 0; top: 50%; height: 2px; background: #ffffff66; }
.circle { position: absolute; left: 50%; top: 50%; width: 34%; aspect-ratio: 1; transform: translate(-50%, -50%); border: 2px solid #ffffff66; border-radius: 50%; }
.box { position: absolute; left: 22%; right: 22%; height: 13%; border: 2px solid #ffffff66; }
.box.top { top: 0; border-top: none; } .box.bottom { bottom: 0; border-bottom: none; }
.chip { position: absolute; transform: translate(-50%, -50%); background: none; border: none; color: #fff; cursor: grab;
  display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 0; width: 74px; touch-action: none; }
.chip.sel .avatar { outline: 3px solid #facc15; }
.avatar { position: relative; width: 44px; height: 44px; border-radius: 50%; background: #6cabdd; color: #04121f;
  display: grid; place-items: center; font-weight: 800; border: 2px solid #fff; overflow: visible; }
.avatar img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
.avatar.sm { width: 38px; height: 38px; } .avatar.lg { width: 56px; height: 56px; font-size: 20px; flex: none; }
.avatar.away { background: #f87171; }
.num { position: absolute; right: -6px; bottom: -4px; background: #04121f; color: #6cabdd; border-radius: 999px;
  font-size: 11px; padding: 1px 6px; border: 1px solid #6cabdd; }
.pname { font-size: 12px; font-weight: 700; text-shadow: 0 1px 4px #000; max-width: 74px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.prole { font-size: 10px; opacity: .9; text-shadow: 0 1px 4px #000; }
.bench { display: flex; gap: 8px; overflow-x: auto; padding: 6px 2px 12px; }
.bench-card { flex: none; width: 92px; display: flex; flex-direction: column; align-items: center; gap: 3px;
  background: #6cabdd14; border: 1px solid #6cabdd44; border-radius: 12px; color: inherit; padding: 10px 6px; cursor: pointer; font-size: 12px; }
.bench-card small { opacity: .75; }
.subs { padding-left: 18px; } .subs li { margin: 6px 0; }
.opp-card { display: flex; gap: 14px; align-items: flex-start; background: #6cabdd22; border: 1px solid #6cabdd55; border-radius: 12px; padding: 14px; }
.attr-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 14px; margin: 8px 0; }
.presets { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
.preset-card { text-align: left; background: linear-gradient(145deg, #6cabdd26, #6cabdd0d); border: 1px solid #6cabdd55;
  border-radius: 14px; color: inherit; padding: 12px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
.preset-card.on { border-color: #6cabdd; background: #6cabdd; color: #04121f; }
.preset-card small { opacity: .8; }
.phases { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0 4px; }
.phases button { flex: 1 1 30%; padding: 10px 4px; border-radius: 999px; border: 1px solid #6cabdd55;
  background: #6cabdd14; color: inherit; font-weight: 700; cursor: pointer; }
.phases button.on { background: #6cabdd; color: #04121f; }
.phase-tag { position: absolute; left: 10px; top: 8px; background: #04121fcc; color: #6cabdd;
  border: 1px solid #6cabdd88; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; }
.toggle { padding: 8px 14px; border-radius: 999px; border: 1px solid #6cabdd55; background: #6cabdd14; color: inherit; cursor: pointer; }
.toggle.on { background: #6cabdd; color: #04121f; font-weight: 700; }
.sliders { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 20px; margin: 8px 0; }
.sliders label { display: flex; flex-direction: column; gap: 4px; }
.sliders input[type=range] { accent-color: #6cabdd; width: 100%; }
.draw-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
.chip { z-index: 2; }
.draw-tools .toggle.on { background: #6cabdd; color: #04121f; font-weight: 700; }
.home-card { margin: 10px 0; }
.events { max-height: 240px; overflow: auto; padding-left: 22px; }
@media (min-width: 760px) { .pitch { aspect-ratio: 68 / 105; } }

.scoreboard { display: flex; gap: 14px; align-items: center; justify-content: center; flex-wrap: wrap;
  background: linear-gradient(145deg, #6cabdd33, #6cabdd11); border: 1px solid #6cabdd66; border-radius: 14px; padding: 12px; margin: 10px 0; }
.sb-score { font-size: 34px; letter-spacing: 2px; } .sb-team { font-weight: 800; } .sb-meta { opacity: .85; }
.sim-pitch.goal { box-shadow: 0 0 0 4px #facc15, 0 0 34px #facc1588; }
.agent { position: absolute; width: 36px; height: 36px; border-radius: 50%; transform: translate(-50%, -50%);
  display: grid; place-items: center; font-weight: 800; font-size: 13px; color: #04121f;
  border: 2px solid #fff; transition: left .45s ease, top .45s ease; z-index: 2; }
.agent img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
.home-agent { background: #6cabdd; } .away-agent { background: #f87171; color: #fff; }
.agent .num { right: -5px; bottom: -4px; }
.sim-ball { position: absolute; width: 13px; height: 13px; border-radius: 50%; background: #fff; border: 2px solid #111;
  transform: translate(-50%, -50%); transition: left .45s ease, top .45s ease; z-index: 3; }
.trail-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
.goal-banner { position: absolute; left: 0; right: 0; top: 42%; text-align: center; font-size: 40px; font-weight: 900;
  color: #facc15; text-shadow: 0 3px 14px #000; z-index: 4; animation: goalpop .6s ease; }
@keyframes goalpop { from { transform: scale(.6); opacity: 0 } to { transform: scale(1); opacity: 1 } }
.subtitle { background: #04121fd9; border: 1px solid #6cabdd55; border-radius: 10px; padding: 10px 14px; text-align: center; font-weight: 600; }
.play-controls .progress { flex: 1; min-width: 120px; accent-color: #6cabdd; }
.branch { margin: 12px 0; background: #6cabdd14; border: 1px solid #6cabdd44; border-radius: 12px; padding: 12px; }
.board-wrap{position:relative}.board-wrap .pitch{width:100%}
.draw-layer.top{z-index:5}.draw-capture{position:absolute;inset:0;z-index:6;touch-action:none}
.live-readout{background:#6cabdd14;border:1px solid #6cabdd44;border-radius:12px;padding:12px;margin:10px 0;display:grid;gap:8px}
.layer{display:flex;justify-content:space-between;align-items:center;padding:8px 0}
.preset-list{display:grid;gap:6px}.preset-list button{text-align:left;padding:10px 12px;border-radius:10px;border:1px solid #6cabdd44;background:#6cabdd14;color:inherit;cursor:pointer}
.preset-list button[aria-pressed=true]{background:#6cabdd33;border-color:#6cabdd}
.width{display:flex;align-items:center;gap:12px;margin:12px 0}.width input{flex:1;accent-color:#6cabdd}
</style>
