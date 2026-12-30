<script setup lang="ts">
// 加载时固定一次比赛快照，后台刷新不打断正在编辑的战术。失败可重试，不卡在载入中。
import {onBeforeUnmount,onMounted,ref} from 'vue'
import {playerName} from '../types'
import {getJson} from '../api'
import type {Injury,Page,Squad} from '../types'
import {presetFor,recent} from '../domain/matches'
import AsyncState from '../components/AsyncState.vue'
defineProps<{free?:boolean}>()
const feed=ref(''),loaded=ref(false),failed=ref(false),slow=ref(false),partial=ref(false)
let timer:number|undefined
async function load(){
  failed.value=false;slow.value=false;loaded.value=false;partial.value=false
  const [next,games,injuries,profiles]=await Promise.allSettled([
    getJson<Squad>('squad/current/?kind=predicted'),recent(),getJson<Page<Injury>>('injuries/?page_size=100'),
    getJson<{ratings?:{data:Record<string,{ca:number;pa:string}>}}>('players/profiles/')
  ])
  const squad=next.status==='fulfilled'?next.value:undefined
  // 单模块失败不拖垮整页：全部失败才报错，部分失败标注后继续载入可用数据。
  failed.value=[next,games].every(r=>r.status==='rejected')
  partial.value=!failed.value&&[next,games,injuries,profiles].some(r=>r.status==='rejected')
  if(failed.value){feed.value='';return}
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
  <AsyncState v-if="failed" state="error" title="战术与比赛名单暂时无法读取" @retry="retry" />
  <AsyncState v-else-if="partial&&loaded" state="stale" title="部分数据暂时不可用"
    message="已载入可用数据，缺失模块恢复后可重试。" @retry="retry" />
  <div v-if="!loaded&&!failed" class="skeleton" role="status">
    <span v-if="slow">载入较慢，可能是网络问题。</span><span v-else>正在载入战术与比赛名单…</span>
    <button v-if="slow" @click="retry">重新载入</button>
  </div>
  <iframe v-if="feed" :data-feed="feed" :src="`/strategy.html?mode=${free?'free':'plan'}&match=${encodeURIComponent(String($route.query.match||''))}${$route.hash.startsWith('#board=')?$route.hash:''}`"
    title="曼城六阶段战术板" allow="fullscreen; clipboard-write" @load="loaded=true"/>
</main></template>
