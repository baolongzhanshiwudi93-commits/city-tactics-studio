<script setup lang="ts">
// 模拟比赛：参数滑杆 + 种子 + 结果面板 + 事件列表 + 球场回放动画。
// 本站模拟推演，非真实预测；球员属性无数据时用中性值 0.5。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { getJson } from '../api'
import { useMatchContext } from '../stores/matchContext'
import { SIX_PHASES, attrsFromCa, buildHomeTactics, debugSnapshot, type PlayerAttrs } from '../domain/matchContext'
const mcStore = useMatchContext()
mcStore.reload()
const ctx = mcStore.ctx
const editPlayerId = ref(ctx.homeSquad[10].id)
const editPlayer = computed(() => ctx.homeSquad.find(p => p.id === editPlayerId.value) ?? ctx.homeSquad[0])
const attrLabels: { key: keyof PlayerAttrs; label: string }[] = [
  { key: 'pace', label: '速度' }, { key: 'pass', label: '传球' }, { key: 'shoot', label: '射门' },
  { key: 'defend', label: '防守' }, { key: 'stamina', label: '体能' }, { key: 'form', label: '状态' },
]
import { simulateMatch, defaultTactics, monteCarloChunked, keyEvents, replayTimeline, type MatchEvent, type MatchReport, type MonteCarloResult, type TeamTactics } from '../domain/simulation'

const home = reactive<TeamTactics>(defaultTactics('曼城'))
const away = reactive<TeamTactics>({ ...defaultTactics('对手'), pressingIntensity: 0.55, tempo: 0.5, widthPreference: 0.5, buildupRisk: 0.45 })
const seed = computed({ get: () => ctx.seed, set: v => { ctx.seed = v } })
const report = ref<MatchReport | null>(null)
const cursor = ref(0)
const playing = ref(false)
const speed = ref(1)
let timer: number | undefined
const mc = ref<MonteCarloResult | null>(null)
const mcRuns = ref(200)
const mcProgress = ref(0)
const mcRunning = ref(false)
const fmNote = ref('球员属性：中性值（未取到 FM 数据）')
interface OppPlayer { id: string; name_en: string; number: number | null; position: string; position_name: string; ca?: number | null }
interface OppTeam { id: string; name_en: string; short: string; abbr: string; players: OppPlayer[]; ca_matched?: number; ca_total?: number }
const oppTeams = ref<OppTeam[]>([])
const oppId = ref('')
const oppNote = ref('对手阵容加载中（ESPN 英超现役名单）…')
const ZH: Record<string,string> = { Arsenal:'阿森纳', Chelsea:'切尔西', Liverpool:'利物浦', 'Manchester United':'曼联', Tottenham:'热刺', 'Tottenham Hotspur':'热刺', Newcastle:'纽卡斯尔', 'Newcastle United':'纽卡斯尔', 'Aston Villa':'阿斯顿维拉', Everton:'埃弗顿', 'West Ham':'西汉姆联', 'West Ham United':'西汉姆联', Brighton:'布莱顿', 'Brighton & Hove Albion':'布莱顿', 'Wolverhampton Wanderers':'狼队', 'Nottingham Forest':'诺丁汉森林', Fulham:'富勒姆', 'Crystal Palace':'水晶宫', Brentford:'布伦特福德', Bournemouth:'伯恩茅斯', Leeds:'利兹联', 'Leeds United':'利兹联', Sunderland:'桑德兰', Burnley:'伯恩利' }
const oppTeam = computed(() => oppTeams.value.find(t => t.id === oppId.value) ?? null)
const oppCard = ref<OppPlayer | null>(null)
const oppCardAttrs = computed(() => oppCard.value ? attrsFromCa(oppCard.value.ca, oppCard.value.position) : null)
const initials = (name: string) => name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()
const caRating = (cas: number[]) => cas.length ? Math.min(1, Math.max(0, (cas.reduce((a, b) => a + b, 0) / cas.length - 100) / 80)) : 0.5
function pickOpponent() {
  const t = oppTeam.value
  if (!t) return
  away.name = ZH[t.name_en] ?? t.name_en; ctx.awayTeamId = t.id; ctx.awayName = away.name
  // 对手属性与曼城同源：FM CA 映射；无 CA 球员不计入，中性值 0.5 标注
  const cas = t.players.map(pl => pl.ca).filter((c): c is number => !!c).sort((a, b) => b - a)
  const gk = t.players.filter(pl => pl.position === 'GK' && pl.ca).map(pl => pl.ca as number)
  const fw = t.players.filter(pl => pl.position === 'FW' && pl.ca).map(pl => pl.ca as number)
  away.attackRating = caRating(cas.slice(0, 18)); away.defenseRating = caRating(cas.slice(0, 18))
  away.keeperRating = caRating(gk.slice(0, 1)); away.finishing = caRating(fw.slice(0, 5))
  oppNote.value = cas.length
    ? `对手为英超现役真实球员（ESPN 名单），属性来源 FM CA（已匹配 ${t.ca_matched ?? cas.length}/${t.ca_total ?? t.players.length} 人，未匹配者中性值）；云端每周自动更新`
    : '对手为英超现役真实球员（ESPN 名单）；FM CA 尚未同步，属性暂中性值，云端每周自动更新'
}
onMounted(async () => {
  try {
    const profiles = await getJson<{ ratings?: { data: Record<string, { ca: number }> } }>('players/profiles/')
    const cas = Object.values(profiles.ratings?.data ?? {}).map(v => v.ca).filter(v => v > 0).sort((a, b) => b - a).slice(0, 18)
    if (cas.length && ctx.homeSquad.every(p=>p.id.startsWith('home-'))) {
      mcStore.applyFmDefaults(cas)
      fmNote.value = `我方与对手球员属性来源均为 FM CA 映射（1-20），曼城可在下方修改，改后立即生效且自动保存`
    }
  } catch { /* 保持中性值并已标注 */ }
  try {
    const data = await getJson<{ teams: OppTeam[]; checked_at: string | null; note?: string }>('squad/opponents/')
    oppTeams.value = data.teams ?? []
    if (oppTeams.value.length) {
      const target=oppTeams.value.find(t=>t.id===ctx.awayTeamId)
      if(target||ctx.awayName==='对手'){
        oppId.value = (target??oppTeams.value[0]).id; pickOpponent()
      }else away.name=ctx.awayName
      /* pickOpponent 已设置含 FM CA 覆盖率的说明 */
    } else oppNote.value = data.note ?? '对手阵容尚未同步，暂用模板对手'
  } catch { oppNote.value = '对手阵容接口暂不可用，暂用模板对手' }
})
async function runMonteCarlo() {
  mcRunning.value = true; mcProgress.value = 0
  mc.value = await monteCarloChunked(buildHomeTactics(ctx, { ...home }), { ...away }, mcRuns.value, seed.value >>> 0, d => { mcProgress.value = d })
  mcRunning.value = false
}

