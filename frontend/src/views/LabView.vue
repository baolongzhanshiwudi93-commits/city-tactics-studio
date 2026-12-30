<script setup lang="ts">
// 加载时固定一次比赛快照，后台刷新不打断正在编辑的战术。失败可重试，不卡在载入中。
import {onBeforeUnmount,onMounted,ref} from 'vue'
import {playerName} from '../types'
import {getJson} from '../api'
import type {Injury,Page,Squad} from '../types'
import {presetFor,recent} from '../domain/matches'
defineProps<{free?:boolean}>()
const feed=ref(''),loaded=ref(false),failed=ref(false),slow=ref(false)
let timer:number|undefined
async function load(){
  failed.value=false;slow.value=false;loaded.value=false
  const [next,games,injuries,profiles]=await Promise.allSettled([
    getJson<Squad>('squad/current/?kind=predicted'),recent(),getJson<Page<Injury>>('injuries/?page_size=100'),
    getJson<{ratings?:{data:Record<string,{ca:number;pa:string}>}}>('players/profiles/')
  ])
  const squad=next.status==='fulfilled'?next.value:undefined
  feed.value=JSON.stringify({
    ratings:profiles.status==='fulfilled'?Object.fromEntries((squad?.entries||[]).map(({player:p})=>[
      playerName(p),profiles.value.ratings?.data[p.name_en.normalize('NFKD').toLowerCase().replace(/[^a-z]/g,'')]])): {},
    next:squad&&presetFor({...squad.match,events:[],official:squad.official},squad,
      injuries.status==='fulfilled'?injuries.value.results.filter(i=>!i.match||i.match===squad.match.id):[]),
    results:games.status==='fulfilled'?games.value.results.map(m=>presetFor(m)).filter(Boolean):[]
  })
  window.clearTimeout(timer)
  timer=window.setTimeout(()=>{ if(!loaded.value) slow.value=true },12000)
}
function retry(){ feed.value=''; load() }
onMounted(load)
onBeforeUnmount(()=>window.clearTimeout(timer))
</script>
<template><main class="legacy-lab">
  <p class="lab-note">{{free?'自由推演：对手球队名称、简称与颜色可编辑，模板与存档在高级板内。':'六阶段战术：出球、控球、进攻三区、丢球反抢、防守、反击，每阶段可套用预设或自定义站位。'}}</p>
  <div v-if="!loaded" class="skeleton" role="status">
    <span v-if="slow">载入较慢，可能是网络问题。</span><span v-else>正在载入战术与比赛名单…</span>
    <button v-if="slow" @click="retry">重新载入</button>
  </div>
  <iframe v-if="feed" :data-feed="feed" :src="`/strategy.html?mode=${free?'free':'plan'}&match=${encodeURIComponent(String($route.query.match||''))}${$route.hash.startsWith('#board=')?$route.hash:''}`"
    title="曼城六阶段战术板" allow="fullscreen; clipboard-write" @load="loaded=true"/>
</main></template>
