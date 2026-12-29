<script setup lang="ts">
// 只把明确提供的射门坐标投影到球场，不推断整段跑动轨迹。
import { ref, computed, onMounted } from 'vue'
import { CirclePlay, Clapperboard, RotateCcw } from '@lucide/vue'
import { getJson } from '../api'
import type { Goal, Page, ReplayMatch } from '../types'
const games=ref<ReplayMatch[]>([]), game=ref<ReplayMatch>(), goal=ref<Goal>()
const busy=ref(true), error=ref(false), take=ref(0)
const goals=(m:ReplayMatch)=>m.events.filter(e=>e.scoringPlay || /^goal(?:-|$)/.test(e.type))
const shot=computed(()=>{
  const e=goal.value
  if(!e) return
  const points=[e.fieldPositionX,e.fieldPositionY,e.fieldPosition2X,e.fieldPosition2Y]
  if(!points.every(p=>typeof p==='number'&&p>=0&&p<=100))return
  const [x,y,u,v]=points as number[]
  return {'--sx':`${y}%`,'--sy':`${100-x}%`,'--ex':`${v}%`,'--ey':`${100-u}%`}
})
function play(m:ReplayMatch,e:Goal){game.value=m;goal.value=e;take.value++}
async function load(){
  busy.value=true;error.value=false
  try {
    const data=await getJson<Page<ReplayMatch>>('matches/?status=finished&page_size=100')
    games.value=data.results.filter(m=>goals(m).length)
    const first=games.value[0]
    if(first)play(first,goals(first)[0])
  }catch{error.value=true}finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <main class="replays">
    <h1><Clapperboard/>进球回放 <a class="classic-link" href="https://mellow-hotteok-7c739c.netlify.app/" target="_blank" rel="noopener">经典战术板</a></h1>
    <div v-if="busy" class="skeleton"></div>
    <button v-else-if="error" @click="load">暂时无法读取回放，点击重试</button>
    <p v-else-if="!games.length">暂无进球事件</p>
    <template v-else>
      <aside>
        <section v-for="m in games" :key="m.id">
          <small>{{new Date(m.kickoff).toLocaleDateString('zh-CN')}} · {{m.competition}}</small>
          <h3>曼城 {{m.city_score}} : {{m.opponent_score}} {{m.opponent_zh||m.opponent_en}}</h3>
          <button v-for="e in goals(m)" :key="e.id" :aria-pressed="e===goal" @click="play(m,e)">
            <CirclePlay/>{{e.minute}} {{e.participants?.[0]?.name||'进球'}}<small>{{!e.team_id?'':e.team_id==='382'?'曼城':'对手'}}</small>
          </button>
        </section>
      </aside>
      <section v-if="game && goal" class="viewer">
        <h2>{{goal.minute}} {{goal.participants?.[0]?.name}} · 射门示意<button aria-label="重新播放" @click="take++"><RotateCcw/></button></h2>
        <div class="pitch">
          <div class="field-markings"><div class="half-line"></div><div class="center-circle"></div>
            <div class="penalty top"><i></i><b></b></div><div class="penalty bottom"><i></i><b></b></div></div>
          <div v-if="shot" :key="take" class="shot" :style="shot">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none"><line :x1="goal.fieldPositionY" :y1="100-goal.fieldPositionX!"
              :x2="goal.fieldPosition2Y" :y2="100-goal.fieldPosition2X!"/></svg>
            <i class="football"></i><b>GOAL!</b>
          </div>
          <div v-else class="no-shot">本次进球暂无射门坐标</div>
        </div>
      </section>
    </template>
  </main>
</template>