const sliders: { key: 'pressingIntensity' | 'tempo' | 'widthPreference' | 'buildupRisk'; label: string }[] = [
  { key: 'pressingIntensity', label: '压迫强度' },
  { key: 'tempo', label: '比赛节奏' },
  { key: 'widthPreference', label: '宽度偏好' },
  { key: 'buildupRisk', label: '出球风险' },
]
function randomSeed() { seed.value = Math.floor(Math.random() * 1_000_000_000) }
function run() {
  stop()
  const homeInput = buildHomeTactics(ctx, { ...home })
  ctx.lastRunDebug = debugSnapshot(ctx, homeInput)
  report.value = simulateMatch(homeInput, { ...away }, seed.value >>> 0)
  ctx.timeline = report.value.timeline
  showAllEvents.value = false
  cursor.value = 0
}
const replay = computed<MatchEvent[]>(() => report.value ? replayTimeline(report.value) : [])
const keys = computed<MatchEvent[]>(() => report.value ? keyEvents(report.value) : [])
const showAllEvents = ref(false)
const listedEvents = computed(() => showAllEvents.value ? (report.value?.timeline ?? []) : keys.value)
const current = computed(() => replay.value[Math.min(cursor.value, Math.max(0, replay.value.length - 1))] ?? null)
function jumpToEvent(e: MatchEvent) { const i = replay.value.indexOf(e); if (i >= 0) cursor.value = i }
function skipToGoal() {
  const i = replay.value.findIndex((e, idx) => idx > cursor.value && e.isGoal)
  if (i >= 0) cursor.value = i; else stop()
}
const progress = computed(() => replay.value.length ? Math.round(((cursor.value + 1) / replay.value.length) * 100) : 0)
// 球与 22 名球员真实坐标（105x68 米）映射到球场百分比
const ballPos = computed(() => {
  const e = current.value
  if (!e) return { left: '50%', top: '50%' }
  return { left: `${(e.ballX / 105) * 100}%`, top: `${(e.ballY / 68) * 100}%` }
})
const dots = computed(() => (current.value?.agents ?? []).map((a, i) => ({
  key: i, team: a.team, role: a.role,
  style: { left: `${(a.x / 105) * 100}%`, top: `${(a.y / 68) * 100}%` },
})))
function stop() { playing.value = false; if (timer) { clearInterval(timer); timer = undefined } }
function togglePlay() {
  if (!report.value) return
  if (playing.value) { stop(); return }
  if (cursor.value >= replay.value.length - 1) cursor.value = 0
  playing.value = true
  timer = window.setInterval(() => {
    if (!report.value || cursor.value >= replay.value.length - 1) { stop(); return }
    cursor.value++
  }, 1000 / speed.value)
}
function setSpeed(v: number) { speed.value = v; if (playing.value) { stop(); togglePlay() } }
onBeforeUnmount(stop)
</script>

