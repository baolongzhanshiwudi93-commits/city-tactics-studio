<script setup lang="ts">
// 一线队、外租名单、球员数据与最近 Ins 快照集中在球队资料中。
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Activity, ArrowUpRight, Search, Users, X } from '@lucide/vue'
import { getJson } from '../api'
import { playerName, positionName } from '../types'
import type { Page, Player, Injury, Squad } from '../types'
import {reserves} from '../domain/matches'
import {highlightParts, archiveLoans} from '../domain/ux'
import AsyncState from '../components/AsyncState.vue'
import roster from '../assets/profiles.json'

type Group = { title:string; items:{label:string;value:number|null;max:number}[] }
type Post = { handle:string; profileUrl:string; url:string; dateBeijing:string; summary:string; kind:string; likes:number|null; image?:string }
type Card = {
  availability?:string;group?:string
  name:string;number:number;role:string;english:string;nationality:string;loan:string;ovr:number;pos:string;
  foot:string;stats:number[];labels:string[];features:string[];personality:string;style:string;
  ca:number;pa:string;dob:string;value:number|null;groups:Group[];post?:Post;position?:string;checked?:string;photo?:string
}
const archive=roster as {checked:string;players:Card[]}
const cards=ref<Card[]>(structuredClone(archive.players)), selected=ref<Card>()
const route=useRoute(),router=useRouter(),dialog=ref<HTMLDialogElement>()
function open(p:Card){selected.value=p;dialog.value?.showModal()}
function close(){
  selected.value=undefined
  if(route.query.player)router.replace('/team')
}
function openRequested(){
  const target=cards.value.find(p=>p.name===route.query.player)
  if(target)open(target)
}
watch(()=>route.query.player,openRequested)
const tab=ref<'squad'|'loans'|'ins'>('squad'), search=ref(''), position=ref('')
const feeds=ref<Record<string,{data:Record<string,unknown>;checked_at:string}>>({})
const warning=ref('')
const loading=ref(true)
const avatarFiles=import.meta.glob('../assets/players/*.{jpg,png,webp}',{eager:true,import:'default'}) as Record<string,string>
const pic=(name:string)=>avatarFiles[`../assets/players/${name}.jpg`]||''
const norm=(s:string)=>s.normalize('NFKD').toLowerCase().replace(/[^a-z]/g,'')
const group=(p:Card)=>p.position||(/^(CB|LB|RB|[LR]WB)$/.test(p.pos)?'DF':p.pos.endsWith('M')?'MF':p.pos==='GK'?'GK':'FW')
const posts=computed(()=>cards.value.filter(p=>p.post))
const loans=computed(()=>cards.value.filter(p=>p.loan))
const date=(s:string)=>new Date(s).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})
function age(birth:string){
  const now=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})
  return +now.slice(0,4)-+birth.slice(0,4)-Number(now.slice(5)<birth.slice(5))
}
const selection=ref('')
const onlyInjured=ref(false)
const visible=computed(()=>cards.value.filter(p=>(!onlyInjured.value||!!p.availability)&&(tab.value==='ins'?!!p.post:tab.value==='loans'?!!p.loan:!p.loan)
  &&(!position.value||group(p)===position.value)&&(!selection.value||tab.value!=='squad'||p.group===selection.value)
  &&(!search.value.trim()||`${p.name} ${p.english} ${p.number} ${p.role} ${p.loan}`.toLowerCase().includes(search.value.toLowerCase()))))
