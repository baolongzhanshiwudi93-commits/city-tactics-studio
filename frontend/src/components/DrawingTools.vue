<script setup lang="ts">
// 选择、绘制、属性编辑共用一套样式，工具条与属性面板分别放入工作台。
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import {Move,MousePointer2,ArrowUpRight,CornerRightUp,MoveUpRight,Spline,Pencil,Square,Circle,
  Pentagon,Type,Blend,Scan, Eraser,Trash2,RotateCw,RotateCcw,ZoomIn,ZoomOut,ArrowLeftRight,Copy} from '@lucide/vue'
import {defaults,layerOf,transform,type Layer,type Tool,type TacticalDrawing as D,type DrawingStyle,type Scope} from '../domain/drawing'
import {SIX_PHASES} from '../domain/matchContext'
const props=defineProps<{selected?:D;items:D[];scope:Scope;target:HTMLElement}>()
const emit=defineEmits<{change:[D];remove:[string];clear:[Layer];copy:[Scope];options:[]}>()
const tool=defineModel<Tool>('tool',{required:true})
const pen=defineModel<DrawingStyle>('pen',{required:true})
const label=defineModel<string>('label',{required:true})
const tools:[Tool,string,typeof Move][]=[
  ['drag','移动球员',Move],['select','选择图形',MousePointer2],['pass','传球',ArrowUpRight],
  ['curve','曲线传球',CornerRightUp],['run','跑位',MoveUpRight],['overlap','曲线跑位',Spline],
  ['pen','自由画笔',Pencil],['rect','矩形',Square],['circle','圆形',Circle],['polygon','多边形',Pentagon],
  ['zone','高亮区域',Scan],['coverage','防守覆盖',Blend],['text','文字',Type],['erase','擦除',Eraser]
]
const layer=ref<Layer>('route'), destination=ref<Scope>('BUILD_UP')
const style=computed(()=>props.selected?.style??pen.value)
watch(()=>props.scope,s=>{destination.value=SIX_PHASES.find(p=>p.key!==s)!.key},{immediate:true})
watch(()=>props.selected,d=>{if(d)layer.value=d.layer})
function choose(k:Tool){
  tool.value=k
  if(k!=='select'&&k!=='drag'&&k!=='erase'){
    pen.value={...pen.value,dashed:defaults(k).dashed}
    layer.value=layerOf(k)
  }
  if(k==='text')emit('options')
}
function edit(patch:Partial<DrawingStyle>){
  if(props.selected)emit('change',{...props.selected,style:{...style.value,...patch}})
  else pen.value={...pen.value,...patch}
}
function changeText(text:string){
  if(props.selected)emit('change',{...props.selected,text:text.trim()||'战术标注'})
  else label.value=text
}
const value=(e:Event)=>(e.target as HTMLInputElement).value
const colors=['#ffffff','#ffda65','#53e6e0','#ff7777','#78bfff','#bbf77c']
let timer:number
function hold(e:PointerEvent,key:Tool){
  if(e.pointerType==='touch')timer=window.setTimeout(()=>{choose(key);emit('options')},520)
}
function release(){clearTimeout(timer)}
onBeforeUnmount(release)
</script>
<template>
  <div class="drawing-tools" role="toolbar" aria-label="球场工具">
    <button v-for="[key,name,icon] in tools" :key="key" :aria-pressed="tool===key" :title="name"
      :aria-label="name" @pointerdown="hold($event,key)" @pointerup="release" @pointercancel="release"
      @pointerleave="release" @contextmenu.prevent @click="choose(key)"><component :is="icon"/></button>
  </div>
  <Teleport :to="target">
    <div class="inspector">
      <h2>{{tools.find(t=>t[0]===(selected?.kind||tool))?.[1]}}<small>{{items.length}} 个图形</small></h2>
      <input v-if="tool==='text'||selected?.kind==='text'" :value="selected?.text??label" maxlength="80" aria-label="标注文字"
        placeholder="战术标注" @change="changeText(value($event))"/>
      <div class="swatches">
        <button v-for="c in colors" :key="c" :title="c" :aria-label="c" :aria-pressed="c===style.color"
          :style="{background:c}" @click="edit({color:c})"/>
        <input type="color" aria-label="自定义颜色" :value="style.color" @change="edit({color:value($event)})"/>
      </div>
      <label>线宽 {{style.width}}<input type="range" min="1" max="12" :value="style.width" @change="edit({width:+value($event)})"/></label>
      <label>透明度 {{Math.round((1-style.opacity)*100)}}%<input type="range" min="0" max="95" :value="100-style.opacity*100" @change="edit({opacity:1-Number(value($event))/100})"/></label>
      <div class="actions">
        <label><input type="checkbox" :checked="style.dashed" @change="edit({dashed:!style.dashed})"/>虚线</label>
        <button title="反向箭头" aria-label="反向箭头" :aria-pressed="style.reverse" @click="edit({reverse:!style.reverse})"><ArrowLeftRight/></button>
      </div>
      <div v-if="selected" class="actions">
        <button aria-label="缩小" title="缩小" @click="emit('change',transform(selected,0,0,.9))"><ZoomOut/></button>
        <button aria-label="放大" title="放大" @click="emit('change',transform(selected,0,0,1.1))"><ZoomIn/></button>
        <button aria-label="左旋" title="左旋 15°" @click="emit('change',transform(selected,0,0,1,-15))"><RotateCcw/></button>
        <button aria-label="右旋" title="右旋 15°" @click="emit('change',transform(selected,0,0,1,15))"><RotateCw/></button>
        <button aria-label="删除图形" title="删除图形" @click="emit('remove',selected.id)"><Trash2/></button>
      </div>
      <div class="actions"><select v-model="layer" aria-label="图层"><option value="route">路线</option><option value="zone">区域</option><option value="annotation">标注</option></select>
        <button :disabled="!items.some(d=>d.layer===layer)" @click="emit('clear',layer)"><Trash2/>清空本层</button></div>
      <div class="actions"><select v-model="destination" aria-label="复制到阶段"><option v-for="ph in SIX_PHASES" :key="ph.key" :disabled="scope===ph.key" :value="ph.key">{{ph.label}}</option></select>
        <button :disabled="!items.length" @click="emit('copy',destination)"><Copy/>复制本阶段</button></div>
    </div>
  </Teleport>
</template>
<style scoped>
.drawing-tools,.actions,.swatches,.inspector label{display:flex;align-items:center;gap:4px}
.drawing-tools{overflow:auto;scrollbar-width:thin;max-width:100%;justify-self:center;padding:3px}
.drawing-tools button{flex:none;width:36px;height:36px;padding:0}
.drawing-tools button:nth-child(2),.drawing-tools button:nth-child(6){margin-right:8px}
.drawing-tools button:nth-child(5) svg,.drawing-tools button:nth-child(6) svg{stroke-dasharray:3 2}
.inspector{display:grid;gap:14px}
.inspector label{justify-content:space-between;gap:8px}
.inspector input[type=range]{flex:1}
.swatches{justify-content:space-between;padding:3px}
.swatches button,.swatches input{min-height:23px;width:23px;height:23px;border-radius:50%;padding:0}
.swatches button[aria-pressed=true]{outline:2px solid #99d5ff;outline-offset:3px}
.actions{justify-content:space-between}
.actions select{flex:1}
@media(max-width:1000px){.drawing-tools button{width:39px;height:39px}}
</style>
