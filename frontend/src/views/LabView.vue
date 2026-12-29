<script setup lang="ts">
// 加载时固定一次比赛快照，后台刷新不打断正在编辑的战术。
import {onMounted,ref} from 'vue'
import {playerName} from '../types'
import {getJson} from '../api'
import type {Injury,Page,Squad} from '../types'
import {presetFor,recent} from '../domain/matches'
defineProps<{free?:boolean}>()
const feed=ref(''),loaded=ref(false)
onMounted(async()=>{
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
})
</script>
<template><main class="legacy-lab">
  <div v-if="!loaded" class="skeleton" role="status">正在载入战术与比赛名单…</div>
  <iframe v-if="feed" :data-feed="feed" :src="`/strategy.html?mode=${free?'free':'plan'}&match=${encodeURIComponent(String($route.query.match||''))}${$route.hash.startsWith('#board=')?$route.hash:''}`"
    title="曼城六阶段战术板" allow="fullscreen; clipboard-write" @load="loaded=true"/>
</main></template>
