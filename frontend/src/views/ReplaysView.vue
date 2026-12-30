<script setup lang="ts">
// 射门起终点来自比赛事件，接应、防守与扑救只作动画示意。
import { ref, computed, onMounted, nextTick } from 'vue'
import { CirclePlay, Clapperboard, RotateCcw, Trophy, ExternalLink } from '@lucide/vue'
import archive from '../assets/matches.json'
import {recent,presetFor,opponent,score,beijing,title,matchGoals} from '../domain/matches'
import {matchPick,noGoalText} from '../domain/replayPick'
import type { Goal, PlayerStat, ReplayMatch } from '../types'
import { eventName } from '../types'
import AsyncState from '../components/AsyncState.vue'
import { seasonLabel } from '../domain/ux'
import { ratingTier, ratingLabel, ratingBar, bestRating } from '../domain/rating'
const showOriginal=ref(false)
const games=ref<ReplayMatch[]>([]), game=ref<ReplayMatch>(), goal=ref<Goal>()
const matchBest=computed(()=>bestRating([
  ...(game.value?.player_stats?.sides?.city?.players??[]),
  ...(game.value?.player_stats?.sides?.opp?.players??[])]))
const loaded=ref(false)
const feed=computed(()=>JSON.stringify({results:games.value.map(m=>presetFor(m)).filter(Boolean)}))
const filmId=computed(()=>game.value?.official?.city&&game.value?.official?.opp?`espn-${game.value.external_id}`:story.value?.id)
const dates:Record<string,string>={'inter-2023':'2023/06/11 03:00','madrid-2023':'2023/05/18 03:00','qpr-2012':'2012/05/13 22:00'}
function metadata(m:typeof archive[number]){
  return dates[m.id]?`北京时间 ${dates[m.id]} · ${m.meta.split(' · ').slice(1).join(' · ')}`:m.meta
}
const statPlayer=ref<PlayerStat>()
const statGroups=(p:PlayerStat)=>[
  {name:'基本数据',rows:[['出场时间',p.minutes+"'"],['进球',p.stats.totalGoals],['助攻',p.stats.goalAssists],
    ['红牌/黄牌',`${p.stats.redCards??0}/${p.stats.yellowCards??0}`],['乌龙',p.stats.ownGoals],['越位',p.stats.offsides]]},
  {name:'进攻',rows:[['射门',p.stats.totalShots],['射正',p.stats.shotsOnTarget],['被犯规',p.stats.foulsSuffered]]},
  {name:'防守',rows:[['犯规',p.stats.foulsCommitted],['扑救',p.stats.saves],['失球',p.stats.goalsConceded]]},
].map(g=>({...g,rows:g.rows.filter(r=>r[1]!==undefined)}))
function choose(m:ReplayMatch,i:number){
  if(game.value?.id!==m.id){loaded.value=false;statPlayer.value=undefined;armFilm()}
  game.value=m;goal.value=goals(m)[i];story.value=report(m);clip.value=i;take.value++
}
function pick(m:ReplayMatch){
  if(game.value?.id!==m.id){loaded.value=false;statPlayer.value=undefined;armFilm()}
  const sel=matchPick(m)
  game.value=m;goal.value=sel.goal;story.value=report(m);clip.value=sel.clip;take.value++
}
const props=defineProps<{classic?:boolean}>()
const saved=archive.filter(m=>m.category===(props.classic?'classic':'recent'))
const ids:Record<string,string>={'401878732':'newcastle-2026','401879199':'hull-2026','401878742':'chelsea-2026','401915285':'barcelona-2026'}
const report=(m:ReplayMatch)=>saved.find(a=>a.id===ids[m.external_id] &&
  a.score=== (m.is_home?`${m.city_score} - ${m.opponent_score}`:`${m.opponent_score} - ${m.city_score}`))