<template>
  <main class="sim">
    <h1>模拟比赛</h1>
    <p class="note">本站模拟推演，非真实预测。Agent 级引擎：22 名球员真实坐标、战术目标位置与意图决策，几何 xG（射门距离+角度），种子确定性：同种子、同参数，结果完全一致。{{ fmNote }}。</p>
    <section class="opp-picker">
      <label>选择英超对手
        <select v-model="oppId" @change="pickOpponent" :disabled="!oppTeams.length">
          <option v-if="!oppTeams.length" value="">模板对手（阵容同步中）</option>
          <option v-for="t in oppTeams" :key="t.id" :value="t.id">{{ ZH[t.name_en] ?? t.name_en }}（{{ t.name_en }}）</option>
        </select>
      </label>
      <span class="note">{{ oppNote }}</span>
      <details v-if="oppTeam" class="roster">
        <summary>{{ away.name }}现役名单（{{ oppTeam.players.length }} 人，ESPN 名单 · FM CA）</summary>
        <ul>
          <li v-for="pl in oppTeam.players" :key="pl.id || pl.name_en">
            <button class="roster-btn" @click="oppCard = pl">
              <span class="num">{{ pl.number ?? '—' }}</span> {{ pl.name_en }} <span class="pos">{{ pl.position }}</span> <span class="pos">{{ pl.ca ? 'CA ' + pl.ca : 'CA —' }}</span>
            </button>
          </li>
        </ul>
      </details>
      <article v-if="oppCard && oppCardAttrs" class="opp-card">
        <div class="opp-avatar">{{ initials(oppCard.name_en) }}</div>
        <div>
          <strong>{{ oppCard.number ?? '—' }}号 {{ oppCard.name_en }}</strong>
          <div class="note">{{ away.name }} · {{ oppCard.position_name || oppCard.position }} · FM CA {{ oppCard.ca ?? '未匹配（中性值）' }}</div>
          <div class="attr-grid">
            <span v-for="a in attrLabels" :key="a.key">{{ a.label }} <b>{{ oppCardAttrs[a.key] }}</b></span>
          </div>
          <div class="note">属性来源 FM CA 映射（与我方同款）</div>
        </div>
        <button @click="oppCard = null">关闭</button>
      </article>
    </section>
    <section class="ctx-panel">
      <div class="phase-row">
        <strong>六阶段倾向</strong>
        <button v-for="ph in SIX_PHASES" :key="ph.key" :class="{ on: ctx.activePhase === ph.key }"
          @click="mcStore.setPhase(ph.key)">{{ ph.label }}</button>
        <span class="note">整套六阶段方案 · 战术工作台</span>
      </div>
      <details class="attr-editor">
        <summary>曼城球员自定义属性（1-20，改后立即生效并保存）</summary>
        <label>球员
          <select v-model="editPlayerId">
            <option v-for="pl in ctx.homeSquad" :key="pl.id" :value="pl.id">{{ pl.role }} {{ pl.name }}</option>
          </select>
        </label>
        <label v-for="a in attrLabels" :key="a.key" class="slider">
          <span>{{ a.label }} {{ editPlayer.attrs[a.key] }}</span>
          <input type="range" min="1" max="20" :value="editPlayer.attrs[a.key]"
            @input="mcStore.setAttr(editPlayer.id, a.key, Number(($event.target as HTMLInputElement).value))" />
        </label>
      </details>
      <p v-if="ctx.lastRunDebug" class="debug">{{ ctx.lastRunDebug }}</p>
    </section>
    <section class="panels">
      <fieldset v-for="team in [home, away]" :key="team.name">
        <legend><input v-model="team.name" aria-label="队名" /></legend>
        <label v-for="s in sliders" :key="s.key" class="slider">
          <span>{{ s.label }} {{ Math.round(team[s.key] * 100) }}</span>
          <input type="range" min="0" max="100" :value="team[s.key] * 100" @input="team[s.key] = Number(($event.target as HTMLInputElement).value) / 100" />
        </label>
        <label class="check"><input type="checkbox" v-model="team.invertedFullbacks" /> 内收边后卫</label>
      </fieldset>
    </section>
    <section class="controls">
      <label>种子 <input type="number" v-model.number="seed" /></label>
      <button @click="randomSeed">随机种子</button>
      <button class="primary" @click="run">运行模拟</button>
      <label>蒙特卡洛
        <select v-model.number="mcRuns"><option :value="200">200 次</option><option :value="1000">1000 次</option></select>
      </label>
      <button :disabled="mcRunning" @click="runMonteCarlo">{{ mcRunning ? `模拟中 ${mcProgress}/${mcRuns}` : '跑蒙特卡洛概率' }}</button>
    </section>
    <section v-if="mc" class="result mc">
      <h2>蒙特卡洛 {{ mc.runs }} 次（Dixon-Coles 低比分修正）</h2>
      <p>{{ home.name }}胜 {{ Math.round(mc.homeWin * 100) }}% · 平 {{ Math.round(mc.draw * 100) }}% · {{ away.name }}胜 {{ Math.round(mc.awayWin * 100) }}%</p>
      <div class="mc-bar"><span class="hw" :style="{ width: mc.homeWin * 100 + '%' }"></span><span class="dr" :style="{ width: mc.draw * 100 + '%' }"></span><span class="aw" :style="{ width: mc.awayWin * 100 + '%' }"></span></div>
      <p>场均进球 {{ mc.avgHomeGoals.toFixed(2) }} - {{ mc.avgAwayGoals.toFixed(2) }} · 场均 xG {{ mc.avgHomeXG.toFixed(2) }} - {{ mc.avgAwayXG.toFixed(2) }}</p>
      <p>常见比分：<span v-for="t in mc.topScores" :key="t.score" class="score-chip">{{ t.score }} {{ Math.round(t.probability * 100) }}%</span></p>
    </section>
    <section v-if="report" class="result">
      <h2>{{ home.name }} {{ report.homeScore }} - {{ report.awayScore }} {{ away.name }}</h2>
      <p>xG {{ report.homeXG.toFixed(2) }} - {{ report.awayXG.toFixed(2) }} · 射门 {{ report.homeShots }} - {{ report.awayShots }} · 控球率 {{ report.homePossession }}% - {{ report.awayPossession }}% · 传球成功率 {{ report.homePassAccuracy }}% - {{ report.awayPassAccuracy }}% · 种子 {{ report.seed }}</p>
      <div class="pitch" :class="{ goal: current?.isGoal }">
        <div class="line mid"></div><div class="circle"></div>
        <span v-for="d in dots" :key="d.key" class="dot" :class="d.team === 0 ? 'home-dot' : 'away-dot'" :style="d.style" :title="d.role"></span>
        <span class="ball" :style="ballPos"></span>
        <span v-if="current?.isGoal" class="goal-banner">进球！</span>
      </div>
      <p v-if="current" class="event-now">{{ current.minute }}'{{ String(current.second).padStart(2, '0') }}″ {{ current.description }}</p>
      <div class="replay-controls">
        <button @click="togglePlay">{{ playing ? '暂停' : '播放关键回放' }}</button>
        <button @click="skipToGoal">跳到下一进球</button>
        <span class="note">精简回放 {{ replay.length }} 个镜头，约 {{ Math.round(replay.length / speed) }} 秒</span>
        <button v-for="v in [0.5, 1, 2, 4]" :key="v" :class="{ on: speed === v }" @click="setSpeed(v)">{{ v }}x</button>
        <input type="range" min="0" :max="Math.max(0, replay.length - 1)" v-model.number="cursor" aria-label="回放进度" />
        <span>{{ progress }}%</span>
      </div>
      <div class="events-head">
        <strong>{{ showAllEvents ? '全部事件' : '关键事件' }}（{{ listedEvents.length }}）</strong>
        <button @click="showAllEvents = !showAllEvents">{{ showAllEvents ? '只看关键事件' : `展开全部 ${report.timeline.length} 条` }}</button>
      </div>
      <ol class="events">
        <li v-for="(e, i) in listedEvents" :key="i" :class="{ goal: e.isGoal, active: e === current }" @click="jumpToEvent(e)">
          {{ e.minute }}' {{ e.description }}
        </li>
      </ol>
    </section>
  </main>
