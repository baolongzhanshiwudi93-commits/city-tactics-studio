<script setup lang="ts">
// 工作台模拟沿用已有引擎，编辑文档由父级管理。
import {computed,onBeforeUnmount,ref,toRef} from 'vue'
import {buildHomeTactics,effectiveParams,phasePosition,SIX_PHASES,type PhaseParams,type MatchContextState,type SquadPlayer} from '../domain/matchContext'
import {slots} from '../domain/tactics'
import {contextActions} from '../stores/matchContext'
import {encodeShare,shareHash,sharePayload} from '../domain/share'
type Rival={name_en:string;number:number|null;ca?:number|null}
const props=defineProps<{ctx:MatchContextState;awayEleven:Rival[];oppTeam:{players:Rival[]}|null}>()
const ctx=props.ctx,awayEleven=toRef(props,'awayEleven'),oppTeam=toRef(props,'oppTeam')
const store=contextActions(toRef(props,'ctx'))
const posOf=(p:SquadPlayer,i:number)=>phasePosition(ctx,ctx.activePhase,p,i)
import { RouterLink } from 'vue-router'
import { ballTrail, defaultTactics, liveState, replayTimeline, simulateMatch, verticalPos, type MatchReport } from '../domain/simulation'
const paramSliders: { key: keyof PhaseParams; label: string }[] = [
  { key: 'pressing', label: '压迫强度' }, { key: 'tempo', label: '比赛节奏' },
  { key: 'width', label: '宽度' }, { key: 'lineHeight', label: '防线高度' },
]
const activeParams = computed(() => effectiveParams(ctx, ctx.activePhase))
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
const agentDots = computed(() => (current.value?.agents ?? []).map((a, i) => {
  const idx = i % 11
  const homeP = ctx.homeSquad[idx]; const awayP = awayEleven.value[idx]
  const v = verticalPos(a.x, a.y)
  return { key: i, team: a.team, role: a.role, style: { left: v.left + '%', top: v.top + '%' },
    photo: a.team === 0 ? homeP?.photo : '',
    number: a.team === 0 ? homeP?.number : awayP?.number,
    label: a.team === 0 ? (homeP?.name ?? a.role) : (awayP?.name_en ?? a.role) }
}))
const ballStyle = computed(() => { const e = current.value; if (!e) return { left: '50%', top: '50%' }
  const v = verticalPos(e.ballX, e.ballY); return { left: v.left + '%', top: v.top + '%' } })
function awayTactics() {
  const away = { ...defaultTactics(ctx.awayName), formation: ctx.awayFormation }
  const positions=slots(ctx.awayFormation).map(p=>({role:p.role,x:(100-p.y)*1.05,y:p.x*.68}))
  away.phaseTactics=Object.fromEntries(SIX_PHASES.map(({key})=>[key,{
    positions,pressing:away.pressingIntensity,tempo:away.tempo,width:away.widthPreference,lineHeight:.5
  }]))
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
  if(new Blob([JSON.stringify(sharePayload(ctx))]).size>2_000_000){shareNote.value='分享内容过大，请返回编辑并导出 JSON';return}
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
</script>
<template>
      <p class="note">按当前布阵、六阶段、换人计划与种子模拟（本站模拟推演，非真实预测）。竖版球场自动播放关键回合，约 60-90 秒。</p>
      <div class="row">
        <label>种子 <input type="number" :value="ctx.seed" class="seed" @change="ctx.seed=Number(($event.target as HTMLInputElement).value)>>>0" /></label>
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
                @change="store.setPhaseParam(ctx.activePhase, sl.key, Number(($event.target as HTMLInputElement).value) / 100)" />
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
</template>
<style scoped>
.wb { max-width: 860px; margin: 0 auto; padding: 16px 16px 96px; }
.note { opacity: .8; } .err { color: #f87171; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 10px 0; }
.row select, .row input { padding: 8px; border-radius: 8px; }
.min { width: 64px; } .seed { width: 130px; }
.primary { background: #6cabdd; color: #04121f; font-weight: 700; border: none; border-radius: 10px; padding: 10px 16px; cursor: pointer; }
.link { color: #6cabdd; }
.pitch { position: relative; aspect-ratio: 68 / 105; max-height: 78vh; margin: 12px auto; width: min(100%, calc(78vh * 68 / 105));
  background: repeating-linear-gradient(180deg, #14532d 0 10%, #166534 10% 20%);
  border: 2px solid #ffffff88; border-radius: 14px; overflow: hidden; touch-action: none; }
.line.mid { position: absolute; left: 0; right: 0; top: 50%; height: 2px; background: #ffffff66; }
.circle { position: absolute; left: 50%; top: 50%; width: 34%; aspect-ratio: 1; transform: translate(-50%, -50%); border: 2px solid #ffffff66; border-radius: 50%; }
.box { position: absolute; left: 22%; right: 22%; height: 13%; border: 2px solid #ffffff66; }
.box.top { top: 0; border-top: none; } .box.bottom { bottom: 0; border-bottom: none; }
.num { position: absolute; right: -6px; bottom: -4px; background: #04121f; color: #6cabdd; border-radius: 999px;
  font-size: 11px; padding: 1px 6px; border: 1px solid #6cabdd; }
.toggle { padding: 8px 14px; border-radius: 999px; border: 1px solid #6cabdd55; background: #6cabdd14; color: inherit; cursor: pointer; }
.toggle.on { background: #6cabdd; color: #04121f; font-weight: 700; }
.sliders { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 20px; margin: 8px 0; }
.sliders label { display: flex; flex-direction: column; gap: 4px; }
.sliders input[type=range] { accent-color: #6cabdd; width: 100%; }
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
</style>
