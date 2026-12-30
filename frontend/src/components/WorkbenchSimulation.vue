<script setup lang="ts">
// 工作台模拟沿用已有引擎，编辑文档由父级管理。
import {computed,onBeforeUnmount,ref,shallowRef,toRef} from 'vue'
import {aggregateAttrs,attrsFromCa,buildHomeTactics,effectiveParams,phasePosition,SIX_PHASES,type PhaseParams,type MatchContextState,type SquadPlayer} from '../domain/matchContext'
import {slots} from '../domain/tactics'
import {contextActions} from '../stores/matchContext'
import {encodeShare,shareHash,sharePayload} from '../domain/share'
type Rival={name_en:string;number:number|null;position:string;ca?:number|null}
const props=defineProps<{ctx:MatchContextState;awayEleven:Rival[]}>()
const ctx=props.ctx,awayEleven=toRef(props,'awayEleven')
const store=contextActions(toRef(props,'ctx'))
const posOf=(p:SquadPlayer,i:number)=>phasePosition(ctx,ctx.activePhase,p,i)
import { RouterLink } from 'vue-router'
import { ballTrail, connectedPlay, defaultTactics, liveState, playStart, replayBall, replayTimeline, resumeAfter, simulateMatch, verticalPos, type MatchReport } from '../domain/simulation'
const paramSliders: { key: keyof PhaseParams; label: string }[] = [
  { key: 'pressing', label: '压迫强度' }, { key: 'tempo', label: '比赛节奏' },
  { key: 'width', label: '宽度' }, { key: 'lineHeight', label: '防线高度' },
]
const activeParams = computed(() => effectiveParams(ctx, ctx.activePhase))
// 模拟步（阶段3）：竖版球场自动播放关键回合、进球回放、暂停分支、分享/海报
const report = shallowRef<MatchReport | null>(null)
const cursor = ref(0); const playing = ref(false); const speed = ref(1)
const branchNote = ref(''); const shareNote = ref('')
let frame = 0
let elapsed = 0
let replayEnd = -1
const fraction = ref(0)
const replay = computed(() => report.value ? replayTimeline(report.value) : [])
const current = computed(() => replay.value[Math.min(cursor.value, Math.max(0, replay.value.length - 1))] ?? null)
const live = computed(() => liveState(replay.value, cursor.value))
// 回放只保留关键镜头，阶段使用率必须按全场所有决策统计。
const matchPhase = computed(()=>{
  const e=current.value
  return e ? SIX_PHASES.find(p=>p.key===(e.team===0?e.attPhase:e.defPhase))?.label : ''
})
const phaseUsage = computed(()=>{
  const events=report.value?.timeline.filter(e=>e.action!=='SUB')??[]
  return SIX_PHASES.map(({key,label})=>{
    const count=events.filter(e=>(e.team===0?e.attPhase:e.defPhase)===key).length
    return {label,key,count,ratio:count/Math.max(1,events.length)}
  })
})
const next = computed(() => replay.value[cursor.value + 1])
const continuous = computed(() => connectedPlay(current.value, next.value))
const nextGoal = computed(() => replay.value.findIndex((e,i) => i > cursor.value && e.isGoal))
const replayGoal = computed(() => current.value?.isGoal ? cursor.value :
  nextGoal.value >= 0 ? nextGoal.value : replay.value.map(e=>e.isGoal).lastIndexOf(true))
const trail = computed(() => current.value?.isGoal ? ballTrail(replay.value, cursor.value)
  .map(pt => { const v = verticalPos(pt.x, pt.y); return `${v.left},${v.top}` }).join(' ') : '')
