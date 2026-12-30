<script setup lang="ts">
// 独立工作台：只在首次进入或用户明确导入时读取预测。
import {computed,ref,reactive,watch,onMounted,onBeforeUnmount} from 'vue'
import {useRoute,useRouter} from 'vue-router'
import {Undo2,Redo2,Save,Share2,Play,Clapperboard,Maximize2,Download,Upload,RefreshCw,Users,SlidersHorizontal,
  ChartNoAxesCombined,PenTool,X,ArrowLeft,ArrowLeftRight,Search,Trash2,ChevronDown} from '@lucide/vue'
import {playerName,presets,type Preset,type Squad,type Board} from '../types'
import {assign,clone,family,newBoard,shapes,simulation,slots,validateBoard,phasePoints} from '../domain/tactics'
import {defaultContext,type MatchContextState} from '../domain/matchContext'
import {documentHistory,emptyUi,projection,restoreDocument} from '../domain/workbench'
import {sharePayload,shareHash,encodeShare,decodeShare,parseShareHash,type SharePayload} from '../domain/share'
import {defaults,readDrawing,type Tool,type Scope,type TacticalDrawing as Drawing} from '../domain/drawing'
import BoardLibrary from '../components/BoardLibrary.vue'
import PitchDrawingLayer from '../components/PitchDrawingLayer.vue'
import DrawingTools from '../components/DrawingTools.vue'
import WorkbenchSimulation from '../components/WorkbenchSimulation.vue'
import PhaseRehearsal from '../components/PhaseRehearsal.vue'
import WorkbenchGuide from '../components/WorkbenchGuide.vue'
import {exportPitch,download} from '../domain/exportPitch'
import { getJson } from '../api'
import TacticsPitch from '../components/TacticsPitch.vue'
import { contextActions,KEY } from '../stores/matchContext'
import { PRESET_TEMPLATES, SIX_PHASES, attrsFromCa, effectiveParams,
  type PhaseParams, type PlayerAttrs, type SquadPlayer, syncBoardToContext, BOARD_PHASE_MAP } from '../domain/matchContext'
import profilesArchive from '../assets/profiles.json'
// 复用赛前预测/球队管理同款卡通头像资源与球员卡档案（assets/players + profiles.json）
const avatarFiles = import.meta.glob('../assets/players/*.{jpg,png,webp}', { eager: true, import: 'default' }) as Record<string, string>
const cartoon = (name: string) => avatarFiles[`../assets/players/${name}.jpg`] || ''
interface ArchiveCard { name: string; english: string; ovr: number; foot: string; stats: number[]; labels: string[]; features: string[]; style: string; personality: string; ca: number; value: number | null }
const archiveCards = (profilesArchive as { players: ArchiveCard[] }).players
const archiveOf = (p: SquadPlayer) => archiveCards.find(c =>
  c.name === p.name || (p.nameEn && c.english.toLowerCase() === p.nameEn.toLowerCase()))

const attrLabels: { key: keyof PlayerAttrs; label: string }[] = [
  { key: 'pace', label: '速度' }, { key: 'pass', label: '传球' }, { key: 'shoot', label: '射门' },
  { key: 'defend', label: '防守' }, { key: 'stamina', label: '体能' }, { key: 'form', label: '状态' },
]
const paramSliders: { key: keyof PhaseParams; label: string }[] = [
  { key: 'pressing', label: '压迫强度' }, { key: 'tempo', label: '比赛节奏' },
  { key: 'width', label: '宽度' }, { key: 'lineHeight', label: '防线高度' },
]
const model=ref(defaultContext()),ctx=model.value,store=contextActions(model)
ctx.boardUi=emptyUi()
const ui=computed(()=>ctx.boardUi!)
const activeParams = computed(() => effectiveParams(ctx, ctx.activePhase))
// 换人计划编辑
const subMinute = ref(60), subOut = ref(''), subIn = ref(''), subError = ref('')
function addSub() {
  subError.value = store.addSubPlan({
    id: `sub-${Date.now()}`, minute: subMinute.value,
    outId: subOut.value || ctx.homeSquad[10]?.id, inId: subIn.value || ctx.homeBench[0]?.id,
  }) ?? ''
}
const playerById = (id: string) => [...ctx.homeSquad, ...ctx.homeBench].find(p => p.id === id)