</template>

<style scoped>
.sim { max-width: 980px; margin: 0 auto; padding: 16px 16px 96px; }
.note { opacity: .8; }
.panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
fieldset { border: 1px solid var(--border, #334); border-radius: 12px; }
.slider { display: flex; justify-content: space-between; gap: 8px; margin: 8px 0; }
.slider input { flex: 1; }
.controls, .replay-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 14px 0; }
.primary { background: #6cabdd; color: #04121f; font-weight: 700; }
.pitch { position: relative; width:100%; height:auto; aspect-ratio: 16 / 10; background: linear-gradient(90deg, #14532d, #166534); border: 2px solid #ffffff88; border-radius: 10px; overflow: hidden; }
.pitch.goal { box-shadow: 0 0 0 4px #facc15; }
.line.mid { position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; background: #ffffff66; }
.circle { position: absolute; left: 50%; top: 50%; width: 22%; aspect-ratio: 1; transform: translate(-50%, -50%); border: 2px solid #ffffff66; border-radius: 50%; }
.dot { position: absolute; width: 14px; height: 14px; border-radius: 50%; transform: translate(-50%, -50%); transition: left .35s, top .35s; }
.home-dot { background: #6cabdd; border: 2px solid #fff; }
.away-dot { background: #f87171; border: 2px solid #fff; }
.ball { position: absolute; width: 12px; height: 12px; border-radius: 50%; background: #fff; border: 2px solid #111; transform: translate(-50%, -50%); transition: left .35s, top .35s; z-index: 2; }
.goal-banner { position: absolute; inset: auto 0 8px; text-align: center; font-size: 28px; font-weight: 800; color: #facc15; text-shadow: 0 2px 8px #000; }
.events { max-height: 240px; overflow: auto; margin: 6px 0; padding-left: 22px; }
.events-head { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; }
.ctx-panel { margin: 12px 0; display: grid; gap: 8px; }
.phase-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.attr-editor .slider { max-width: 420px; }
.debug { font-size: 13px; opacity: .85; background: #6cabdd22; padding: 6px 10px; border-radius: 8px; }
.opp-picker { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 12px 0; }
.roster { flex-basis: 100%; }
.roster ul { max-height: 220px; overflow: auto; columns: 2; margin: 8px 0; padding-left: 18px; }
.roster .num { display: inline-block; min-width: 26px; color: #6cabdd; font-weight: 700; }
.roster .pos { opacity: .7; font-size: 12px; }
.events li { cursor: pointer; padding: 3px 6px; }
.events li.active { background: #6cabdd33; }
.events li.goal { color: #facc15; font-weight: 700; }
button.on { outline: 2px solid #6cabdd; }
.mc-bar { display: flex; height: 14px; border-radius: 7px; overflow: hidden; }
.mc-bar .hw { background: #6cabdd; } .mc-bar .dr { background: #94a3b8; } .mc-bar .aw { background: #f87171; }
.score-chip { margin-right: 8px; padding: 2px 8px; border: 1px solid var(--border, #334); border-radius: 999px; }
</style>

<style scoped>
.roster-btn { background: none; border: none; color: inherit; cursor: pointer; padding: 2px 0; text-align: left; }
.opp-card { display: flex; gap: 14px; align-items: flex-start; background: #6cabdd22; border: 1px solid #6cabdd55; border-radius: 12px; padding: 14px; margin-top: 10px; }
.opp-avatar { width: 56px; height: 56px; border-radius: 50%; background: #6cabdd; color: #04121f; display: grid; place-items: center; font-weight: 800; font-size: 20px; flex: none; }
.attr-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 14px; margin: 8px 0; }
</style>
