<script setup lang="ts">
// 演示与比赛回放共用战术源，但不共用时间线。
import {computed,onBeforeUnmount,onMounted,reactive,ref,watch} from 'vue'
import {ArrowLeft,ArrowRight,Copy,Pause,Play,Plus,Repeat,RotateCcw,SkipBack,SkipForward,Trash2,Film} from '@lucide/vue'
import {phaseSequence,frameAt,interpolatePhase,captureFrame,progressAt,routePoint} from '../domain/phaseSequence'
import {SIX_PHASES,type MatchContextState,type SequenceFrame,type SixPhase,type PitchPos} from '../domain/matchContext'
import {clone,simulation} from '../domain/tactics'
import {defaults} from '../domain/drawing'
import TacticsPitch from './TacticsPitch.vue'
import PitchDrawingLayer from './PitchDrawingLayer.vue'

const props=defineProps<{ctx:MatchContextState;rivals:string[]}>()
const emit=defineEmits<{change:[frames:SequenceFrame[]]}>()
const custom=ref(!!props.ctx.boardUi?.frames?.length),editing=ref(false)
const source=ref<SixPhase>(props.ctx.activePhase)
const selection=ref<number|null>(null)
const track=ref<HTMLElement>()
const sequence=computed(()=>props.ctx.boardUi?.frames?.length ? props.ctx.boardUi.frames :
  SIX_PHASES.map(p=>captureFrame(props.ctx,p.key)))
const frames=computed(()=>phaseSequence(props.ctx,custom.value?sequence.value:[]))
const end=computed(()=>{const last=frames.value.at(-1)!;return last.start+last.duration})
const time=ref(0),playing=ref(false),speed=ref(1),loop=ref(false)
const index=computed(()=>frameAt(frames.value,time.value))
const current=computed(()=>frames.value[index.value])
const next=computed(()=>frames.value[index.value+1])
const revision=ref(0)
const draft=computed(()=>{revision.value;return reactive(clone(current.value.board))})
const board=computed(()=>editing.value?draft.value:interpolatePhase(frames.value,index.value,time.value))
const live=computed(()=>simulation(board.value,props.ctx.awayFormation))
const controller=reactive({board,display:board,live,selectedId:selection,pendingOut:null,reference:false,
  startMove(){},
  finishMove(ball=false){
    if(!editing.value)return
    if(ball)selection.value=null
    const original=current.value.board
    const changed=(p:PitchPos,q:PitchPos)=>p.x!==q.x||p.y!==q.y
    if(!changed(original.ball,draft.value.ball)&&!original.xi.some(({player:{id}})=>
      changed(original.positions[original.phase][id],draft.value.positions[original.phase][id])))return
    const {positions,ball:point}=captureFrame(props.ctx,current.value.key,draft.value)
    patch({positions,ball:point})
  }})
