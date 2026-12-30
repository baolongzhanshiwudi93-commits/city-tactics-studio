<script setup lang="ts">
// 每场阵容单独存草稿，预览六个阶段时仅切换显示状态。
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { ArrowLeftRight, Check, ChevronDown, CirclePlay, Download, FolderOpen, Layers,
  Maximize, Minimize, Pause, Redo2, RefreshCw, RotateCcw, Search, SlidersHorizontal,
  Undo2, Users, X, Upload, ListFilter, MoveHorizontal, GitFork, Columns3, Scan,
  Network, Activity, Copy, ExternalLink, PencilRuler, Eye, IdCard } from '@lucide/vue'
import { useStudioStore } from '../stores/studio'
import { getJson } from '../api'
import { phases, playerName, positionName, presets } from '../types'
import { shapes } from '../domain/tactics'
import { reviewTactics } from '../domain/review'
import { predictionBadge, highlightParts, predictionCompleteness, seasonLabel } from '../domain/ux'
import { opponent, beijing, reserves } from '../domain/matches'
import TacticsPitch from '../components/TacticsPitch.vue'
import PlayerAvatar from '../components/PlayerAvatar.vue'
import BoardLibrary from '../components/BoardLibrary.vue'
import AsyncState from '../components/AsyncState.vue'
const props = defineProps<{forecast?:boolean}>()
const s = useStudioStore()
const { display:b, squad:q } = storeToRefs(s)
const diff = computed(()=>{
  const other=s.reference?s.board:null
  if (!other || !b.value) return []
  return b.value.xi.filter(e=>!other.xi.some(p=>p.player.id===e.player.id))
})
const confirmCopy = ref<HTMLDialogElement>()
function switchView(online:boolean){
  stop(); s.viewForecast(online); changeTab('xi'); panel.value='pitch'
}
function copy(){
  confirmCopy.value?.close(); s.useReference(); changeTab('xi'); panel.value='pitch'
}
const tab = ref<'xi'|'bench'|'team'|'out'>('xi')
const onlyInjured = ref(false)
const badge = computed(()=>predictionBadge({reference:s.reference, press:s.press?.publisher, official:!!q.value?.official?.city}))
const completeness = computed(()=>b.value && q.value ? predictionCompleteness({
  xiCount:b.value.xi.length, benchCount:bench.value.length,
  officialPublished:!!q.value.official?.city, pressCount:q.value.press_predictions?.length||0}) : [])
const shaping = ref(false)
function changeFormation(e: Event){ shaping.value=true; const v=(e.target as HTMLSelectElement).value; requestAnimationFrame(()=>{ s.formation(v); shaping.value=false }) }
const query = ref(''), pos = ref(''), panel = ref('pitch')
const picker = ref<HTMLInputElement>(), dialog = ref<InstanceType<typeof BoardLibrary>>(), root = ref<HTMLElement>()
const focus = ref(false), playing = ref(false)
const layers = [
  {key:'lanes',title:'进攻五通道',icon:Columns3}, {key:'routes',title:'传球线路',icon:GitFork},
  {key:'block',title:'阵型覆盖',icon:Scan},
] as const
const bench=computed(()=>props.forecast?reserves(b.value?.bench||[],absences.value):b.value?.bench||[])
const omitted=computed(()=>b.value?.bench.filter(p=>!bench.value.some(e=>e.player.id===p.player.id))||[])
const list = computed(() => {
  const items = tab.value==='team' ? s.players : (tab.value==='xi'? b.value?.xi:tab.value==='out'?omitted.value:bench.value)?.map(p=>({...p.player,number:p.number})) || []
  return items.filter(p=>(!onlyInjured.value||injuryIds.value.has(p.id)) && (!pos.value||p.position===pos.value) &&
    `${playerName(p)} ${p.name_en} ${p.number}`.toLowerCase().includes(query.value.trim().toLowerCase()))
})
const cfg = computed(()=>b.value?.settings[b.value.phase])
const review = computed(()=>b.value ? reviewTactics(
  b.value.xi.map(e=>({role:e.role, ...(b.value!.positions[b.value!.phase][e.player.id]||{x:50,y:50})})),
  b.value.formation) : null)