const story=ref<typeof archive[number]>()
const clip=ref<string|number>(0)
const detail=ref<HTMLElement>()
const cue=computed(()=>story.value && typeof clip.value==='number'?story.value.goals[clip.value]:undefined)
function select(m:typeof archive[number], key:number|string){
  if(story.value?.id!==m.id)loaded.value=false
  game.value=undefined;goal.value=undefined;story.value=m;clip.value=key;take.value++
}
async function reveal(){
  await nextTick()
  detail.value?.scrollIntoView({block:'start',behavior:'smooth'})
}
const busy=ref(true), error=ref(false), take=ref(0), slowFilm=ref(false)
let filmTimer:number|undefined
function armFilm(){ slowFilm.value=false; window.clearTimeout(filmTimer); filmTimer=window.setTimeout(()=>{ if(!loaded.value) slowFilm.value=true },12000) }
const goals=matchGoals
const shot=computed(()=>{
  const e=goal.value
  if(!e) return
  const points=[e.fieldPositionX,e.fieldPositionY,e.fieldPosition2X,e.fieldPosition2Y]
  const measured=points.every(p=>typeof p==='number'&&p>=0&&p<=100)
  const [x,y,u,v]=measured ? points as number[] : [85,45,100,52]
  const dx=v<50?-1:1
  const side=y<50?1:-1
  const dir=u>=50?1:-1
  const clamp=(n:number)=>Math.min(91,Math.max(9,n))
  const sx=y,sy=100-x,ex=v,ey=100-u
  const actor=(role:string,label:string,px:number,py:number,moveX:number,moveY:number)=>({
    role,label,style:{left:`${px}%`,top:`${py}%`,'--run-x':`${moveX}cqw`,'--run-y':`${moveY}cqh`},
  })
  const kickerX=clamp(sx-side*4), kickerY=clamp(sy+dir*5)
  const passX=side===1?81:19,passY=clamp(sy+dir*22)
  const helper=eventName(e.participants?.[1])
  const actors=[
    actor('scorer',eventName(e.participants?.[0])||'射手',kickerX,kickerY,-side*7,dir*12),
    actor('keeper','门将',50+dx*6,ey+dir*4,-dx*6,0),
    actor('defender','后卫',clamp(kickerX+side*15),clamp(kickerY-dir*5),side*8,dir*7),
    actor('defender','后卫',side===1?73:27,clamp(kickerY+dir*6),side*5,dir*10),
    actor('support','接应',side===1?24:76,clamp(kickerY+dir*18),-side*6,dir*12),
  ]
  if(helper) actors.push(actor('passer',helper,passX,passY,0,dir*4))
  return {measured,actors,helper,sx,sy,ex,ey,passX,passY,style:{
    '--sx':`${sx}%`,'--sy':`${sy}%`,'--ex':`${ex}%`,'--ey':`${ey}%`,
    '--px':`${helper?passX:sx-side*7}%`,'--py':`${helper?passY:sy+dir*12}%`,
  }}
})
async function load(){
  busy.value=true;error.value=false
  try {
    if(props.classic){select(saved[0],0);return}
    const data=await recent()
    games.value=data.results
    const first=games.value[0]
    if(first)pick(first)
  }catch{error.value=true;select(saved[0],0)}finally{busy.value=false}
}
onMounted(load)
</script>
<template>
  <main class="replays">
    <h1><Trophy v-if="classic"/><Clapperboard v-else/>{{classic?'经典回顾':'近期回顾'}} <small>{{classic?'战术档案':'最近 10 场 · ESPN'}}</small></h1>
    <AsyncState v-if="busy" state="loading" title="正在读取比赛记录…" />
    <AsyncState v-else-if="!classic&&!games.length&&!error" state="empty" title="暂无完赛记录"
      message="云端同步后这里会出现最近比赛，可先去自由推演排一套战术。">
      <RouterLink to="/studio">去自由推演</RouterLink></AsyncState>
    <template v-else>
      <aside @click="reveal">
        <AsyncState v-if="error" state="stale" title="网络异常，当前为历史档案"
          message="近期比赛数据暂时无法读取，历史档案仍可查看。" @retry="load" />
        <section v-for="a in classic||error?saved:[]" :key="a.id">
          <small>{{metadata(a).split(' · ')[0]}}</small>
          <h3><button class="match-pick" :aria-pressed="story?.id===a.id" @click="select(a,0)">{{a.title}} <b>{{a.score}}</b></button></h3>
          <button v-for="(g,i) in a.goals" :key="i" :aria-pressed="story?.id===a.id&&clip===i" @click="select(a,i)">
            <CirclePlay/>{{g.minute}} {{g.scorer}} <small>{{g.score}}</small>
          </button>
        </section>
        <section v-for="m in games" :key="m.id">
          <small>北京时间 {{beijing(m.kickoff)}} · {{m.competition}}</small>
          <h3><button class="match-pick" :aria-pressed="game?.id===m.id" @click="pick(m)">{{title(m)}} <b>{{score(m)}}</b></button></h3>
          <small v-if="m.source_url==='https://www.mancity.com/results/mens'">曼城官网赛果 · 等待 ESPN 比赛详情</small>
          <button v-for="(g,i) in !goals(m).length?report(m)?.goals:[]" :key="i" :aria-pressed="story?.id===ids[m.external_id]&&clip===i" @click="select(report(m)!,i)">
            <CirclePlay/>{{g.minute}} {{g.scorer}} <small>{{g.team==='city'?'曼城':'对手'}}</small>
          </button>
          <button v-for="(e,i) in goals(m)" :key="e.id" :aria-pressed="e===goal&&i===clip" @click="choose(m,i)">
            <CirclePlay/>{{e.minute}} {{eventName(e.participants?.[0])||'进球'}}{{e.type==='own-goal'?'（乌龙 OG）':''}}<small>{{!e.team_id?'':e.team_id==='382'?'曼城':opponent(m)}}得分</small>
          </button>
          <small v-if="!report(m)&&!goals(m).length">{{noGoalText(m)}}</small>
        </section>
      </aside>
      <section v-if="filmId||game" ref="detail" class="viewer">
        <h2>{{game?title(game):story?.title}} <strong>{{game?score(game):story?.score}}</strong></h2>
        <p class="replay-note">{{game?'北京时间 '+beijing(game.kickoff)+' · '+seasonLabel(game.kickoff)+' · '+game.competition+' · 来源 ESPN':story&&metadata(story)+' · 历史记录'}} · 跑位与球高为示意还原</p>
        <div class="film-shell">
          <div v-if="!filmId" class="skeleton" role="status">暂无双方阵容详情</div>
          <template v-else>
          <div v-if="!loaded" class="skeleton" role="status"><span>{{slowFilm?'载入较慢，可能是网络问题。':'正在载入双方阵容…'}}</span><button v-if="slowFilm" @click="take++;armFilm()">重新载入</button></div>
          <iframe :key="filmId" class="review-film" :data-feed="feed" :src="`/strategy.html?review=${filmId}#${clip}:${take}`" title="双方战术跑位示意" @load="loaded=true"/>
          </template>
        </div>
        <div class="film-bar">
          <button :disabled="!goal" :aria-pressed="!!goal&&typeof clip==='number'" @click="clip=goal&&game?goals(game).indexOf(goal):typeof clip==='number'?clip:0;take++" aria-label="重新播放"><RotateCcw/>进球回放</button>
          <button :aria-pressed="clip==='in'" @click="clip='in';take++">有球</button>
          <button :aria-pressed="clip==='out'" @click="clip='out';take++">无球</button>
          <RouterLink v-if="game" :to="`/studio?match=${game.external_id}`">载入首发</RouterLink>
        </div>
        <p v-if="game&&!goals(game).length">{{noGoalText(game)}}，可查看下方媒体评论与球员赛后数据。</p>
        <p v-else-if="goal&&typeof clip==='number'">{{goal.minute}} {{eventName(goal.participants?.[0])}} {{goal.type==='own-goal'?'乌龙 OG':goal.participants?.[1]?' · 助攻 '+eventName(goal.participants[1]):''}}</p>
        <p v-else-if="cue">{{cue.minute}} {{cue.scorer}} · {{cue.assist}}</p>
        <template v-if="story">
        <p class="analysis">{{clip==='in'?story.attack:clip==='out'?story.defend:story.note}}</p>
        <ul><li v-for="point in story.points" :key="point">{{point}}</li></ul>
        <a class="classic-link" v-if="story.link" :href="story.link" target="_blank" rel="noopener">{{story.source}}<ExternalLink/></a>
        </template>
        <template v-if="game">
          <section class="media-comments" aria-label="媒体评论">
            <h3>媒体评论
              <button v-if="game.media?.articles?.some(a=>a.title_zh)" class="lang-toggle"
                :aria-pressed="showOriginal" @click="showOriginal=!showOriginal">{{showOriginal?'看中文译文':'看英文原文'}}</button>
            </h3>
            <template v-if="game.media?.articles?.length">
              <article v-for="a in game.media.articles" :key="a.url">
                <small><span class="media-source">{{a.source}}</span>{{a.published?' · '+beijing(a.published):''}}{{a.title_zh&&!showOriginal?' · 机器翻译':''}}</small>
                <a :href="a.url" target="_blank" rel="noopener">{{!showOriginal&&a.title_zh?a.title_zh:a.title}} <ExternalLink/></a>
                <p v-if="!showOriginal&&a.summary_zh">{{a.summary_zh}}</p>
                <p v-else-if="a.summary">{{a.summary}}</p>
                <small v-if="!showOriginal&&a.title_zh" class="media-original">原文：{{a.title}}</small>
              </article>
              <small>标题与摘要来自媒体公开 RSS，中文为机器翻译，点击阅读原文。{{game.media?.checked_at?' · 同步于 '+beijing(game.media.checked_at)+'（北京时间）':''}}</small>
            </template>
            <AsyncState v-else state="empty" title="暂无媒体评论" message="赛后云端同步会自动补抓。" />
          </section>
          <section class="player-stats" aria-label="球员赛后数据">
            <h3>球员赛后数据 <small>本站评分 · 数据 ESPN{{game.player_stats?.checked_at?' · 同步于 '+beijing(game.player_stats.checked_at):''}}</small></h3>
            <template v-if="game.player_stats?.sides?.city?.players?.length">
              <div v-for="side in game.is_home?(['city','opp'] as const):(['opp','city'] as const)" :key="side">
                <h4>{{side==='city'?'曼城':opponent(game)}}</h4>
                <div class="stat-list">
                  <button v-for="pl in game.player_stats.sides[side]?.players" :key="pl.id" class="stat-chip"
                    :class="{mvp:pl.rating===matchBest&&matchBest>0}"
                    :aria-pressed="statPlayer?.id===pl.id" @click="statPlayer=statPlayer?.id===pl.id?undefined:pl">
                    <span class="stat-name"><i v-if="pl.number" class="stat-number">{{pl.number}}</i>{{eventName({id:pl.id,name:pl.name})}}{{pl.starter?'':' · 替补'}}<Trophy v-if="pl.rating===matchBest&&matchBest>0" class="mvp-icon" aria-label="全场最高分"/></span>
                    <span class="rating-badge" :data-tier="ratingTier(pl.rating)">{{pl.rating.toFixed(1)}}</span>
                    <span class="rating-bar" aria-hidden="true"><i :data-tier="ratingTier(pl.rating)" :style="{width:ratingBar(pl.rating)+'%'}"></i></span>
                  </button>
                </div>
              </div>
              <article v-if="statPlayer" class="stat-card">
                <header><strong>{{statPlayer.number}} {{eventName({id:statPlayer.id,name:statPlayer.name})}}</strong>
                  <span class="rating-hero" :data-tier="ratingTier(statPlayer.rating)">
                    <b>{{statPlayer.rating.toFixed(1)}}</b><small>本站评分 · {{ratingLabel(statPlayer.rating)}}</small></span></header>
                <span class="rating-bar rating-bar-lg" aria-hidden="true"><i :data-tier="ratingTier(statPlayer.rating)" :style="{width:ratingBar(statPlayer.rating)+'%'}"></i></span>
                <div v-for="g in statGroups(statPlayer)" :key="g.name">
                  <h5>{{g.name}}</h5>
                  <dl><div v-for="r in g.rows" :key="r[0]"><dt>{{r[0]}}</dt><dd>{{r[1]}}</dd></div></dl>
                </div>
                <small>ESPN 不提供每名球员的传球、触球、关键传球等数据，故不显示；本站评分为规则计算，非媒体评分。</small>
              </article>
            </template>
            <AsyncState v-else state="empty" title="暂无球员数据" message="赛后云端同步会自动补抓。" />
          </section>
          <a class="classic-link" :href="`https://www.espn.com/soccer/match/_/gameId/${game.external_id}`" target="_blank" rel="noopener">ESPN <ExternalLink/></a>
          <details v-for="side in game.is_home?(['city','opp'] as const):(['opp','city'] as const)" :key="side">
            <summary>{{side==='city'?'曼城':opponent(game)}} · {{game.official?.[side]?.formation}} · 首发与替补</summary>
            <p v-for="e in game.official?.[side]?.entries" :key="e.player.id">{{e.is_starter?'首发':'替补'}} · {{e.number}} {{eventName({id:e.player.external_id,name:e.player.name_en})}} {{game.events.find(s=>s.type==='substitution'&&s.participants?.[0]?.id===e.player.external_id)?.minute}}</p>
          </details>
        </template>
      </section>
      <section v-else-if="game && goal" ref="detail" class="viewer">
        <h2>{{goal.minute}} {{eventName(goal.participants?.[0])||'进球'}}<button aria-label="重新播放" @click="take++"><RotateCcw/></button></h2>
        <p class="replay-note">{{shot?.helper ? `${shot.helper} 传球 · ` : ''}}{{shot?.measured?'射门坐标来自比赛记录，跑位为示意':'缺少射门坐标，位置及跑位为示意'}}</p>
        <div class="pitch">
          <div class="field-markings"><div class="half-line"></div><div class="center-circle"></div>
            <div class="penalty top"><i></i><b></b></div><div class="penalty bottom"><i></i><b></b></div></div>
          <div v-if="shot" :key="take" class="shot" :class="{away:goal.team_id && goal.team_id!=='382'}" :style="shot.style">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <line v-if="shot.helper" :x1="shot.passX" :y1="shot.passY" :x2="shot.sx" :y2="shot.sy"/>
              <line :x1="shot.sx" :y1="shot.sy" :x2="shot.ex" :y2="shot.ey"/>
            </svg>
            <span v-for="(actor,i) in shot.actors" :key="i" class="replay-player" :class="actor.role" :style="actor.style" :aria-label="actor.label">
              <span v-if="actor.role==='scorer'||actor.role==='passer'">{{actor.label}}</span>
            </span>
            <i class="football"></i><b>GOAL!</b>
          </div>
          <div v-else class="no-shot">本次进球暂无射门坐标</div>
        </div>
      </section>
      <div v-else class="empty-state"><p>本组比赛暂无可播放的进球事件。</p><small>可查看左侧其他比赛，或去经典回顾看战术档案。</small></div>
    </template>
  </main>
</template>