const drawings=computed(()=>props.ctx.drawings.filter(d=>d.scope===current.value.key))
const pen=defaults('pass')
const target=computed(()=>selection.value?props.ctx.homeSquad[selection.value-1].id:'$ball')
const lift=computed(()=>{
  const flight=current.value.stored?.flight
  if(!flight||!next.value||editing.value)return 0
  return Math.sin(progressAt(current.value,time.value)*Math.PI)*(flight==='high' ? 1 : flight==='low' ? .5 : 0)
})
// 显示与播放共用同一曲线，选中球员时只突出这一条路线。
const routes=computed(()=>{
  const a=board.value,b=next.value?.board
  if(!editing.value||!b)return []
  const path=(id:string,p:PitchPos,q:PitchPos)=>{
    const points=Array.from({length:21},(_,i)=>{
      const v=routePoint(p,q,i/20,current.value.stored?.bends[id])
      return `${v.x},${v.y}`
    })
    return {id,points:points.join(' '),distance:Math.hypot(p.x-q.x,p.y-q.y)}
  }
  return [path('$ball',a.ball,b.ball),...props.ctx.homeSquad.map((player,i)=>
    path(player.id,a.positions[a.phase][i+1],b.positions[b.phase][i+1]))].filter(p=>p.distance>1)
})
const value=(e:Event)=>(e.target as HTMLInputElement).value
function selectFrame(i:number){
  seek(frames.value[i].start)
  revision.value++
}
function setMode(manual:boolean){
  pause()
  custom.value=manual;editing.value=false;selection.value=null;time.value=0
}
function edit(){
  pause()
  if(editing.value){editing.value=false;selection.value=null;return}
  const i=index.value
  custom.value=true
  selectFrame(Math.min(i,frames.value.length-1))
  editing.value=true
}
function commit(list:SequenceFrame[],i:number){
  emit('change',list)
  time.value=list.slice(0,i).reduce((total,f)=>total+f.duration,0)
}
function patch(changes:Partial<SequenceFrame>){
  const list=sequence.value.slice()
  list[index.value]={...list[index.value],...changes}
  commit(list,index.value)
}
function rename(e:Event){
  const input=e.target as HTMLInputElement
  input.value=input.value.trim()||current.value.label
  patch({label:input.value})
}
function duration(e:Event){
  const input=e.target as HTMLInputElement
  const seconds=input.valueAsNumber
  const n=Number.isFinite(seconds)?Math.max(.5,Math.min(15,Math.round(seconds*10)/10)):current.value.duration
  input.value=String(n)
  patch({duration:n})
}
function insert(duplicate:boolean){
  const list=sequence.value.slice()
  if(list.length>=60)return
  const f=duplicate?{...clone(list[index.value]),id:crypto.randomUUID()}:captureFrame(props.ctx,source.value)
  list.splice(index.value+1,0,f)
  commit(list,index.value+1)
}
function move(offset:number){
  const list=sequence.value.slice(), i=index.value
  const [f]=list.splice(i,1)
  if(offset)list.splice(i+offset,0,f)
  commit(list,Math.min(i+offset,list.length-1))
}
watch(index,()=>track.value?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'}),{flush:'post'})
watch(frames,()=>{
  if(editing.value)time.value=current.value.start
  else if(time.value>end.value)seek(end.value)
})
let frame=0
function pause(){
  cancelAnimationFrame(frame)
  playing.value=false
}
function seek(value:number){
  pause()
  time.value=Math.max(0,Math.min(end.value,value))
}
function play(){
  if(playing.value)return
  editing.value=false;selection.value=null
  if(time.value>=end.value)time.value=0
  playing.value=true
  let previous=performance.now()
  function tick(now:number){
    time.value+=Math.max(0,Math.min(now-previous,100))*speed.value/1000
    previous=now
    if(time.value>=end.value){
      if(!loop.value){seek(end.value);return}
      time.value-=end.value
    }
    frame=requestAnimationFrame(tick)
  }
  frame=requestAnimationFrame(tick)
}
onMounted(play)
onBeforeUnmount(pause)
</script>

<template>
  <section class="rehearsal" aria-label="六阶段演示">
    <div class="mode">
      <div class="seg">
        <button :aria-pressed="!custom" @click="setMode(false)">六阶段</button>
        <button :aria-pressed="custom" @click="setMode(true)">自定义动画</button>
      </div>
      <button :aria-pressed="editing" @click="edit"><Film/>{{editing?'完成编辑':'编辑关键帧'}}</button>
    </div>
    <nav ref="track" class="six" :class="{manual:custom}" aria-label="演示阶段">
      <button v-for="(f,i) in frames" :key="f.stored?.id??f.key" :aria-pressed="index===i" @click="selectFrame(i)">
        <small v-if="custom">{{i+1}}</small><span :title="f.label">{{f.label}}</span><small v-if="custom">{{f.duration}}s</small>
      </button>
    </nav>
    <div class="ground" :inert="!editing" :style="{'--lift':lift}">
      <TacticsPitch :controller="controller" :playing="!editing" :rivals="rivals" @cancel="revision++">
        <PitchDrawingLayer tool="drag" :scope="current.key" :items="drawings" :pen="pen" selected="" label=""/>
        <svg v-if="routes.length" class="paths" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><marker id="frame-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#fff"/></marker></defs>
          <polyline v-for="r in routes" :key="r.id" :points="r.points" fill="none" :stroke="target===r.id?'#ffda68':'white'"
            :stroke-opacity="target===r.id?1:.55" :stroke-width="target===r.id ? .56 : .3" :stroke-dasharray="r.id==='$ball'?'none':'1.1 0.9'" marker-end="url(#frame-tip)"/>
        </svg>
      </TacticsPitch>
    </div>
    <div class="transport">
      <div v-if="editing" class="frame-tools">
        <div class="actions">
          <select v-model="source" aria-label="录入阶段">
            <option v-for="p in SIX_PHASES" :key="p.key" :value="p.key">{{p.label}}</option>
          </select>
          <button title="插入阶段" aria-label="插入阶段" :disabled="frames.length>=60" @click="insert(false)"><Plus/></button>
          <button title="复制帧" aria-label="复制帧" :disabled="frames.length>=60" @click="insert(true)"><Copy/></button>
          <button title="前移一帧" aria-label="前移一帧" :disabled="!index" @click="move(-1)"><ArrowLeft/></button>
          <button title="后移一帧" aria-label="后移一帧" :disabled="!next" @click="move(1)"><ArrowRight/></button>
          <button title="删除帧" aria-label="删除帧" :disabled="frames.length===1" @click="move(0)"><Trash2/></button>
        </div>
        <div class="actions">
          <input aria-label="帧名称" :value="current.label" maxlength="30" @change="rename"/>
          <input aria-label="时长（秒）" type="number" min=".5" max="15" step=".1" :value="current.duration" @change="duration"/>秒
          <select aria-label="传球高度" :disabled="!next" :value="current.stored?.flight" @change="patch({flight:value($event) as SequenceFrame['flight']})">
            <option value="ground">地面球</option><option value="low">半高球</option><option value="high">高空球</option>
          </select>
        </div>
        <div class="actions">
          <select v-model="selection" :disabled="!next" aria-label="路线对象"><option :value="null">足球</option>
            <option v-for="(p,i) in ctx.homeSquad" :key="p.id" :value="i+1">{{p.name}}</option>
          </select>
          弧度<input type="range" :disabled="!next" aria-label="路线弧度" min="-1" max="1" step=".05" :value="current.stored?.bends[target]??0"
            @change="patch({bends:{...current.stored?.bends,[target]:+value($event)}})"/>
        </div>
      </div>
      <div v-else class="caption">
        <strong>{{ index+1 }}/{{frames.length}} · {{current.label}}</strong>
        <span>压迫 {{Math.round(current.params.pressing*100)}} · 节奏 {{Math.round(current.params.tempo*100)}}</span>
        <time>{{time.toFixed(1)}} / {{end.toFixed(1)}} s</time>
      </div>
      <input v-if="!editing" type="range" min="0" :max="end" step="0.01" :value="time" aria-label="演示进度" @input="seek(Number(($event.target as HTMLInputElement).value))"/>
      <div class="transport-buttons">
        <button title="回到开头" aria-label="回到开头" @click="seek(0)"><RotateCcw/></button>
        <button title="上一阶段" aria-label="上一阶段" :disabled="!index" @click="seek(frames[index-1].start)"><SkipBack/></button>
        <button class="primary" :aria-label="playing?'暂停演示':'播放演示'" :title="playing?'暂停演示':'播放演示'" @click="playing?pause():play()">
          <Pause v-if="playing"/><Play v-else/>
        </button>
        <button title="下一阶段" aria-label="下一阶段" :disabled="!next" @click="selectFrame(index+1)"><SkipForward/></button>
        <button title="循环演示" aria-label="循环演示" :aria-pressed="loop" @click="loop=!loop"><Repeat/></button>
        <select v-model.number="speed" aria-label="演示倍速">
          <option v-for="v in [.5,1,1.5,2]" :key="v" :value="v">{{v}}x</option>
        </select>
      </div>
    </div>
  </section>
</template>

<style scoped>
.rehearsal{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto 48px minmax(240px,1fr) auto;min-width:0;min-height:0;overflow:auto}
.mode,.actions{display:flex;align-items:center;justify-content:center;gap:6px}
.mode{padding:6px 0 0}
.mode button,.actions{font-size:12px}
.rehearsal .manual{max-width:min(96%,820px)}
.manual button{max-width:220px;overflow:hidden}
.manual button span{overflow:hidden;text-overflow:ellipsis}
.paths{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3}
.rehearsal :deep(.football){scale:calc(1 + var(--lift)*.6);transform-origin:0 0;box-shadow:0 calc(18px*var(--lift)) 4px #021518a6}
.frame-tools{display:grid;gap:5px;margin-bottom:8px}
.actions button{width:37px;min-height:34px;background:var(--raised)}
.actions select,.actions input:not([type=range]){border:1px solid var(--rule);border-radius:6px;padding:5px 7px;background:var(--panel);height:34px}
.actions input:not([type=number]){flex:1;min-width:0}
.actions select{max-width:110px}
.actions input[type=number]{width:64px}
.caption strong{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.caption span,.caption time{flex:none}
.rehearsal :deep(.pitch :is(.pitch-player,.football,.rival-marker)){transition:none}
.transport{width:min(94%,580px);margin:12px auto;padding-bottom:env(safe-area-inset-bottom)}
.caption,.transport-buttons{display:flex;align-items:center;justify-content:space-between;gap:4px}
.caption{font-size:12px;line-height:22px;color:var(--muted);font-variant-numeric:tabular-nums}
.caption strong{color:var(--sky)}
.transport input[type=range]{display:block;width:100%;height:24px;margin:0 0 6px;accent-color:var(--sky)}
.transport-buttons{justify-content:center}
.transport-buttons button{width:42px;height:38px;padding:0}
.transport-buttons button.primary{width:54px}
.transport-buttons select{width:70px;padding:6px}
@media(max-width:520px){
  .rehearsal .six:not(.manual){width:100%;justify-content:center;gap:0}
  .rehearsal .six button{padding:0 5px;font-size:12px}
  .caption{font-size:11px}
}
</style>