const rival = computed(()=>q.value&&opponent(q.value.match))
const date = computed(()=>q.value && beijing(q.value.match.kickoff))
const absences = computed(()=>s.injuries.filter(i=>!i.match||i.match===q.value?.match.id))
const injuryIds = computed(()=>new Set(absences.value.map(i=>i.player.id)))
const tabs = [{key:'xi',name:'首发'},{key:'bench',name:'替补'},{key:'out',name:'未入选'},{key:'team',name:'一队'}] as const
function changeTab(next:typeof tab.value) { tab.value=next; query.value=''; pos.value='' }
function choose(id:number) {
  if(s.reference)return
  if(tab.value==='team') {
    if(b.value?.xi.some(p=>p.player.id===id)) { s.selectedId=id; changeTab('xi');panel.value='pitch' }
    else if (b.value?.bench.some(p=>p.player.id===id)) changeTab('bench')
    else s.notice='该球员不在本场名单中。'
    return
  }
  if(tab.value==='xi'){s.selectedId=id;panel.value='pitch';return}
  if(s.pendingOut===null && s.chosen) s.pendingOut=s.chosen.player.id
  s.swap(id)
  if(s.selectedId===id) { changeTab('xi');panel.value='pitch' }
}
function replace(id:number) {
  s.pendingOut=id; s.selectedId=id; changeTab('bench'); panel.value='squad'
}
function cancel(){s.pendingOut=null;changeTab('xi')}
let timer:number|undefined
let before = 0
function stop(){
  window.clearInterval(timer)
  if(playing.value && b.value) b.value.phase=phases[before].id
  playing.value=false
}
function play(){
  if(playing.value){stop();return}
  if(!b.value) return
  before=phases.findIndex(p=>p.id===b.value!.phase)
  playing.value=true
  let i=0
  b.value.phase=phases[i].id
  timer=window.setInterval(()=>{
    if(!b.value || ++i===phases.length){stop();return}
    b.value.phase=phases[i].id
  },1750)
}
async function fullscreen(){
  if(document.fullscreenElement) { await document.exitFullscreen();return }
  if(focus.value){focus.value=false;return}
  focus.value=true
  try { await root.value?.requestFullscreen() } catch { /* 手机浏览器回退到专注布局 */ }
}
function syncFocus(){focus.value=!!document.fullscreenElement}
async function shareLink(){
  const url = location.href
  try { await navigator.clipboard.writeText(url); s.notice='分享链接已复制，可粘贴发送。' }
  catch { s.notice='复制失败，请手动复制浏览器地址栏链接。' }
}
function download(){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(b.value)],{type:'application/json'}))
  a.download=`City-${q.value?.id}-${b.value?.formation}.json`;a.click()
  s.notice=`已导出 JSON · ${a.download}`
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
async function read(){
  const file=picker.value?.files?.[0]
  if(!file)return
  try {
    if(file.size>1000000)throw new Error()
    if(confirm(`导入 ${file.name} 并替换当前战术？`))s.importBoard(JSON.parse(await file.text()))
  }catch{s.notice='无法导入，请检查文件格式和本场名单。'}
  picker.value!.value=''
}
watch(()=>s.kind,()=>{stop();changeTab('xi');panel.value='pitch'})
watch(()=>s.notice,()=>{if(s.notice) window.setTimeout((msg:string)=>{if(s.notice===msg)s.notice=''},4200,s.notice)})
const updateReady=ref(false)
let lastCheck=0
async function checkUpdates(){
  if(document.hidden||s.loading||!q.value||Date.now()-lastCheck<900000)return
  lastCheck=Date.now()
  const current=q.value
  try {
    const times=await getJson<{espn?:{success:string}}>('squad/updates/')
    if(q.value!==current||s.loading)return
    if((props.forecast&&Date.parse(current.match.kickoff)<=Date.now())||
        (times.espn?.success&&Date.parse(times.espn.success)>Date.parse(current.last_success||'1970-01-01'))){
      updateReady.value=true
    }
  } catch { /* 网络恢复后再核对，保持可编辑 */ }
}
watch(()=>s.loading,loading=>{if(!loading&&!s.error){lastCheck=Date.now();updateReady.value=false}})
onMounted(()=>{
  const kind=props.forecast?'predicted':'official'
  if(!b.value || s.kind!==kind || (props.forecast && q.value && Date.parse(q.value.match.kickoff)<=Date.now())) s.load(kind)
  else checkUpdates()
  document.addEventListener('visibilitychange',checkUpdates)
  document.addEventListener('fullscreenchange',syncFocus)
})
onBeforeUnmount(()=>{stop();document.removeEventListener('fullscreenchange',syncFocus);document.removeEventListener('visibilitychange',checkUpdates)})
</script>
<template>
  <main ref="root" class="studio" :class="{focus,reading:s.reference}">
    <div class="matchbar">
      <div v-if="forecast" class="seg kinds">
        <button :aria-pressed="s.reference" :disabled="s.loading||playing||!q" @click="switchView(true)">网上预测</button>
        <button :aria-pressed="!s.reference" :disabled="s.loading||playing||!q" @click="switchView(false)">我的预测</button>
      </div>
      <RouterLink v-else to="/studio" class="lab-link"><PencilRuler/>自由推演</RouterLink>
      <div v-if="q" class="fixture"><strong>{{q.match.is_home?'曼城':rival}}</strong><b>VS</b>
        <strong>{{q.match.is_home?rival:'曼城'}}</strong><small>北京时间 {{date}}</small></div>
      <div class="match-actions">
        <button v-if="!s.reference&&b" title="我的战术" @click="dialog?.open()"><FolderOpen/>保存</button>
        <button class="icon" title="重新读取阵容" aria-label="重新读取阵容" :disabled="s.loading||playing" @click="s.load()"><RefreshCw/></button>
      </div>
    </div>
    <AsyncState v-if="s.error" state="error" :message="s.error" @retry="s.load()">
      <RouterLink v-if="forecast" to="/studio">玩家自定义</RouterLink></AsyncState>
    <div v-else-if="q?.sync_failed" class="warning" role="alert">同步未成功，当前为上次可用名单。
      <button @click="s.load()">重试</button></div>
    <div v-else-if="updateReady" class="warning" role="status">有新的比赛数据<button :disabled="playing" @click="s.load()">更新阵容</button></div>
    <div v-if="s.notice" class="toast" role="status">{{s.notice}}<button aria-label="关闭" @click="s.notice=''"><X/></button></div>
    <AsyncState v-if="s.loading" state="loading" title="正在读取阵容…"
      message="网络慢时会自动重试，失败将显示缓存数据并标注。" />
    <template v-else-if="b && cfg && q">
      <div class="mobile-tabs seg">
        <button v-for="(name,id) in {squad:'阵容',pitch:'球场',tactics:'战术'}" :key="id" :aria-pressed="panel===id" @click="panel=id">{{name}}</button>
      </div>
      <div class="desk" :class="`show-${panel}`">
        <aside class="roster side">
          <h2><Users/>{{({xi:forecast?'预计首发':'正式首发',bench:forecast?'预计替补':'比赛替补',out:'未进大名单',team:'一线队'})[tab]}} <small>{{list.length}}</small></h2>
          <div class="seg"><button v-for="t in tabs" :key="t.key" :aria-pressed="tab===t.key"
            @click="changeTab(t.key)">{{t.name}} {{({xi:b.xi.length,bench:bench.length,out:omitted.length,team:s.players.length})[t.key]}}</button></div>
          <div class="filters"><label><Search/><input v-model="query" placeholder="姓名或号码" aria-label="搜索球员"/></label>
            <label class="position"><ListFilter v-if="!pos"/>{{pos}}
              <select v-model="pos" aria-label="位置筛选"><option value="">全部位置</option>
                <option v-for="p in ['GK','DF','MF','FW','UN']" :key="p" :value="p">{{positionName(p)}}</option>
              </select></label></div>
          <button v-if="s.pendingOut" class="swap-note" @click="cancel">待换下 · {{s.chosen && playerName(s.chosen.player)}} <X/></button>
          <div class="players">
            <div v-for="p in list" :key="p.id" class="row" :class="{active:p.id===s.selectedId}">
              <button class="person" :disabled="playing" @click="s.reference||tab==='out'?$router.push({path:'/team',query:{player:playerName(p)}}):choose(p.id)" :title="playerName(p)">
                <small>{{p.number??'·'}}</small><PlayerAvatar :player="p"/>
                <span><template v-for="(part,i) in highlightParts(playerName(p),query)" :key="i"><mark v-if="part.hit">{{part.text}}</mark><template v-else>{{part.text}}</template></template></span>
                <i v-if="injuryIds.has(p.id)" title="伤停记录（信息可能不完整）" aria-label="伤停"></i><em v-if="injuryIds.has(p.id)" class="injury-tag">伤停</em>
                <b :class="p.position">{{p.position}}</b>
              </button>
              <RouterLink :to="{path:'/team',query:{player:playerName(p)}}" class="icon" :aria-label="`${playerName(p)} 能力卡`" title="能力卡"><IdCard/></RouterLink>
              <button v-if="tab==='xi'&&!s.reference" :disabled="playing" class="icon" :aria-label="`换下 ${playerName(p)}`" title="换下" @click="replace(p.id)"><ArrowLeftRight/></button>
            </div>
            <AsyncState v-if="!list.length" state="empty" title="没有符合条件的球员"
              message="试试清空搜索或切换位置/名单筛选。">
              <button @click="query='';pos='';onlyInjured=false">清空筛选</button></AsyncState>
          </div>
          <label class="layer injury-filter">仅看伤停<input role="switch" type="checkbox" v-model="onlyInjured"/></label>
          <small class="medical">{{absences.length?absences.map(i=>`${playerName(i.player)} · ${i.doubtful?'出战存疑':'预计缺阵'}`).join('，'):'暂无已确认伤停记录'}} · 伤停信息可能不完整，不代表全员健康</small>
        </aside>
        <section class="arena">
          <div class="cred-badge" :data-tone="badge.tone" role="status">{{badge.label}}<small v-if="s.reference&&s.press">来源 {{s.press.publisher}} · {{s.press.published}}，站位为示意，以官方名单为准</small><small v-else-if="s.reference">依据近期首发与已知伤停推算，并非官方名单</small></div>
          <div class="cred-meta">
            <small>来源 {{q.match.source==='espn'?'ESPN':'本站存档'}} · {{seasonLabel(q.match.kickoff)}} · {{q.match.competition}}
              · 名单记录 {{beijing(q.captured_at)}}（北京时间）· {{q.official?.city?'官方首发已确认':'官方首发未确认'}}</small>
            <ul v-if="forecast"><li v-for="line in completeness" :key="line">{{line}}</li></ul>
          </div>
          <div v-if="s.reference" class="phasebar press-picker">
            <select v-model="s.sourceIndex" aria-label="预测来源">
              <option v-for="(p,i) in q.press_predictions" :key="p.publisher" :value="i">{{p.publisher}}</option>
              <option :value="q.press_predictions?.length||0">本站推算</option>
            </select>
            <strong>{{b.formation}}</strong>
            <a v-if="s.press" :href="s.press.url" target="_blank" rel="noopener">{{s.press.published}} <ExternalLink/></a>
            <small v-else>推算 · {{beijing(q.captured_at).slice(0,10)}}</small>
          </div>
          <div v-else class="phasebar">
            <button v-for="phase in phases" :key="phase.id" :disabled="playing" :aria-pressed="phase.id===b.phase"
              @click="s.setPhase(phase.id)">{{phase.name}}</button>
            <button class="icon" :title="focus?'退出全屏':'全屏'" aria-label="切换全屏" @click="fullscreen"><Minimize v-if="focus"/><Maximize v-else/></button>
          </div>
          <div class="field"><p v-if="shaping" class="shaping" role="status">阵型切换中…</p><TacticsPitch :playing="playing"/></div>
          <details v-if="review" class="sharp-review" open>
            <summary>战术锐评 <b>{{review.score}} 分</b></summary>
            <p class="verdict">{{review.verdict}}</p>
            <h4>优点</h4><ul><li v-for="t in review.strengths" :key="t">{{t}}</li></ul>
            <h4>隐患</h4><ul><li v-for="t in review.risks" :key="t">{{t}}</li></ul>
            <details class="review-dims"><summary>分数怎么算的？</summary>
              <ul><li v-for="(d,i) in review.dimensions" :key="i">{{d.name}} <b>{{d.delta>0?'+':''}}{{d.delta}}</b> · {{d.note}}</li></ul>
              <small>基准 60 分，各维度规则加减后封顶 98、下限 5。</small></details>
            <small>规则引擎即时生成，不依赖 AI；拖动站位或换阵型后自动更新。</small>
          </details>
          <div v-if="s.reference" class="tools">
            <button class="primary" @click="confirmCopy?.showModal()"><Copy/>复制到我的预测</button>
            <button @click="switchView(false)">打开我的预测</button>
            <button @click="shareLink">复制分享链接</button>
          </div>
          <div v-else class="tools">
            <button title="撤销" aria-label="撤销" :disabled="!s.history.length||playing" @click="s.undo"><Undo2/></button>
            <button title="重做" aria-label="重做" :disabled="!s.future.length||playing" @click="s.redo"><Redo2/></button>
            <button title="重置阵容" :disabled="playing" @click="s.reset"><RotateCcw/><span>重置</span></button>
            <button class="primary" @click="play"><Pause v-if="playing"/><CirclePlay v-else/>{{playing?'停止推演':'战术推演'}}</button>
            <button title="导入战术" :disabled="playing" @click="picker?.click()"><Upload/><span>导入</span></button>
            <input ref="picker" type="file" accept=".json" hidden @change="read"/>
            <button title="导出战术" :disabled="playing" @click="download"><Download/><span>导出</span></button>
            <button title="复制分享链接" @click="shareLink"><span>分享链接</span></button>
          </div>
        </section>
        <aside v-if="s.reference" class="tactics side reference-info">
          <h2><Eye/>预测来源 <small>只读</small></h2>
          <button v-for="(p,i) in q.press_predictions" :key="p.publisher" :aria-pressed="i===s.sourceIndex" @click="s.sourceIndex=i">
            {{p.publisher}} <small>{{p.published.slice(5)}}</small></button>
          <button :aria-pressed="!s.press" @click="s.sourceIndex=q.press_predictions?.length||0">本站推算 · {{beijing(q.captured_at).slice(0,10)}}</button>
          <RouterLink v-if="q.official?.city" to="/lab">正式首发已公布 · 查看双方阵容</RouterLink>
          <p v-if="s.press">预计首发与阵型来自 {{s.press.publisher}}，具体站位为示意。以赛前官方名单为准。</p>
          <p v-else>{{q.press_predictions?.length?'':'本场还没有收录媒体名单。'}}本站依据近期首发与已知伤停推算，并非官方名单。</p>
          <h2><ArrowLeftRight/>对比我的预测</h2>
          <p>首发相同 {{11-diff.length}} 人 · 我的阵型 {{s.board?.formation}}</p>
          <template v-if="diff.length">
            <small>仅在此版首发</small>
            <div v-for="e in diff" :key="e.player.id" class="difference"><PlayerAvatar :player="e.player"/>{{playerName(e.player)}}</div>
            <small>仅在我的首发</small>
            <div v-for="e in s.board?.xi.filter(p=>!b?.xi.some(x=>x.player.id===p.player.id))" :key="e.player.id" class="difference"><PlayerAvatar :player="e.player"/>{{playerName(e.player)}}</div>
          </template>
        </aside>
        <aside v-else class="tactics side">
          <h2><SlidersHorizontal/>战术设置</h2>
          <fieldset :disabled="playing">
            <label class="layer"><Network/>随球联动<input role="switch" type="checkbox" :checked="b.motion.follow"
              @change="s.remember(); b.motion.follow=!b.motion.follow"/></label>
            <label class="width power">联动幅度 <strong>{{b.motion.strength}}%</strong>
              <input type="range" aria-label="联动幅度" min="0" max="100" :disabled="!b.motion.follow" :value="b.motion.strength"
                @change="s.remember(); b.motion.strength=Number(($event.target as HTMLInputElement).value)"/></label>
            <section v-if="s.live" class="live-readout">
              <h2><Activity/>实时推演 <small>{{s.live.area}}</small></h2>
              <div><span>宽度 <b>{{s.live.width}} m</b></span><span>纵深 <b>{{s.live.depth}} m</b></span></div>
              <div>球周 15 米 <strong>曼城 {{s.live.city}} : {{b.motion.opponent?s.live.rival:'–'}} 对手</strong></div>
              <label class="layer">模拟对手 4-4-2<input role="switch" type="checkbox" :checked="b.motion.opponent" @change="s.remember();b.motion.opponent=!b.motion.opponent"/></label>
            </section>
            <label class="cap">基础阵型
              <span class="shape"><select :value="b.formation" @change="changeFormation">
                <option v-for="shape in new Set([...shapes,b.formation])" :key="shape">{{shape}}</option>
              </select><ChevronDown/></span>
            </label>
            <div class="cap">阶段预设 <small>{{cfg.preset==='custom'?'自定义':phases.find(p=>p.id===b?.phase)?.name}}</small></div>
            <div class="preset-list">
              <button v-for="p in presets" :key="p.id" :aria-pressed="cfg.preset===p.id" @click="s.preset(p.id)">
                <i></i>{{p.name}}<Check v-if="cfg.preset===p.id"/></button>
            </div>
            <label class="width"><MoveHorizontal/>阵型宽度 <strong>{{cfg.width}}</strong>
              <input aria-label="阵型宽度" type="range" min="40" max="80" :value="cfg.width"
                @change="s.width(Number(($event.target as HTMLInputElement).value))"/></label>
            <h2><Layers/>分析图层</h2>
            <label v-for="layer in layers" :key="layer.key" class="layer"><component :is="layer.icon"/>{{layer.title}}
              <input role="switch" type="checkbox" :checked="b.layers[layer.key]" @change="s.remember(); b.layers[layer.key]=!b.layers[layer.key]"/></label>
            <button class="library" @click="dialog?.open()"><FolderOpen/>我的战术 <small>本机 · 账号</small></button>
          </fieldset>
          <button v-if="s.chosen" :disabled="playing" class="swap-note" @click="replace(s.chosen.player.id)"><ArrowLeftRight/>换下 {{playerName(s.chosen.player)}}</button>
        </aside>
      </div>
      <dialog ref="confirmCopy">
        <h2>替换我的预测？</h2>
        <p>将用{{s.press?.publisher||'本站推算'}}的首发和阵型替换本场个人草稿，包括六阶段站位。</p>
        <div class="tools"><button @click="confirmCopy?.close()">取消</button><button class="primary" @click="copy">确认复制</button></div>
      </dialog>
      <BoardLibrary ref="dialog" @restored="panel='pitch'"/>
    </template>
  </main>
</template>