const lerp = (a:number,b:number,t:number) => a+(b-a)*t
function position(x:number,y:number) {
  const v = verticalPos(x,y)
  return { left: v.left + '%', top: v.top + '%' }
}
const onField = computed(() => ctx.homeSquad.map(p => {
  const event = current.value
  const plan = ctx.subPlans.find(s=>s.outId===p.id && event &&
    (event.minute>s.minute || (event.minute===s.minute && event.second>=1)))
  return plan ? ctx.homeBench.find(b=>b.id===plan.inId) ?? p : p
}))
const agentDots = computed(() => (current.value?.agents ?? []).map((a, i) => {
  const idx = i % 11
  const homeP = onField.value[idx]; const awayP = awayEleven.value[idx]
  const b = continuous.value ? next.value?.agents[i] : undefined
  const t = fraction.value
  return { key: i, team: a.team, role: a.role, style: b ? position(lerp(a.x,b.x,t),lerp(a.y,b.y,t)) : position(a.x,a.y),
    photo: a.team === 0 ? homeP?.photo : '',
    number: a.team === 0 ? homeP?.number : awayP?.number,
    label: a.team === 0 ? (homeP?.name ?? a.role) : (awayP?.name_en ?? a.role) }
}))
const ballStyle = computed(() => {
  const e = current.value
  if (!e) return position(52.5,34)
  const a = replayBall(e)
  const dest = next.value
  if (!continuous.value || !dest) return position(a.x,a.y)
  const b = replayBall(dest)
  const t = fraction.value
  if (dest.action === 'SHOT') {
    const gather = Math.min(1,t/.42)
    const strike = Math.max(0,(t-.42)/.58)
    return position(lerp(lerp(a.x,dest.ballX,gather),b.x,strike),lerp(lerp(a.y,dest.ballY,gather),b.y,strike))
  }
  return position(lerp(a.x,b.x,t),lerp(a.y,b.y,t))
})
function awayTactics() {
  const away = { ...defaultTactics(ctx.awayName), formation: ctx.awayFormation, playerNames:awayEleven.value.map(p=>p.name_en) }
  const positions=slots(ctx.awayFormation).map(p=>({role:p.role,x:(100-p.y)*1.05,y:p.x*.68}))
  away.phaseTactics=Object.fromEntries(SIX_PHASES.map(({key})=>[key,{
    positions,pressing:away.pressingIntensity,tempo:away.tempo,width:away.widthPreference,lineHeight:.5
  }]))
  if (awayEleven.value.length) {
    const agg = aggregateAttrs(awayEleven.value.map(p=>({attrs:attrsFromCa(p.ca,p.position)})))
    away.attackRating = agg.attack; away.defenseRating = agg.defense
    away.finishing = agg.finishing; away.keeperRating = agg.keeper
  }
  return away
}
function stopPlay() { playing.value = false; cancelAnimationFrame(frame) }
function seek(index:number) {
  stopPlay()
  cursor.value = index
  elapsed = fraction.value = 0
  replayEnd = -1
}
function play() {
  if (!replay.value.length) return
  if (cursor.value >= replay.value.length - 1) seek(0)
  stopPlay(); playing.value = true
  let last = performance.now()
  function animate(now:number) {
    elapsed += Math.min(100,Math.max(0,now-last))*speed.value
    last = now
    const duration = current.value?.isGoal ? 2100 : continuous.value ? 960 : 800
    if (elapsed >= duration) {
      elapsed -= duration
      cursor.value++
      if (cursor.value === replayEnd || !next.value) { seek(cursor.value); return }
    }
    fraction.value = continuous.value ? Math.max(0,(elapsed-120)/840) : 0
    frame = requestAnimationFrame(animate)
  }
  frame = requestAnimationFrame(animate)
}
function goalReplay() {
  const end = replayGoal.value
  if (end < 0) return
  const start = playStart(replay.value,end)
  seek(start)
  if (start === end) return
  replayEnd = end
  play()
}
function runSim() {
  stopPlay(); branchNote.value = ''
  report.value = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), awayTactics(), ctx.seed >>> 0)
  ctx.timeline = report.value.timeline
  seek(0); play()
}
/** 暂停改参数分支：从当前分钟继承比分/xG/射门续跑剩余时间，拼接时间线。 */
function branchSim() {
  const e = current.value; if (!report.value || !e) return
  stopPlay()
  const before = report.value.timeline.slice(0,report.value.timeline.indexOf(e)+1)
  const st = resumeAfter(before)
  if (st.fromMinute>90) { branchNote.value='比赛已结束'; return }
  const seed = (ctx.seed ^ (e.minute * 2654435761)) >>> 0
  const rest = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), awayTactics(), seed,st)
  report.value = { ...rest, timeline: [...before, ...rest.timeline] }
  ctx.timeline = report.value.timeline
  branchNote.value = `已从 ${e.minute}' 分支：继承比分 ${st.score[0]}-${st.score[1]}，新参数续跑剩余时间（分支种子 ${seed}）`
  const first = replay.value.findIndex(x => x.minute>e.minute || (x.minute===e.minute && x.second>e.second))
  seek(first<0 ? Math.max(0,replay.value.length-1) : first)
  if (first>=0 && next.value) play()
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
      <div class="sim-settings">
      <p class="note">{{ctx.boardUi?.planName||'当前六阶段方案'}} · 战术模拟，非真实赛果或预测</p>
      <div v-if="!report" class="usage">
        <div v-for="ph in SIX_PHASES" :key="ph.key">
          <strong>{{ph.label}}</strong>
          <small>节奏 {{Math.round(effectiveParams(ctx,ph.key).tempo*100)}} · 压迫 {{Math.round(effectiveParams(ctx,ph.key).pressing*100)}}</small>
        </div>
      </div>
      <div class="row">
        <label>种子 <input type="number" :value="ctx.seed" class="seed" @change="ctx.seed=Number(($event.target as HTMLInputElement).value)>>>0" /></label>
        <button class="primary" @click="runSim">开始模拟</button>
        <button class="toggle" @click="copyShare">复制分享链接</button>
        <button class="toggle" @click="poster">生成分享海报</button>
        <RouterLink class="link" to="/simulate">蒙特卡洛概率</RouterLink>
      </div>
      <p v-if="shareNote" class="note">{{ shareNote }}</p>
      </div>
      <template v-if="report">
        <div class="sim-stage">
        <div class="scoreboard" :class="{scoring:current?.isGoal}">
          <span class="sb-team">曼城</span>
          <strong class="sb-score">{{ live.score[0] }} - {{ live.score[1] }}</strong>
          <span class="sb-team">{{ ctx.awayName }}</span>
          <span class="sb-meta">模拟 · {{ current ? current.minute + "'" : '全场' }} · <b>{{matchPhase}}</b> · xG {{ live.xg[0].toFixed(2) }} - {{ live.xg[1].toFixed(2) }}</span>
        </div>
        <div class="pitch sim-pitch" :class="{ scoring: current?.isGoal }">
          <div class="field-markings" aria-hidden="true">
            <div class="half-line"></div><div class="center-circle"></div><div class="center-dot"></div>
            <div class="penalty top"><i></i><b></b></div><div class="penalty bottom"><i></i><b></b></div>
            <div class="goal top" :class="{hit:current?.isGoal && current.team===0}"></div>
            <div class="goal bottom" :class="{hit:current?.isGoal && current.team===1}"></div>
          </div>
          <div class="play-area">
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
          </div>
        </div>
        <p class="subtitle" aria-live="polite">
          <span v-if="current?.isGoal" class="goal-banner">进球！</span>
          {{ current?.description ?? '本场没有射门' }}
        </p>
        <div class="row play-controls">
          <input type="range" min="0" :max="Math.max(0, replay.length - 1)" :value="cursor" @input="seek(Number(($event.target as HTMLInputElement).value))" aria-label="回放进度" class="progress" />
          <button class="primary" :disabled="!current" @click="playing ? stopPlay() : play()">{{ playing ? '暂停' : '播放' }}</button>
          <button class="toggle" :disabled="nextGoal < 0" @click="seek(nextGoal)">跳到下一进球</button>
          <button class="toggle" :disabled="replayGoal < 0" @click="goalReplay">进球回放</button>
          <select v-model.number="speed" aria-label="回放倍速">
            <option v-for="v in [0.5, 1, 2, 4]" :key="v" :value="v">{{v}}x</option>
          </select>
        </div>
        </div>
        <details class="branch">
          <summary @click="stopPlay">暂停改参数 · 分支模拟剩余时间</summary>
          <select v-if="ctx.paramMode==='phase'" v-model="ctx.activePhase" aria-label="分支调整阶段">
            <option v-for="p in SIX_PHASES" :key="p.key" :value="p.key">{{p.label}}</option>
          </select>
          <strong v-else>全部阶段</strong>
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
          <h3>曼城 · 全场阶段占比</h3>
          <div class="usage">
            <div v-for="p in phaseUsage" :key="p.key" :title="`${p.count} 次决策`">
              <strong>{{p.label}} {{(p.ratio*100).toFixed(1)}}%</strong>
              <progress :value="p.ratio" max="1" :aria-label="p.label"/>
            </div>
          </div>
          <ol class="events">
            <li v-for="(e, i) in report.timeline.filter(e => e.isGoal || e.action === 'SUB')" :key="i">{{ e.minute }}' {{ e.description }}</li>
          </ol>
        </div>
      </template>
