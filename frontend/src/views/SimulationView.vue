<script setup lang="ts">
// 模拟比赛：参数滑杆 + 种子 + 结果面板 + 事件列表 + 球场回放动画。
// 本站模拟推演，非真实预测；球员属性无数据时用中性值 0.5。
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { simulateMatch, defaultTactics, type MatchReport, type TeamTactics } from '../domain/simulation'

const home = reactive<TeamTactics>(defaultTactics('曼城'))
const away = reactive<TeamTactics>({ ...defaultTactics('对手'), pressingIntensity: 0.55, tempo: 0.5, widthPreference: 0.5, buildupRisk: 0.45 })
const seed = ref(20261230)
const report = ref<MatchReport | null>(null)
const cursor = ref(0)
const playing = ref(false)
const speed = ref(1)
let timer: number | undefined

const sliders: { key: 'pressingIntensity' | 'tempo' | 'widthPreference' | 'buildupRisk'; label: string }[] = [
  { key: 'pressingIntensity', label: '压迫强度' },
  { key: 'tempo', label: '比赛节奏' },
  { key: 'widthPreference', label: '宽度偏好' },
  { key: 'buildupRisk', label: '出球风险' },
]
function randomSeed() { seed.value = Math.floor(Math.random() * 1_000_000_000) }
function run() {
  stop()
  report.value = simulateMatch({ ...home }, { ...away }, seed.value >>> 0)
  cursor.value = 0
}
const current = computed(() => report.value?.timeline[Math.min(cursor.value, (report.value?.timeline.length ?? 1) - 1)] ?? null)
const progress = computed(() => report.value ? Math.round(((cursor.value + 1) / report.value.timeline.length) * 100) : 0)
// 球坐标：通道 -> 纵向位置，区域 -> 横向位置（主队向右攻，客队镜像）
const ballPos = computed(() => {
  const e = current.value
  if (!e) return { left: '50%', top: '50%' }
  const thirdX = [18, 50, 82][e.toThird]
  const x = e.team === 0 ? thirdX : 100 - thirdX
  const y = [12, 30, 50, 70, 88][e.toChannel]
  return { left: `${x}%`, top: `${y}%` }
})
// 阶段阵型示意：11 个点随攻防阶段整体前压/回收
const dots = computed(() => {
  const e = current.value
  const shift = !e ? 0 : e.attPhase === 'FINAL_THIRD' ? 14 : e.attPhase === 'BUILD_UP' ? -8 : e.attPhase === 'TRANSITION_ATTACK' ? 8 : 0
  const base = [[6,50],[22,15],[20,38],[20,62],[22,85],[38,30],[36,55],[38,75],[55,20],[58,50],[55,80]]
  return base.map(([x, y], i) => ({
    home: { left: `${Math.min(94, x + (e?.team === 0 ? shift : -shift * 0.4))}%`, top: `${y}%` },
    away: { left: `${Math.max(6, 100 - x - (e?.team === 1 ? shift : -shift * 0.4))}%`, top: `${100 - y}%` },
    key: i,
  }))
})
function stop() { playing.value = false; if (timer) { clearInterval(timer); timer = undefined } }
function togglePlay() {
  if (!report.value) return
  if (playing.value) { stop(); return }
  if (cursor.value >= report.value.timeline.length - 1) cursor.value = 0
  playing.value = true
  timer = window.setInterval(() => {
    if (!report.value || cursor.value >= report.value.timeline.length - 1) { stop(); return }
    cursor.value++
  }, 420 / speed.value)
}
function setSpeed(v: number) { speed.value = v; if (playing.value) { stop(); togglePlay() } }
onBeforeUnmount(stop)
</script>

<template>
  <main class="sim">
    <h1>模拟比赛</h1>
    <p class="note">本站模拟推演，非真实预测。5 通道 × 3 区域状态机 + xG + 种子确定性：同种子、同参数，结果完全一致。球员门将/终结属性无可靠数据时用中性值。</p>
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
    </section>
    <section v-if="report" class="result">
      <h2>{{ home.name }} {{ report.homeScore }} - {{ report.awayScore }} {{ away.name }}</h2>
      <p>xG {{ report.homeXG.toFixed(2) }} - {{ report.awayXG.toFixed(2) }} · 控球率 {{ report.homePossession }}% - {{ report.awayPossession }}% · 种子 {{ report.seed }}</p>
      <div class="pitch" :class="{ goal: current?.isGoal }">
        <div class="line mid"></div><div class="circle"></div>
        <template v-for="d in dots" :key="d.key">
          <span class="dot home-dot" :style="d.home"></span>
          <span class="dot away-dot" :style="d.away"></span>
        </template>
        <span class="ball" :style="ballPos"></span>
        <span v-if="current?.isGoal" class="goal-banner">进球！</span>
      </div>
      <p v-if="current" class="event-now">{{ current.minute }}'{{ String(current.second).padStart(2, '0') }}″ {{ current.description }}</p>
      <div class="replay-controls">
        <button @click="togglePlay">{{ playing ? '暂停' : '播放回放' }}</button>
        <button v-for="v in [0.5, 1, 2, 4]" :key="v" :class="{ on: speed === v }" @click="setSpeed(v)">{{ v }}x</button>
        <input type="range" min="0" :max="report.timeline.length - 1" v-model.number="cursor" aria-label="回放进度" />
        <span>{{ progress }}%</span>
      </div>
      <ol class="events">
        <li v-for="(e, i) in report.timeline" :key="i" :class="{ goal: e.isGoal, active: i === cursor }" @click="cursor = i">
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
.pitch { position: relative; aspect-ratio: 16 / 10; background: linear-gradient(90deg, #14532d, #166534); border: 2px solid #ffffff88; border-radius: 10px; overflow: hidden; }
.pitch.goal { box-shadow: 0 0 0 4px #facc15; }
.line.mid { position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; background: #ffffff66; }
.circle { position: absolute; left: 50%; top: 50%; width: 22%; aspect-ratio: 1; transform: translate(-50%, -50%); border: 2px solid #ffffff66; border-radius: 50%; }
.dot { position: absolute; width: 14px; height: 14px; border-radius: 50%; transform: translate(-50%, -50%); transition: left .35s, top .35s; }
.home-dot { background: #6cabdd; border: 2px solid #fff; }
.away-dot { background: #f87171; border: 2px solid #fff; }
.ball { position: absolute; width: 12px; height: 12px; border-radius: 50%; background: #fff; border: 2px solid #111; transform: translate(-50%, -50%); transition: left .35s, top .35s; z-index: 2; }
.goal-banner { position: absolute; inset: auto 0 8px; text-align: center; font-size: 28px; font-weight: 800; color: #facc15; text-shadow: 0 2px 8px #000; }
.events { max-height: 320px; overflow: auto; }
.events li { cursor: pointer; padding: 3px 6px; }
.events li.active { background: #6cabdd33; }
.events li.goal { color: #facc15; font-weight: 700; }
button.on { outline: 2px solid #6cabdd; }
</style>