const onlineRating=()=>{
  const data=feeds.value.ratings?.data
  for(const p of cards.value){
    const row=data?.[norm(p.english)] as {ca?:number;pa?:string}|undefined
    if(row?.ca){p.ca=row.ca;p.pa=row.pa||p.pa;p.ovr=Math.round(row.ca/2)}
    if(!p.post)continue
    const update=feeds.value[`ins:${p.post.handle}`]
    if(update){
      p.post={...p.post,...update.data}
      p.checked=date(update.checked_at)
    }
  }
}
async function load(){
  loading.value=true; warning.value=''
  const [players,profiles,medical,forecast]=await Promise.allSettled([
    getJson<Page<Player>>('players/?page_size=100'),getJson<Record<string,{data:Record<string,unknown>;checked_at:string}>>('players/profiles/'),
    getJson<Page<Injury>>('injuries/?page_size=100'),getJson<Squad>('squad/current/?kind=predicted')
  ])
  const next=forecast.status==='fulfilled'?forecast.value:undefined
  const injuries=medical.status==='fulfilled'?medical.value.results.filter(i=>!i.match||i.match===next?.match.id):[]
  const subs=reserves(next?.entries.filter(e=>!e.is_starter)||[],injuries)
  if(players.status==='fulfilled'&&players.value.results.length>=11){
    const current=players.value.results.map(p=>{
      const old=archive.players.find(c=>norm(c.english)===norm(p.name_en))
      const base:Card=old||{name:playerName(p),english:p.name_en,number:0,role:positionName(p.position),pos:p.position,
        nationality:p.nationality,loan:'',ovr:0,foot:'',stats:[],labels:[],features:[],personality:'',style:'',
        ca:0,pa:'',dob:'',value:null,groups:[],photo:p.photo_url}
      const injury=injuries.find(i=>i.player.id===p.id)
      const group=next?.entries.some(e=>e.is_starter&&e.player.id===p.id)?'预计首发':
        subs.some(e=>e.player.id===p.id)?'预计替补':next?'未进大名单':''
      return {...base,position:p.position,number:p.number??0,loan:'',group,
        availability:injury?(injury.doubtful?'出战存疑':'预计缺阵'):''}
    })
    cards.value=[...current,...archiveLoans(archive.players,current.map(c=>c.english))]
  }else warning.value='名单暂时不可用，显示已存档阵容。'
  if(profiles.status==='fulfilled'){feeds.value=profiles.value;onlineRating()}
  else if(!warning.value)warning.value='在线更新检查失败，显示最近保存的球员资料。'
  loading.value=false
  openRequested()
}
onMounted(load)
</script>
<template>
  <main class="team-page">
    <div class="team-heading"><div><small>CLUB OPERATIONS</small><h1><Users/>球队管理</h1></div>
      <div class="feed-status"><Activity/><span>比赛与名单每日同步</span>
        <span>FM27 能力核对 {{feeds.ratings?date(feeds.ratings.checked_at):archive.checked}}</span></div>
    </div>
    <AsyncState v-if="loading" state="loading" title="正在核对最新名单…"
      :message="`当前先显示存档阵容 · ${archive.checked} 核对`" />
    <AsyncState v-else-if="warning" state="stale" :message="warning" @retry="load" />
    <small>一线队名单来源 ESPN 每日同步 · 球员档案 {{archive.checked}} 核对 · 外租名单为档案记录，以俱乐部公告为准</small>
    <nav class="team-tabs" aria-label="球员资料">
      <button :aria-pressed="tab==='squad'" @click="tab='squad'">一线队 <b>{{cards.length-loans.length}}</b></button>
      <button :aria-pressed="tab==='loans'" @click="tab='loans'">外租 <b>{{loans.length}}</b></button>
      <button :aria-pressed="tab==='ins'" @click="tab='ins'">Ins 跟踪 <b>{{posts.length}}</b></button>
    </nav>
    <div class="team-toolbar">
      <label><Search/><input v-model="search" placeholder="搜索球员、位置或球队" aria-label="搜索球员"/></label>
      <select v-model="position" aria-label="筛选位置"><option value="">全部位置</option><option v-for="p in ['GK','DF','MF','FW']" :key="p" :value="p">{{p}}</option></select>
      <select v-if="tab==='squad'" v-model="selection" aria-label="比赛名单"><option value="">全部名单</option><option>预计首发</option><option>预计替补</option><option>未进大名单</option></select>
      <label class="layer">仅看伤停<input role="switch" type="checkbox" v-model="onlyInjured"/></label>
      <span>{{visible.length}} 名球员</span>
    </div>
    <div v-if="tab==='ins'" class="ins-note">
      <Activity/>{{posts.some(p=>p.checked)?'已授权账号按日核对，其他账号显示存档。':`Instagram 历史快照 · ${archive.checked} 核对 · 尚未接入授权更新`}}
    </div>
    <small v-if="tab==='loans'">外租档案 · {{archive.checked}}</small>
    <small class="medical">伤停信息可能不完整，以俱乐部官方消息为准；能力数据为 FM27 档案核对值。</small>
    <div class="player-grid">
      <button v-for="p in visible" :key="p.english" class="player-card" @click="open(p)">
        <img v-if="tab==='ins'&&p.post?.image" class="ins-thumb" :src="p.post.image" alt="" loading="lazy" referrerpolicy="no-referrer"/>
        <img v-else-if="pic(p.name)||p.photo" :src="pic(p.name)||p.photo" alt="" loading="lazy"/>
        <span v-else class="portrait" aria-hidden="true">{{p.number||p.pos}}</span>
        <span class="player-main"><strong><template v-for="(part,i) in highlightParts(p.name,search)" :key="i"><mark v-if="part.hit">{{part.text}}</mark><template v-else>{{part.text}}</template></template> <small v-if="p.availability" class="absence">⚕ {{p.availability}}</small></strong><small>{{p.role}} · #{{p.number||'—'}} {{p.group}}</small>
          <small v-if="tab==='ins'&&p.post">@{{p.post.handle}} · {{p.post.dateBeijing}}</small>
          <small v-else>{{p.loan||p.english}}</small></span>
        <span class="overall"><b>{{p.ovr||'—'}}</b><small>{{p.pos}}</small></span>
      </button>
      <AsyncState v-if="!visible.length" state="empty" title="没有符合条件的球员"
        message="试试清空搜索或筛选；伤停信息可能不完整，无记录不代表全员健康。">
        <button @click="search='';position='';selection='';onlyInjured=false">清空筛选</button></AsyncState>
    </div>
    <dialog ref="dialog" class="profile-dialog" aria-labelledby="profile-name" @click.self="dialog?.close()" @close="close">
      <article v-if="selected" class="profile">
        <button class="close" aria-label="关闭球员能力卡" @click="dialog?.close()"><X/></button>
        <div class="profile-head">
          <img v-if="pic(selected.name)" :src="pic(selected.name)" :alt="selected.name"/>
          <span v-else class="portrait">{{selected.number||selected.pos}}</span>
          <div><span>{{[selected.role,selected.foot,selected.nationality].filter(Boolean).join(' · ')}}</span>
            <h2 id="profile-name">{{selected.name}}</h2><small>{{selected.english}} <template v-if="selected.ca">· CA {{selected.ca}} · PA {{selected.pa}}</template></small>
            <div v-if="selected.loan" class="loan-label">外租 · {{selected.loan}}</div></div>
          <b v-if="selected.ovr" class="profile-ovr">{{selected.ovr}}<small>OVR</small></b>
        </div>
        <p><b class="absence">{{selected.availability}}</b> {{selected.group}} <span v-if="selected.dob"> · {{age(selected.dob)}} 岁</span>
          <span v-if="selected.value!=null"> · 德转身价 {{selected.value*100}} 万欧元（2026 年 12 月档案）</span>
          <a v-if="selected.ca" href="https://fm27database.wiki/clubs/man-city/" target="_blank" rel="noopener"> · FM27</a></p>
        <section v-if="!selected.stats.length">暂无细分能力档案</section>
        <div v-else class="radar">
          <svg viewBox="0 0 240 212" role="img" :aria-label="selected.labels.join('、')+'能力图'">
            <polygon v-for="r in [25,50,75,100]" :key="r" :points="selected.stats.map((_,i)=>{const a=(-Math.PI/2)+i*Math.PI/3;return `${120+Math.cos(a)*r},${106+Math.sin(a)*r}`}).join(' ')" class="radar-grid"/>
            <polygon :points="selected.stats.map((v,i)=>{const a=(-Math.PI/2)+i*Math.PI/3,r=v*1.0;return `${120+Math.cos(a)*r},${106+Math.sin(a)*r}`}).join(' ')" class="radar-value"/>
            <text v-for="(label,i) in selected.labels" :key="label" :x="120+Math.cos(-Math.PI/2+i*Math.PI/3)*99" :y="106+Math.sin(-Math.PI/2+i*Math.PI/3)*99" text-anchor="middle">{{label}}</text>
          </svg>
        </div>
        <div class="six-stats"><div v-for="(label,i) in selected.labels" :key="label"><span>{{label}}</span><b>{{selected.stats[i]}}</b></div></div>
        <section v-for="group in selected.groups" :key="group.title" class="fm-group">
          <h3>{{group.title}}</h3><div class="fm-grid">
            <div v-for="item in group.items" :key="item.label" class="fm-attribute">
              <span>{{item.label}}</span><b>{{item.value??'—'}}</b>
              <meter v-if="item.value!==null" :min="1" :max="item.max" :value="item.value"/>
            </div>
          </div>
        </section>
        <section v-if="selected.style" class="traits"><h3>球员特点</h3><p>{{selected.style}}</p><div><span v-for="f in selected.features" :key="f">{{f}}</span></div><small>细分属性档案 · {{archive.checked}}</small></section>
        <section v-if="selected.post" class="post-block">
          <h3>最近 Ins <small>({{selected.checked||archive.checked}} 核对)</small></h3>
          <a :href="selected.post.profileUrl" target="_blank" rel="noopener">@{{selected.post.handle}} <ArrowUpRight/></a>
          <p>{{selected.post.dateBeijing}} · {{selected.post.kind}} <template v-if="selected.post.likes!=null">· {{selected.post.likes.toLocaleString()}} 赞</template></p>
          <a v-if="selected.post.image" class="post-image" :href="selected.post.url" target="_blank" rel="noopener"><img :src="selected.post.image" alt="最新 Ins 帖子图片" loading="lazy" referrerpolicy="no-referrer"/></a>
          <p>{{selected.post.summary}}</p>
          <a :href="selected.post.url" target="_blank" rel="noopener">打开原帖 <ArrowUpRight/></a>
        </section>
      </article>
    </dialog>
  </main>
</template>