// 对手
interface OppPlayer { id: string; name_en: string; number: number | null; position: string; position_name: string; ca?: number | null }
interface OppTeam { id: string; name_en: string; players: OppPlayer[]; ca_matched?: number; ca_total?: number }
const ZH: Record<string, string> = { Arsenal: '阿森纳', Chelsea: '切尔西', Liverpool: '利物浦', 'Manchester United': '曼联', Tottenham: '热刺', 'Tottenham Hotspur': '热刺', 'Newcastle United': '纽卡斯尔', 'Aston Villa': '阿斯顿维拉', Everton: '埃弗顿', 'West Ham United': '西汉姆联', 'Brighton & Hove Albion': '布莱顿', 'Wolverhampton Wanderers': '狼队', 'Nottingham Forest': '诺丁汉森林', Fulham: '富勒姆', 'Crystal Palace': '水晶宫', Brentford: '布伦特福德', Bournemouth: '伯恩茅斯', 'Leeds United': '利兹联', Sunderland: '桑德兰', Burnley: '伯恩利', Coventry: '考文垂', 'Coventry City': '考文垂', 'Hull City': '赫尔城', 'Ipswich Town': '伊普斯维奇' }
const oppTeams = ref<OppTeam[]>([])
const oppTeam = computed(() => oppTeams.value.find(t => t.id === ctx.awayTeamId) ?? null)
const oppCard = ref<OppPlayer | null>(null)
const oppCardAttrs = computed(() => oppCard.value ? attrsFromCa(oppCard.value.ca, oppCard.value.position) : null)
function pickOpponent(id: string) {
  const t = oppTeams.value.find(x => x.id === id)
  if (!t) return
  ctx.awayTeamId = t.id; ctx.awayName = ZH[t.name_en] ?? t.name_en; oppCard.value = null
  ui.value.motion.opponent=true
}
ZH['AFC Bournemouth']='伯恩茅斯'
const awayEleven=computed(()=>{
  const pool=[...(oppTeam.value?.players??[])].sort((a,b)=>(b.ca??0)-(a.ca??0))
  const rows=ctx.awayFormation.split('-').map(Number)
  const starters=slots(ctx.awayFormation).map((_,i)=>{
    const role=!i?'GK':i<=rows[0]?'DF':i>10-rows.at(-1)!?'FW':'MF'
    const index=pool.findIndex(p=>p.position===role)
    if(index>=0)return pool.splice(index,1)[0]
  })
  return starters.map(p=>p??pool.shift()).filter((p):p is OppPlayer=>!!p)
})
const route=useRoute(),router=useRouter(),ready=ref(false),preview=ref(false),sim=ref(false)
const rehearsal=ref(false)
const guide=ref<InstanceType<typeof WorkbenchGuide>>()
defineExpose({openHelp(){
  drawer.value='';menu.value=false
  guide.value?.open()
}})
function show(mode:'edit'|'rehearsal'|'match'){
  menu.value=false;drawer.value='';drawing.value?.cancel()
  rehearsal.value=mode==='rehearsal';sim.value=mode==='match'
}
const panel=ref<'战术'|'属性'|'分析'|'绘图'>('战术'),side=ref(false),drawer=ref(''),search=ref('')
const root=ref<HTMLElement>(),inspector=ref<HTMLElement>(),library=ref<InstanceType<typeof BoardLibrary>>()
const drawing=ref<InstanceType<typeof PitchDrawingLayer>>(),file=ref<HTMLInputElement>()
const menu=ref(false),notice=ref(''),savingError=ref(''),origin=ref('本机草稿')
const selected=ref<number|null>(null),benchCard=ref<SquadPlayer>(),swapOut=ref<string>()
const player=computed(()=>benchCard.value??ctx.homeSquad[(selected.value??1)-1])
const archive=computed(()=>archiveOf(player.value))
const filtered=(list:SquadPlayer[])=>list.filter(p=>`${p.name}${p.nameEn}${p.number}`.toLowerCase().includes(search.value.toLowerCase()))
const tool=ref<Tool>('drag'),pen=ref(defaults('pass')),label=ref(''),chosen=ref(''),legacy=ref(false)
const scope=computed<Scope>(()=>legacy.value?'lineup':ctx.activePhase)
const items=computed(()=>ctx.drawings.filter(d=>d.scope===scope.value))
const shape=computed(()=>items.value.find(d=>d.id===chosen.value))
const payload=computed(()=>sharePayload(ctx))
const history=documentHistory(),available=ref(history.state())
const snapshot=computed(()=>JSON.stringify(payload.value))
let timer:number, prediction:Squad|undefined,blocked=false, generation=0
const menuLinks=[['/','赛前预测'],['/classics','经典回顾'],['/replays','近期回顾'],['/team','球队管理']]
function tell(text:string){notice.value=text;clearTimeout(timer);timer=window.setTimeout(()=>notice.value='',3500)}
function install(data:MatchContextState){
  for(const p of [...data.homeSquad,...data.homeBench])p.photo=cartoon(p.name)
  Object.assign(ctx,data)
  chosen.value='';selected.value=null;benchCard.value=undefined;swapOut.value=undefined;oppCard.value=null
  legacy.value=false;tool.value='drag';drawing.value?.cancel();anchor=undefined
}
function persist(value:string){
  if(preview.value)return
  try{
    if(blocked)throw Error()
    localStorage.setItem(KEY,value)
    savingError.value=new Blob([value]).size>200000?'超出云端 200 KB，已保存本机，请导出 JSON':''
  }catch{savingError.value='草稿未写入，请导出 JSON'}
}
watch(snapshot,value=>{
  if(!ready.value)return
  history.record(value);available.value=history.state();persist(value)
})
function undo(redo=false){
  drawing.value?.cancel()
  const next=history.step(redo)
  if(!next)return
  const previous=new Map(ctx.drawings.map(d=>[d.id,JSON.stringify(d)]))
  install(restoreDocument(next))
  available.value=history.state()
  const changed=ctx.drawings.filter(d=>previous.get(d.id)!==JSON.stringify(d))
  if(changed.length===1){
    const d=changed[0]
    legacy.value=d.scope==='lineup'
    if(d.scope===scope.value){tool.value='select';selectShape(d.id)}
  }
}
const revision=ref(0)
let anchor:Board['anchors'][Board['phase']],anchorKey=''
function anchorSignature(b:Board){
  return JSON.stringify([b.phase,b.ball,b.positions[b.phase],b.xi.map(e=>e.player.external_id),b.motion])
}
const board=computed(()=>{
  revision.value
  const b=projection(ctx)
  if(anchor&&anchorSignature(b)===anchorKey)b.anchors[b.phase]=anchor
  return reactive(b)
})
const live=computed(()=>simulation(board.value,ctx.awayFormation))
let initial=''
const controller=reactive({
  board,display:board,live,selectedId:selected,pendingOut:null,reference:false,
  startMove(){initial=JSON.stringify([board.value.positions[board.value.phase],board.value.ball])},
  finishMove(ball=false){
    const b=board.value,positions=b.positions[b.phase]
    if(initial===JSON.stringify([positions,b.ball]))return
    ctx.sixPhaseTactics[ctx.activePhase].positions=Object.fromEntries(ctx.homeSquad.map((p,i)=>[p.id,{...positions[i+1]}]))
    if(ball){
      ui.value.ball={...b.ball}
      ui.value.phaseBalls={...ui.value.phaseBalls,[ctx.activePhase]:{...b.ball}}
    }
    if(!ball)ui.value.settings[b.phase]={width:activeParams.value.width*100,preset:'custom'}
    anchor=ball?b.anchors[b.phase]:undefined
    anchorKey=anchorSignature(b)
  }
})
watch(selected,n=>{if(n){benchCard.value=undefined;oppCard.value=null;side.value=false;panel.value='属性'}})
function formation(code:string){
  const entries=assign(board.value.xi,code)
  ctx.homeFormation=code
  ctx.homeSquad.forEach((p,i)=>{p.baseRole??=p.role;p.role=entries[i].role;ctx.homePositions[p.id]={x:entries[i].x!,y:entries[i].y!}})
  for(const [key,phase] of Object.entries(BOARD_PHASE_MAP)){
    const positions=phasePoints(entries,key as Board['phase'],'balanced',60)
    ctx.sixPhaseTactics[phase].positions=Object.fromEntries(ctx.homeSquad.map((p,i)=>[p.id,positions[i+1]]))
  }
  ctx.appliedPreset=''
  ui.value.settings={}
}
function phasePreset(preset:Preset){
  const b=board.value, width=activeParams.value.width*100
  const positions=phasePoints(assign(b.xi,b.formation),b.phase,preset,width)
  ctx.sixPhaseTactics[ctx.activePhase].positions=Object.fromEntries(ctx.homeSquad.map((p,i)=>[p.id,positions[i+1]]))
  ui.value.settings[b.phase]={width,preset}
}
function changeParam(key:keyof PhaseParams,value:number){
  if(key==='width'){
    const b=board.value
    for(const [phase,id] of Object.entries(BOARD_PHASE_MAP)){
      if(ctx.paramMode!=='global'&&id!==ctx.activePhase)continue
      const factor=(.4+value)/(.4+effectiveParams(ctx,id).width)
      const points=b.positions[phase as Board['phase']]
      ctx.sixPhaseTactics[id].positions=Object.fromEntries(ctx.homeSquad.map((p,i)=>{
        const pos=points[i+1]
        return [p.id,{x:Math.max(8,Math.min(92,50+(pos.x-50)*factor)),y:pos.y}]
      }))
    }
  }
  store.setPhaseParam(ctx.activePhase,key,value)
}
function swap(p:SquadPlayer){
  const i=ctx.homeSquad.findIndex(a=>a.id===(swapOut.value??player.value.id))
  const out=ctx.homeSquad[i]
  if(!out)return tell('请选择首发球员')
  if((family(out.role,out.position)==='gk')!==(family(p.baseRole||p.role,p.position)==='gk'))return tell('门将只能与门将互换')
  store.swapStarter(out.id,p.id)
  swapOut.value=undefined;benchCard.value=undefined;selected.value=i+1;subOut.value='';subIn.value=''
  tell(`${p.name} 换下 ${out.name}`)
}
function selectShape(id:string){
  chosen.value=id
  if(id)panel.value='绘图'
}
watch(tool,k=>{if(k!=='select')chosen.value='';if(k!=='drag')panel.value='绘图'})
watch(scope,()=>{chosen.value='';drawing.value?.cancel()},{flush:'sync'})
function changeShape(d:Drawing){
  const i=ctx.drawings.findIndex(x=>x.id===d.id)
  if(i<0)ctx.drawings.push(readDrawing(d,[scope.value]))
  else ctx.drawings[i]=d
  tool.value='select';selectShape(d.id)
}
function remove(id:string){ctx.drawings=ctx.drawings.filter(d=>d.id!==id);chosen.value=''}
function copyTo(scope:Scope){
  ctx.drawings.push(...items.value.map(d=>({...clone(d),scope,id:crypto.randomUUID()})))
  tell(`已复制到${SIX_PHASES.find(p=>p.key===scope)?.label}`)
}
function open(which:typeof panel.value|'阵容'){
  if(which!=='阵容')panel.value=which
  drawer.value=which==='阵容'?'left':'right'
}
function selectPlayer(p:SquadPlayer){
  oppCard.value=null
  const i=ctx.homeSquad.indexOf(p)
  if(i>=0){selected.value=i+1;benchCard.value=undefined}
  else {benchCard.value=p;swapOut.value=selected.value?ctx.homeSquad[selected.value-1].id:undefined}
  open('属性')
}
function rival(p:OppPlayer){if(p){oppCard.value=p;open('属性')}}
function fromPrediction(b:Board){
  const data=defaultContext()
  const pool=[...b.xi,...b.bench]
  syncBoardToContext(data,b,id=>{
    const p=pool.find(e=>e.player.id===id)!.player,name=playerName(p)
    return {name,nameEn:p.name_en,ca:archiveCards.find(c=>c.name===name)?.ca??null}
  })
  const m=prediction!.match
  const norm=(s:string)=>s.toLowerCase().replace(/^afc | fc$| hotspur$/g,'').trim()
  const team=oppTeams.value.find(t=>norm(t.name_en)===norm(m.opponent_en)||ZH[t.name_en]===m.opponent_zh)
  data.awayName=ZH[team?.name_en||m.opponent_en]||m.opponent_zh||m.opponent_en
  data.awayTeamId=team?.id??''
  install(data)
}
function importPrediction(){
  menu.value=false
  if(!prediction)return tell('下一场预测暂不可用')
  const m=prediction.match
  try{
    const raw=localStorage.getItem(`city-personal-v1:${m.source}:${m.external_id}`)??localStorage.getItem(`city-vue-board-v1:${prediction.id}`)
    if(raw){fromPrediction(validateBoard(JSON.parse(raw),prediction));origin.value='我的预测';return}
  }catch{tell('预测与名单不兼容，使用本站推算')}
  fromPrediction(newBoard(prediction));origin.value='本站推算'
}
function loadDocument(value:unknown){
  if(value&&typeof value==='object'&&'xi' in value&&prediction)fromPrediction(validateBoard(value,prediction))
  else install(restoreDocument(value as SharePayload))
  origin.value='导入方案'
}
async function upload(){
  const f=file.value?.files?.[0]
  if(!f)return
  try{loadDocument(JSON.parse(await f.text()));tell('方案已导入')}
  catch{tell('文件格式或名单不兼容，已保留当前方案')}
  finally{file.value!.value=''}
}
async function share(){
  if(new Blob([snapshot.value]).size>2_000_000)return tell('分享内容过大，请导出 JSON')
  const url=location.origin+location.pathname+shareHash(await encodeShare(ctx))
  try{await navigator.clipboard.writeText(url);tell('分享链接已复制')}
  catch{window.prompt('复制分享链接',url)}
}
async function output(kind:'png'|'svg'|'json'){
  menu.value=false
  try{
    if(kind==='json')download(new Blob([snapshot.value],{type:'application/json'}),'json')
    else await exportPitch(ctx,board.value,items.value,live.value.opponents,awayEleven.value,kind)
  }catch{tell('导出失败，请重试或导出 JSON')}
}
function keyboard(e:KeyboardEvent){
  if((e.target as HTMLElement)?.matches('input,textarea,select')||document.querySelector('dialog[open]'))return
  if(rehearsal.value||sim.value){
    if(e.key==='Escape')show('edit')
    return
  }
  if(e.key==='Escape'){menu.value=false;drawer.value='';drawing.value?.cancel();chosen.value='';tool.value='drag'}
  if((e.metaKey||e.ctrlKey)&&['z','y'].includes(e.key.toLowerCase())){
    e.preventDefault();undo(e.shiftKey||e.key.toLowerCase()==='y')
  }
  if(e.key==='Delete'&&chosen.value)remove(chosen.value)
}
async function start(){
  const token=++generation
  ready.value=false;preview.value=!!route.hash;blocked=false;notice.value='';savingError.value=''
  menu.value=false;drawer.value=''
  try{
    const shared=parseShareHash(route.hash)
    if(preview.value){
      const data=shared&&await decodeShare(shared)
      if(token!==generation)return
      if(!data)throw Error()
      loadDocument(data);origin.value='分享预览'
    }else{
      let raw:string|null=null
      try{
        raw=localStorage.getItem(KEY)
        if(raw){
          const old=JSON.parse(raw)
          if(old.v!==2&&!localStorage.getItem(KEY+':backup'))localStorage.setItem(KEY+':backup',raw)
          loadDocument(old);origin.value='本机草稿'
        }
      }catch{blocked=true;raw=null;tell('本机草稿未能恢复，原数据已保留')}
      if(!raw){
        if(!prediction&&loading.value)return
        if(!prediction)throw Error()
        importPrediction()
      }
    }
    history.reset(snapshot.value);available.value=history.state();ready.value=true
    persist(snapshot.value)
  }catch{notice.value=preview.value?'分享链接无效或不兼容':'暂无可用预测，请稍后重试'}
}
const loading=ref(true)
let disposed=false
async function init(){
  loading.value=true
  await start()
  const [q,teams]=await Promise.all([getJson<Squad>('squad/current/?kind=predicted').catch(()=>undefined),
    getJson<{teams:OppTeam[]}>('squad/opponents/').catch(()=>undefined)])
  if(disposed)return
  loading.value=false
  prediction=q;oppTeams.value=teams?.teams??[]
  if(!ready.value&&!preview.value)await start()
}
watch(()=>route.hash,()=>{show('edit');void start()})
onMounted(()=>{window.addEventListener('keydown',keyboard);void init()})
onBeforeUnmount(()=>{disposed=true;generation++;clearTimeout(timer);window.removeEventListener('keydown',keyboard)})
const val=(e:Event)=>(e.target as HTMLInputElement).value
const tabs=['战术','属性','分析','绘图'] as const
const layers={lanes:'进攻五通道',routes:'可选传球线',block:'阵型覆盖'}
const icons={阵容:Users,战术:SlidersHorizontal,属性:Users,分析:ChartNoAxesCombined,绘图:PenTool}
function full(){
  if(document.fullscreenElement)void document.exitFullscreen()
  else if(root.value?.requestFullscreen)void root.value.requestFullscreen()
  else root.value?.classList.toggle('expanded')
}
</script>
<template>
  <main ref="root" class="pro-workbench" :class="{simulating:sim}">
    <div v-if="!ready" class="loading">
      <span>{{notice||'正在载入战术方案…'}}</span>
      <button v-if="preview" @click="router.replace('/workbench')">返回草稿</button>
      <button v-else-if="notice" @click="init">重试</button>
    </div>
    <template v-else>
      <header class="commands">
        <button v-if="sim||rehearsal" @click="show('edit')"><ArrowLeft/>编辑</button>
        <div class="versus"><strong>曼城 <small>VS</small> {{ctx.awayName}}</strong>
          <small v-if="!preview">{{ui.planName||origin}} · {{savingError||'独立草稿'}}</small></div>
        <button v-if="preview" class="preview" @click="router.replace('/workbench')">预览 · 返回草稿</button>
        <template v-if="!sim&&!rehearsal">
          <button aria-label="撤销" title="撤销" :disabled="!available.undo" @click="undo()"><Undo2/></button>
          <button aria-label="重做" title="重做" :disabled="!available.redo" @click="undo(true)"><Redo2/></button>
          <button aria-label="保存方案" title="方案管理" @click="library?.open()"><Save/><span>方案</span></button>
          <button aria-label="分享" title="分享" @click="share"><Share2/><span>分享</span></button>
          <button aria-label="导入和导出" title="导入和导出" :aria-expanded="menu" @click="menu=!menu"><Download/><ChevronDown class="chev"/></button>
          <input hidden type="file" ref="file" accept=".json" @change="upload"/>
          <div v-if="menu" class="file-menu">
            <button :disabled="loading" @click="importPrediction"><RefreshCw/>重新导入我的预测</button>
            <button @click="menu=false;file?.click()"><Upload/>导入 JSON</button>
            <button v-for="f in (['png','svg','json'] as const)" :key="f" @click="output(f)"><Download/>导出 {{f.toUpperCase()}}</button>
            <button @click="menu=false;full()"><Maximize2/>切换全屏</button>
            <RouterLink v-for="[to,name] in menuLinks" :key="to" :to="to">{{name}}</RouterLink>
          </div>
        </template>
        <template v-if="rehearsal">
          <button aria-label="撤销" title="撤销" :disabled="!available.undo" @click="undo()"><Undo2/></button>
          <button aria-label="重做" title="重做" :disabled="!available.redo" @click="undo(true)"><Redo2/></button>
          <button aria-label="保存方案" title="保存方案" @click="library?.open()"><Save/><span>方案</span></button>
        </template>
        <button v-if="!rehearsal" aria-label="演示整套方案" title="演示整套方案" @click="show('rehearsal')"><Clapperboard/>演示</button>
        <button v-if="!sim" class="primary" aria-label="模拟" title="模拟" @click="show('match')"><Play/><span>模拟</span></button>
      </header>
      <PhaseRehearsal v-if="rehearsal" :ctx="ctx" :rivals="awayEleven.map(p=>`${p.number||''} ${p.name_en}`)" @change="ui.frames=$event"/>
      <section v-else-if="sim" class="sim-view">
        <WorkbenchSimulation :ctx="ctx" :away-eleven="awayEleven"/>
      </section>
      <div v-else class="desk">
        <div v-if="drawer" class="shade" @click="drawer=''"/>
        <aside class="lineup" :class="{opened:drawer==='left'}">
          <header class="switches">
            <button :aria-pressed="!side" @click="side=false">本方</button>
            <button :aria-pressed="side" @click="side=true">对手</button>
            <button class="dismiss" aria-label="收起阵容" @click="drawer=''"><X/></button>
          </header>
          <template v-if="!side">
            <label class="setting">首发阵型<select aria-label="本方阵型" :value="ctx.homeFormation" @change="formation(val($event))">
              <option v-for="s in shapes" :key="s">{{s}}</option></select></label>
            <label class="search"><Search/><input v-model="search" type="search" placeholder="搜索球员或号码" aria-label="搜索球员"/></label>
            <template v-for="(list,i) in [ctx.homeSquad,ctx.homeBench]" :key="i">
              <h3>{{i?'替补席':'首发'}} <small>{{list.length}}</small></h3>
              <div v-for="p in filtered(list)" :key="p.id" class="roster">
                <button :aria-pressed="p.id===(benchCard?.id||ctx.homeSquad[(selected||0)-1]?.id)" @click="selectPlayer(p)">
                  <img v-if="p.photo" :src="p.photo" alt=""/><b v-else>{{p.name.slice(0,1)}}</b>
                  <small>{{p.number}}</small><span>{{p.name}}</span><em>{{p.role}}</em>
                </button>
                <button v-if="i&&(selected||swapOut)&&!benchCard" :title="`换上${p.name}`" :aria-label="`换上${p.name}`" @click="swap(p)"><ArrowLeftRight/></button>
              </div>
            </template>
          </template>
          <template v-else>
            <label class="setting">球队<select aria-label="对手球队" :value="ctx.awayTeamId" @change="pickOpponent(val($event))">
              <option v-if="!oppTeam" :value="ctx.awayTeamId">{{ctx.awayName}}</option>
              <option v-for="t in oppTeams" :key="t.id" :value="t.id">{{ZH[t.name_en]||t.name_en}}</option>
            </select></label>
            <label class="setting">对手阵型<select v-model="ctx.awayFormation" @change="ui.motion.opponent=true"><option v-for="s in shapes" :key="s">{{s}}</option></select></label>
            <label class="setting">显示对手<input type="checkbox" v-model="ui.motion.opponent"/></label>
            <h3>{{ctx.awayName}} · 推算首发</h3>
            <p v-if="!oppTeam">暂无该队名单，仅显示阵型。</p>
            <template v-for="(list,i) in [awayEleven,oppTeam?.players.filter(p=>!awayEleven.includes(p))]" :key="i">
              <h3 v-if="i&&list?.length">其余球员</h3>
              <div v-for="p in list" :key="p.id" class="roster">
                <button @click="rival(p)"><b>{{p.number}}</b><span>{{p.name_en}}</span><em>{{p.position}}</em></button>
              </div>
            </template>
          </template>
        </aside>
        <section class="workspace">
          <div class="six" aria-label="战术阶段">
            <button v-for="ph in SIX_PHASES" :key="ph.key" :aria-pressed="scope===ph.key" @click="legacy=false;store.setPhase(ph.key)">
              {{ph.label}}<i v-if="ctx.drawings.some(d=>d.scope===ph.key)"/>
            </button>
            <button v-if="ctx.drawings.some(d=>d.scope==='lineup')" :aria-pressed="legacy" @click="legacy=true">布阵</button>
          </div>
          <div class="ground">
            <TacticsPitch :controller="controller" :drawing="tool!=='drag'" :rivals="awayEleven.map(p=>`${p.number||''} ${p.name_en}`)"
              @cancel="revision++" @rival="rival(awayEleven[$event])">
              <PitchDrawingLayer ref="drawing" :tool="tool" :scope="scope" :items="items" :pen="pen" :selected="chosen" :label="label"
                @select="selectShape" @change="changeShape" @remove="remove"/>
            </TacticsPitch>
          </div>
          <DrawingTools v-if="inspector" v-model:tool="tool" v-model:pen="pen" v-model:label="label"
            :target="inspector" :selected="shape" :scope="scope" :items="items" @options="open('绘图')"
            @change="changeShape" @remove="remove" @copy="copyTo"
            @clear="layer=>{ctx.drawings=ctx.drawings.filter(d=>d.scope!==scope||d.layer!==layer);chosen=''}"/>
        </section>
        <aside class="properties" :class="{opened:drawer==='right'}">
          <header class="switches">
            <button v-for="t in tabs" :key="t" :aria-pressed="panel===t" @click="panel=t">{{t}}</button>
            <button class="dismiss" aria-label="收起面板" @click="drawer=''"><X/></button>
          </header>
          <section v-show="panel==='绘图'" ref="inspector"/>
          <section v-if="panel==='战术'">
            <h2>战术模板</h2>
            <select aria-label="战术模板" :value="ctx.appliedPreset" @change="store.applyPreset(val($event));ui.settings={}">
              <option disabled value="">自定义战术</option><option v-for="t in PRESET_TEMPLATES" :key="t.id" :value="t.id">{{t.label}}</option>
            </select>
            <p>{{PRESET_TEMPLATES.find(t=>t.id===ctx.appliedPreset)?.desc}}</p>
            <label class="setting">阶段站位<select :value="ui.settings[board.phase]?.preset||'custom'" @change="phasePreset(val($event) as Preset)">
              <option value="custom" disabled>自定义站位</option><option v-for="s in presets" :key="s.id" :value="s.id">{{s.name}}</option>
            </select></label>
            <h2>战术参数<select v-model="ctx.paramMode" aria-label="参数范围"><option value="phase">当前阶段</option><option value="global">全部阶段</option></select></h2>
            <label class="tune" v-for="sl in paramSliders" :key="sl.key">{{sl.label}}<b>{{Math.round(activeParams[sl.key]*100)}}</b>
              <input type="range" min="0" max="100" :value="Math.round(activeParams[sl.key]*100)" @change="changeParam(sl.key,+val($event)/100)"/>
            </label>
            <h2>随球联动<input aria-label="随球联动" type="checkbox" v-model="ui.motion.follow"/></h2>
            <label class="tune">联动幅度<b>{{ui.motion.strength}}%</b><input type="range" :value="ui.motion.strength" :disabled="!ui.motion.follow" @change="ui.motion.strength=+val($event)"/></label>
            <details>
              <summary>换人计划 · {{ctx.subPlans.length}}</summary>
              <label class="setting">分钟<input type="number" min="1" max="90" v-model.number="subMinute"/></label>
              <select v-model="subOut" aria-label="计划换下"><option value="">换下</option><option v-for="p in ctx.homeSquad" :key="p.id" :value="p.id">{{p.name}}</option></select>
              <select v-model="subIn" aria-label="计划换上"><option value="">换上</option><option v-for="p in ctx.homeBench" :key="p.id" :value="p.id">{{p.name}}</option></select>
              <button :disabled="!subIn||!subOut" @click="addSub">添加计划</button><p>{{subError}}</p>
              <button v-for="s in ctx.subPlans" :key="s.id" @click="store.removeSubPlan(s.id)">{{s.minute}}' {{playerById(s.outId)?.name}} → {{playerById(s.inId)?.name}}<Trash2/></button>
            </details>
          </section>
          <section v-else-if="panel==='属性'" class="profile">
            <template v-if="oppCard&&oppCardAttrs">
              <h2>{{oppCard.name_en}}</h2><p>{{ctx.awayName}} · {{oppCard.position_name}} · CA {{oppCard.ca??'未匹配'}}</p>
              <div v-for="a in attrLabels" :key="a.key" class="setting">{{a.label}} <b>{{oppCardAttrs[a.key]}}</b></div>
            </template>
            <template v-else>
              <img v-if="player.photo" :src="player.photo" alt=""/>
              <h2>{{player.name}} <small>{{player.role}} · {{player.number}} 号</small></h2>
              <p>OVR {{archive?.ovr??'暂无'}} · FM CA {{player.ca??archive?.ca??'未匹配'}}<template v-if="archive?.foot"> · {{archive.foot}}</template></p>
              <p v-if="archive">{{archive.style}} · {{archive.features.join(' / ')}}</p>
              <label v-for="a in attrLabels" :key="a.key" class="tune">{{a.label}}<b>{{player.attrs[a.key]}}</b>
                <input type="range" min="1" max="20" :value="player.attrs[a.key]" @change="player.attrs[a.key]=+val($event)"/>
              </label>
              <template v-if="benchCard">
                <select v-model="swapOut" aria-label="选择换下球员"><option v-for="p in ctx.homeSquad" :key="p.id" :value="p.id">{{p.name}}</option></select>
                <button class="primary" :disabled="!swapOut" @click="swap(benchCard)"><ArrowLeftRight/>换上</button>
              </template>
              <template v-else>
                <h3>替补席</h3>
                <button v-for="p in ctx.homeBench" :key="p.id" class="swap" @click="swap(p)"><ArrowLeftRight/>换上 {{p.name}}<small>{{p.position}}</small></button>
              </template>
            </template>
          </section>
          <section v-else-if="panel==='分析'">
            <h2>实时推演</h2>
            <div class="metrics"><div>宽度<b>{{live.width}} m</b></div><div>纵深<b>{{live.depth}} m</b></div>
              <div>球区<b>{{live.area}}</b></div><div>附近人数<b>{{live.city}} : {{ui.motion.opponent?live.rival:'—'}}</b></div></div>
            <h2>分析图层</h2>
            <label class="setting" v-for="(name,k) in layers" :key="k">{{name}}<input v-model="ui.layers[k]" type="checkbox"/></label>
            <label class="setting">对手站位<input v-model="ui.motion.opponent" type="checkbox"/></label>
          </section>
        </aside>
        <div class="mobile-dock">
          <button v-for="(icon,k) in icons" :key="k" @click="open(k)"><component :is="icon"/>{{k}}</button>
        </div>
      </div>
      <BoardLibrary ref="library" :workbench="payload" :load-document="loadDocument" @named="ui.planName=$event"/>
      <WorkbenchGuide ref="guide" :preview="preview" :mode="sim?'match':rehearsal?'animation':'edit'"/>
      <div v-if="notice||savingError" class="feedback" role="status">{{notice||savingError}}</div>
    </template>
  </main>
</template>
<style src="./workbench.css"></style>