</template>
<style scoped>
.sim-stage { order:-1; display:grid; justify-items:center; gap:6px; margin-bottom:14px }
.sim-settings { overflow-wrap:anywhere }
.usage{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:14px;margin:16px 0}
.usage>div{display:grid;gap:6px}
.usage progress{accent-color:var(--sky);width:100%;height:6px}
.sb-meta b{color:var(--sky)}
.note { opacity: .8; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 10px 0; }
.row select, .row input { padding: 8px; border-radius: 8px; }
.min { width: 64px; } .seed { width: 130px; }
.primary { background: #6cabdd; color: #04121f; font-weight: 700; border: none; border-radius: 10px; padding: 10px 16px; cursor: pointer; }
.link { color: #6cabdd; }
.sim-pitch { aspect-ratio:68/105; height:auto; width:min(100%,max(250px,calc((100dvh - 318px)*68/105)));
  container-type:inline-size; border:1px solid #a5e7c455; }
.play-area { position:absolute; inset:3% 3.5% }
.sim-pitch .center-circle { width:27% }
.field-markings .hit { background:#ffdc5d; box-shadow:0 0 14px #ffcb37 }
.num { position: absolute; right: -6px; bottom: -4px; background: #04121f; color: #6cabdd; border-radius: 999px;
  font-size: 11px; padding: 1px 6px; border: 1px solid #6cabdd; }
.toggle { padding: 8px 14px; border-radius: 999px; border: 1px solid #6cabdd55; background: #6cabdd14; color: inherit; cursor: pointer; }
.sliders { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 20px; margin: 8px 0; }
.sliders label { display: flex; flex-direction: column; gap: 4px; }
.sliders input[type=range] { accent-color: #6cabdd; width: 100%; }
.events { max-height: 240px; overflow: auto; padding-left: 22px; }
.scoreboard { display:grid; width:min(100%,550px); grid-template-columns:1fr 92px 1fr; align-items:center;
  text-align:center; line-height:1.15; font-variant-numeric:tabular-nums; }
.sb-score { font-size:25px } .sb-team { font-weight:800; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.sb-team:first-child { color:#88d2ff;text-align:right } .sb-team:nth-child(3) { color:#ffaaa7;text-align:left }
.sb-meta { grid-column:1/-1; color:var(--muted); font-size:12px }
.scoring .sb-score {color:#ffdc5d}
.sim-pitch.scoring { border-color:#ffdc5d; box-shadow:0 0 18px #ffcb3729; }
.agent { position: absolute; width:clamp(18px,6.9cqw,37px); aspect-ratio:1; border-radius: 50%; transform: translate(-50%, -50%);
  display: grid; place-items: center; font-weight: 800; font-size: 11px; color: #04121f;
  border: 1.5px solid #fff; box-shadow:0 2px 5px #04181d66; z-index: 2; }
.agent img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
.home-agent { background: #6cabdd; } .away-agent { background: #f87171; color: #fff; }
.agent .num { right: -4px; bottom: -3px; padding:0 3px; font-size:10px; line-height:13px }
.sim-ball { position: absolute; width: 13px; height: 13px; border-radius: 50%; background: #fff; border: 2px solid #111;
  transform: translate(-50%, -50%); box-shadow:0 0 0 2px #fff7; z-index: 3; }
.trail-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
.goal-banner { font-weight:900; color:#ffdc5d }
@media(prefers-reduced-motion:no-preference) {
  .field-markings .hit { animation:goal-flash .6s ease-out }
  @keyframes goal-flash { from { box-shadow:0 0 27px 8px #ffdc5d } }
}
.sim-stage .subtitle { margin:0; text-align:center; min-height:34px; line-height:17px; color:#e5f2ff; text-wrap:balance }
.play-controls { width:min(100%,490px); display:grid; grid-template-columns:auto 1fr 1fr auto; gap:4px; margin:0; }
.play-controls :is(button,select) { padding:0 7px; min-height:36px; font-size:12px; border-radius:7px; white-space:nowrap }
.play-controls .progress { grid-column:1/-1; width:100%; height:20px; margin:0; padding:0; accent-color:#6cabdd; }
.play-controls button:disabled { opacity:.5;cursor:default }
.branch { margin: 12px 0; background: #6cabdd14; border: 1px solid #6cabdd44; border-radius: 12px; padding: 12px; }
</style>
